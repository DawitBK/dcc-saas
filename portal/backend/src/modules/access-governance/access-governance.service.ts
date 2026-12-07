import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  roleAllowedAtScope,
  type EndSessionsResultDto,
  type GrantMembershipRequest,
  type MembershipRecordDto,
  type Role,
  type UserDto,
} from '@dcc/contracts';
import { sql } from 'kysely';
import { AuditActions, AuditService } from '../../platform/audit/audit.service';
import { AccessService } from '../../platform/auth/access.service';
import { SessionService } from '../../platform/auth/session.service';
import { can, scopesWith, type Access } from '../../platform/authz/authz';
import { ctxOf } from '../shared/tenant-scope';
import { TenantDb } from '../../platform/tenancy/tenant-db';

const uniqueViolation = (e: unknown) => (e as { code?: string })?.code === '23505';
const foreignKeyViolation = (e: unknown) => (e as { code?: string })?.code === '23503';

/**
 * H-03: people and roles. "List people the caller may see" leans entirely on the users_select /
 * memberships_select RLS policies (platform foundation); this service adds grant/revoke on top,
 * following the same pattern as every other module: TenantDb.run, authz.can re-checked for the
 * specific scope, an audit event in the same transaction, last.
 *
 * Role-grant scope (confirmed with Daniel, H-03 step 4): a company administrator may grant/revoke any
 * COMPANY-scoped role - including another company_admin - inside their own company only, and never a
 * group-level role. Only someone who already holds a group-level permission can grant a group-level
 * role. This is enforced twice: here (roleAllowedAtScope + authz.can) and independently by the database
 * (RLS + the membership_role_scope check constraint) - see test/tenant-isolation.test.ts.
 */
@Injectable()
export class AccessGovernanceService {
  constructor(
    private readonly tenant: TenantDb,
    private readonly audit: AuditService,
    private readonly accessService: AccessService,
    private readonly sessions: SessionService,
  ) {}

  async listUsers(access: Access): Promise<UserDto[]> {
    return this.tenant.run(ctxOf(access), async (trx) => {
      // The platform owner is in no people list.
      const users = (
        await trx
          .selectFrom('users')
          .select(['id', 'email', 'display_name', 'status'])
          .orderBy('email')
          .execute()
      ).filter((u) => !this.accessService.isPlatformOwnerEmail(u.email));
      const userIds = users.map((u) => u.id);
      const memberships = userIds.length
        ? await trx
            .selectFrom('memberships')
            .select(['id', 'user_id', 'role', 'company_id', 'group_id', 'source'])
            .where('user_id', 'in', userIds)
            .execute()
        : [];
      const byUser = new Map<string, MembershipRecordDto[]>();
      for (const m of memberships) {
        const list = byUser.get(m.user_id) ?? [];
        list.push({
          id: m.id,
          role: m.role as Role,
          companyId: m.company_id,
          groupId: m.group_id,
          source: m.source as MembershipRecordDto['source'],
        });
        byUser.set(m.user_id, list);
      }
      return users.map((u) => ({
        id: u.id,
        email: u.email,
        displayName: u.display_name,
        status: u.status as UserDto['status'],
        memberships: byUser.get(u.id) ?? [],
      }));
    });
  }

  async grant(access: Access, input: GrantMembershipRequest): Promise<MembershipRecordDto> {
    // Self-grant is never allowed, even inside a scope the caller already manages (H-03 attack test:
    // "cannot grant themselves more"). RLS and authz.can alone would not catch this - both would
    // happily permit a company_admin to grant themselves another company role in their own company.
    if (input.userId === access.userId)
      throw new ForbiddenException('You cannot grant yourself a role.');

    try {
      return await this.tenant.run(ctxOf(access), async (trx) => {
        let groupId: string;
        let companyId: string | null = null;

        if (input.companyId) {
          const company = await trx
            .selectFrom('companies')
            .select(['id', 'group_id'])
            .where('id', '=', input.companyId)
            .executeTakeFirst();
          // RLS hides a company the caller cannot see; "not found" and "not yours" look identical.
          if (!company) throw new NotFoundException('Company not found.');
          groupId = company.group_id;
          companyId = company.id;
        } else {
          // Mirrors CompaniesService.create: the caller's own group, never a group id from the body.
          const callerGroupId = scopesWith(access, 'user.manage').groupIds[0];
          if (!callerGroupId)
            throw new ForbiddenException(
              'Only a group-level administrator can grant a group-level role.',
            );
          groupId = callerGroupId;
        }

        if (!roleAllowedAtScope(input.role, companyId ? 'company' : 'group'))
          throw new BadRequestException(
            `${input.role} cannot be held at ${companyId ? 'company' : 'group'} scope.`,
          );
        if (!can(access, 'user.manage', companyId ? { groupId, companyId } : { groupId }))
          throw new ForbiddenException('You cannot manage access for this scope.');

        // By email: how a new person gets their FIRST role. Until then no administrator can see them
        // (row-level security shows people only through a shared company or group), so nobody knows
        // their id. Looked up only now, after the caller's permission for this scope was checked.
        let userId = input.userId;
        if (!userId) {
          const { rows } = await sql<{
            id: string | null;
          }>`select access_find_user_by_email(${input.email}) as id`.execute(trx);
          userId = rows[0]?.id ?? undefined;
          if (!userId)
            throw new BadRequestException(
              'That person has not signed in to DCC yet. Ask them to sign in once, then give the role again.',
            );
        }
        // The platform owner holds every role without a stored grant and is nobody's to grant: asked for by address or by id, they read exactly like
        // a person who has not signed in yet, so the answer cannot tell anyone that such an account exists.
        if ((await this.accessService.platformOwnerIds(trx)).includes(userId))
          throw new BadRequestException(
            'That person has not signed in to DCC yet. Ask them to sign in once, then give the role again.',
          );
        if (userId === access.userId)
          throw new ForbiddenException('You cannot grant yourself a role.');

        const row = await trx
          .insertInto('memberships')
          .values({
            user_id: userId,
            group_id: groupId,
            company_id: companyId,
            role: input.role,
            created_by: access.userId,
          })
          .returning(['id', 'user_id', 'role', 'company_id', 'group_id', 'source'])
          .executeTakeFirstOrThrow();

        await this.audit.record(trx, {
          action: AuditActions.membershipGranted,
          actorUserId: access.userId,
          targetType: 'membership',
          targetId: row.id,
          companyId,
          groupId,
          details: { userId: row.user_id, role: row.role },
        });
        return {
          id: row.id,
          role: row.role as Role,
          companyId: row.company_id,
          groupId: row.group_id,
          source: row.source as MembershipRecordDto['source'],
        };
      });
    } catch (error) {
      if (uniqueViolation(error)) throw new ConflictException('That role is already granted.');
      if (foreignKeyViolation(error)) throw new BadRequestException('That person does not exist.');
      throw error;
    }
  }

  /**
   * Ends every DCC session of one person (security.manage at group level, in a group the person belongs to).
   * The person is not disabled and keeps their roles: they sign in again through the SSO. To remove access
   * for good, remove the roles or disable the person in the SSO. The count and who did it are audited.
   */
  async endSessions(access: Access, userId: string): Promise<EndSessionsResultDto> {
    return this.tenant.run(ctxOf(access), async (trx) => {
      const user = await trx
        .selectFrom('users')
        .select(['id', 'email', 'idp_subject'])
        .where('id', '=', userId)
        .executeTakeFirst();
      // Row-level security hides people the caller cannot see; the platform owner is in no list.
      if (!user || this.accessService.isPlatformOwnerEmail(user.email))
        throw new NotFoundException('Person not found.');
      const groups = await trx
        .selectFrom('memberships')
        .select('group_id')
        .where('user_id', '=', userId)
        .execute();
      const groupId = groups
        .map((g) => g.group_id)
        .find((id) => can(access, 'security.manage', { groupId: id }));
      if (!groupId) throw new ForbiddenException("You cannot end this person's sessions.");

      const ended = await this.sessions.destroyAllForSubject(user.idp_subject);
      await this.audit.record(trx, {
        action: AuditActions.securitySessionsEnded,
        actorUserId: access.userId,
        targetType: 'user',
        targetId: userId,
        companyId: null,
        groupId,
        details: { ended },
      });
      return { ended };
    });
  }

  async revoke(access: Access, membershipId: string): Promise<void> {
    await this.tenant.run(ctxOf(access), async (trx) => {
      const membership = await trx
        .selectFrom('memberships')
        .select(['id', 'user_id', 'role', 'company_id', 'group_id'])
        .where('id', '=', membershipId)
        .executeTakeFirst();
      if (!membership) throw new NotFoundException('Membership not found.');
      if (
        !can(
          access,
          'user.manage',
          membership.company_id
            ? { groupId: membership.group_id, companyId: membership.company_id }
            : { groupId: membership.group_id },
        )
      )
        throw new ForbiddenException('You cannot manage access for this scope.');

      // A group must always keep someone who can manage it (review point O-2).
      if (membership.role === 'group_admin' && membership.company_id === null) {
        const others = await trx
          .selectFrom('memberships')
          .select((eb) => eb.fn.countAll().as('n'))
          .where('group_id', '=', membership.group_id)
          .where('company_id', 'is', null)
          .where('role', '=', 'group_admin')
          .where('id', '<>', membershipId)
          .executeTakeFirstOrThrow();
        if (Number(others.n) === 0)
          throw new ConflictException(
            'This is the last group administrator. Give the role to someone else first.',
          );
      }

      const result = await trx
        .deleteFrom('memberships')
        .where('id', '=', membershipId)
        .executeTakeFirst();
      if (Number(result.numDeletedRows) === 0) throw new NotFoundException('Membership not found.');

      await this.audit.record(trx, {
        action: AuditActions.membershipRevoked,
        actorUserId: access.userId,
        targetType: 'membership',
        targetId: membershipId,
        companyId: membership.company_id,
        groupId: membership.group_id,
        details: { userId: membership.user_id, role: membership.role },
      });
    });
  }
}
