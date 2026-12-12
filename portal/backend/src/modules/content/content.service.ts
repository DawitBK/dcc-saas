import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  NETWORKS,
  normalizeNetworkSettings,
  type ContentItemCorrectionFields,
  ContentItemDto,
  ContentItemWithVersionDto,
  ContentTargetDto,
  ContentVersionDto,
  CreateContentItemRequest,
  EditContentItemRequest,
  NetworkSettingValue,
  Permission,
  SocialPlatform,
} from '@dcc/contracts';
import { AuditActions, AuditService } from '../../platform/audit/audit.service';
import { can, type Access } from '../../platform/authz/authz';
import { TenantDb } from '../../platform/tenancy/tenant-db';
import type { Transaction } from 'kysely';
import type { DB } from '../../platform/database/schema';
import { MediaService, toMediaDto } from './media.service';
import { companyIdsWithPermission, ctxOf, NIL } from '../shared/tenant-scope';

/** One account a version is for, as it is written: the network's settings (already checked) and its own text, if any. */
interface TargetToWrite {
  socialAccountId: string;
  settings: Record<string, NetworkSettingValue>;
  bodyOverride: string | null;
}

const foreignKeyViolation = (e: unknown) => (e as { code?: string })?.code === '23503';
const uniqueViolation = (e: unknown) => (e as { code?: string })?.code === '23505';
const STALE_EDIT_MESSAGE =
  'Someone else saved a newer version of this post while you were editing. Open the post again to see their version, then make your change on top of it.';

type Trx = Parameters<Parameters<TenantDb['run']>[1]>[0];

const ITEM_COLUMNS = [
  'id',
  'company_id',
  'brand_id',
  'created_by',
  'current_version_id',
  'category_id',
  'corrects_publication_id',
  'status',
  'created_at',
  'updated_at',
] as const;

const VERSION_COLUMNS = [
  'id',
  'content_item_id',
  'company_id',
  'version_number',
  'body',
  'created_by',
  'created_at',
] as const;

/**
 * H-04 (drafts and versions). Submit, review and approve are built in the approvals service; the rules they
 * apply are data (approval policy), not code.
 * Every edit is a new, immutable version; nothing here ever updates an existing content_versions row.
 */
@Injectable()
export class ContentService {
  constructor(
    private readonly tenant: TenantDb,
    private readonly audit: AuditService,
    private readonly media: MediaService,
  ) {}

  async list(access: Access): Promise<(ContentItemDto & ContentItemCorrectionFields)[]> {
    return this.tenant.run(ctxOf(access), async (trx) => {
      const companyIds = await companyIdsWithPermission(trx, access, 'content.read');
      const rows = await trx
        .selectFrom('content_items')
        .select(ITEM_COLUMNS)
        .where('company_id', 'in', companyIds.length ? companyIds : [NIL])
        .orderBy('updated_at', 'desc')
        .execute();
      const versionIds = rows.map((r) => r.current_version_id).filter((v): v is string => !!v);
      const previews = new Map<string, NonNullable<ContentItemDto['preview']>>();
      if (versionIds.length) {
        const versions = await trx
          .selectFrom('content_versions')
          .select(['id', 'version_number', 'body'])
          .where('id', 'in', versionIds)
          .execute();
        const targets = await trx
          .selectFrom('content_version_targets')
          .select(['content_version_id', 'social_account_id'])
          .where('content_version_id', 'in', versionIds)
          .execute();
        const media = await trx
          .selectFrom('content_version_media')
          .select(['content_version_id', 'media_id'])
          .where('content_version_id', 'in', versionIds)
          .execute();
        for (const v of versions)
          previews.set(v.id, {
            versionNumber: v.version_number,
            excerpt: v.body.length > 240 ? `${v.body.slice(0, 239)}…` : v.body,
            targetAccountIds: targets
              .filter((t) => t.content_version_id === v.id)
              .map((t) => t.social_account_id),
            mediaCount: media.filter((m) => m.content_version_id === v.id).length,
          });
      }
      return rows.map((r) => ({
        ...toItemDto(r),
        preview: r.current_version_id ? (previews.get(r.current_version_id) ?? null) : null,
      }));
    });
  }

  async get(access: Access, id: string): Promise<ContentItemDto & ContentItemCorrectionFields> {
    return this.tenant.run(ctxOf(access), async (trx) => {
      const item = await this.loadItem(trx, access, id, 'content.read');
      return toItemDto(item);
    });
  }

  async versions(access: Access, id: string): Promise<ContentVersionDto[]> {
    return this.tenant.run(ctxOf(access), async (trx) => {
      await this.loadItem(trx, access, id, 'content.read');
      const rows = await trx
        .selectFrom('content_versions')
        .select(VERSION_COLUMNS)
        .where('content_item_id', '=', id)
        .orderBy('version_number', 'desc')
        .execute();
      return Promise.all(rows.map((r) => this.toVersionDto(trx, r)));
    });
  }

  async create(
    access: Access,
    input: CreateContentItemRequest,
  ): Promise<ContentItemWithVersionDto> {
    try {
      return await this.tenant.run(ctxOf(access), async (trx) => {
        const company = await trx
          .selectFrom('companies')
          .select(['id', 'group_id'])
          .where('id', '=', input.companyId)
          .executeTakeFirst();
        // RLS hides a company the caller cannot see; "not found" and "not yours" look identical.
        if (!company) throw new NotFoundException('Company not found.');
        if (!can(access, 'content.create', { groupId: company.group_id, companyId: company.id }))
          throw new ForbiddenException('You cannot create content for this company.');

        if (input.categoryId) {
          // Row-level security already limits this to the caller's own group; an archived category is closed to new content.
          const category = await trx
            .selectFrom('content_categories')
            .select(['group_id', 'status'])
            .where('id', '=', input.categoryId)
            .executeTakeFirst();
          if (!category || category.group_id !== company.group_id)
            throw new BadRequestException('That category does not exist.');
          if (category.status !== 'active')
            throw new BadRequestException('That category is archived: choose another one.');
        }

        const item = await trx
          .insertInto('content_items')
          .values({
            company_id: input.companyId,
            brand_id: input.brandId ?? null,
            category_id: input.categoryId ?? null,
            created_by: access.userId,
          })
          .returning(ITEM_COLUMNS)
          .executeTakeFirstOrThrow();

        const version = await this.insertVersion(trx, access, {
          contentItemId: item.id,
          companyId: item.company_id,
          versionNumber: 1,
          body: input.body,
          targets: await this.resolveTargets(trx, input.targetAccountIds, input, new Map()),
          mediaIds: input.mediaIds ?? [],
        });

        const updated = await trx
          .updateTable('content_items')
          .set({ current_version_id: version.id, updated_at: new Date() })
          .where('id', '=', item.id)
          .returning(ITEM_COLUMNS)
          .executeTakeFirstOrThrow();

        await this.audit.record(trx, {
          action: AuditActions.contentDrafted,
          actorUserId: access.userId,
          targetType: 'content_item',
          targetId: item.id,
          companyId: item.company_id,
          details: {
            brandId: item.brand_id,
            categoryId: item.category_id,
            targetAccountIds: input.targetAccountIds,
          },
        });

        return { ...toItemDto(updated), currentVersion: await this.toVersionDto(trx, version) };
      });
    } catch (error) {
      if (foreignKeyViolation(error))
        throw new BadRequestException('The brand or one of the target accounts does not exist.');
      throw error;
    }
  }

  /**
   * Round 3 (RQ-026): the correction of a published post. A NEW draft in the same company that copies the published version
   * (text, pictures and videos, target accounts) and the item's brand and category, and records which publication it corrects.
   * It runs inside the caller's transaction (the publications service's, next to the audit and the notification), and the caller
   * has already checked who may do this. The creator of the draft is the caller, so the separation of duties holds as always:
   * whoever writes the correction can never approve it. It then goes through the normal submit and approval.
   */
  async createCorrectionDraft(
    trx: Transaction<DB>,
    access: Access,
    source: { publicationId: string; contentItemId: string; contentVersionId: string },
    reason: string,
    extra: { removedOriginal: boolean },
  ): Promise<ContentItemWithVersionDto & ContentItemCorrectionFields> {
    const original = await trx
      .selectFrom('content_items')
      .select(['company_id', 'brand_id', 'category_id'])
      .where('id', '=', source.contentItemId)
      .executeTakeFirstOrThrow();
    const version = await trx
      .selectFrom('content_versions')
      .select(['body'])
      .where('id', '=', source.contentVersionId)
      .executeTakeFirstOrThrow();
    const targets = await trx
      .selectFrom('content_version_targets')
      .select(['social_account_id', 'settings', 'body_override'])
      .where('content_version_id', '=', source.contentVersionId)
      .execute();
    const mediaIds = (await this.media.ofVersion(trx, source.contentVersionId)).map((m) => m.id);

    const item = await trx
      .insertInto('content_items')
      .values({
        company_id: original.company_id,
        brand_id: original.brand_id,
        category_id: original.category_id,
        created_by: access.userId,
        corrects_publication_id: source.publicationId,
      })
      .returning(ITEM_COLUMNS)
      .executeTakeFirstOrThrow();
    const created = await this.insertVersion(trx, access, {
      contentItemId: item.id,
      companyId: item.company_id,
      versionNumber: 1,
      body: version.body,
      targets: targets.map((t) => ({
        socialAccountId: t.social_account_id,
        settings: t.settings as Record<string, NetworkSettingValue>,
        bodyOverride: t.body_override,
      })),
      mediaIds,
    });
    const updated = await trx
      .updateTable('content_items')
      .set({ current_version_id: created.id, updated_at: new Date() })
      .where('id', '=', item.id)
      .returning(ITEM_COLUMNS)
      .executeTakeFirstOrThrow();
    await this.audit.record(trx, {
      action: AuditActions.contentDrafted,
      actorUserId: access.userId,
      targetType: 'content_item',
      targetId: item.id,
      companyId: item.company_id,
      details: {
        brandId: item.brand_id,
        categoryId: item.category_id,
        targetAccountIds: targets.map((t) => t.social_account_id),
        correctsPublicationId: source.publicationId,
        correctionReason: reason,
        originalRemoved: extra.removedOriginal,
      },
    });
    return { ...toItemDto(updated), currentVersion: await this.toVersionDto(trx, created) };
  }

  async edit(
    access: Access,
    id: string,
    input: EditContentItemRequest,
  ): Promise<ContentItemWithVersionDto> {
    try {
      return await this.tenant.run(ctxOf(access), async (trx) => {
        const item = await this.loadItem(trx, access, id, 'content.create', { lock: true });

        // Two people editing the same post: the second save must not silently stack a version on the first one's work.
        if (input.expectedVersionId && input.expectedVersionId !== item.current_version_id)
          throw new ConflictException(STALE_EDIT_MESSAGE);

        const previous = await trx
          .selectFrom('content_versions')
          .select(['version_number'])
          .where('content_item_id', '=', id)
          .orderBy('version_number', 'desc')
          .executeTakeFirstOrThrow();
        const previousTargets = await trx
          .selectFrom('content_version_targets')
          .select(['social_account_id', 'settings', 'body_override'])
          .where('content_version_id', '=', item.current_version_id ?? NIL)
          .execute();
        const targetAccountIds =
          input.targetAccountIds ?? previousTargets.map((r) => r.social_account_id);

        const version = await this.insertVersion(trx, access, {
          contentItemId: id,
          companyId: item.company_id,
          versionNumber: previous.version_number + 1,
          body: input.body,
          targets: await this.resolveTargets(
            trx,
            targetAccountIds,
            input,
            new Map(previousTargets.map((p) => [p.social_account_id, p])),
          ),
          // Omitted = the new version keeps the previous version's pictures and videos.
          mediaIds:
            input.mediaIds ??
            (await this.media.ofVersion(trx, item.current_version_id ?? NIL)).map((m) => m.id),
        });

        // H-04 step 6: a new version needs a new approval. Any decision made against the old version
        // no longer applies, so the item goes back to 'draft' unless it already was one.
        const statusReset = item.status !== 'draft';
        const updated = await trx
          .updateTable('content_items')
          .set({
            current_version_id: version.id,
            status: statusReset ? 'draft' : undefined,
            updated_at: new Date(),
          })
          .where('id', '=', id)
          .returning(ITEM_COLUMNS)
          .executeTakeFirstOrThrow();

        await this.audit.record(trx, {
          action: AuditActions.contentVersionCreated,
          actorUserId: access.userId,
          targetType: 'content_item',
          targetId: id,
          companyId: item.company_id,
          details: { versionNumber: version.version_number, targetAccountIds, statusReset },
        });

        return { ...toItemDto(updated), currentVersion: await this.toVersionDto(trx, version) };
      });
    } catch (error) {
      if (foreignKeyViolation(error))
        throw new BadRequestException('One of the target accounts does not exist.');
      // Two saves at the same instant both asked for the next version number: the database let only one through.
      if (uniqueViolation(error)) throw new ConflictException(STALE_EDIT_MESSAGE);
      throw error;
    }
  }

  /**
   * The accounts of a version with what each network asks for. Settings are checked against the network's own rules (a draft may still miss a
   * required setting; sending for review checks the rest). An account that is not named keeps what the previous version had, or the defaults.
   * Nothing here reaches past the caller's walls: an account the caller cannot see is "not found", like everywhere.
   */
  private async resolveTargets(
    trx: Trx,
    accountIds: string[],
    input: Pick<CreateContentItemRequest, 'networkSettings' | 'bodyOverrides'>,
    previous: Map<string, { settings: Record<string, unknown>; body_override: string | null }>,
  ): Promise<TargetToWrite[]> {
    const unknown = [
      ...Object.keys(input.networkSettings ?? {}),
      ...Object.keys(input.bodyOverrides ?? {}),
    ].filter((id) => !accountIds.includes(id));
    if (unknown.length > 0)
      throw new BadRequestException(
        'Settings or a text of its own were given for an account that is not one of the targets of this post.',
      );
    const accounts = await trx
      .selectFrom('social_accounts')
      .select(['id', 'platform'])
      .where('id', 'in', accountIds)
      .execute();
    const platformOf = new Map(accounts.map((a) => [a.id, a.platform as SocialPlatform]));
    const problems: string[] = [];
    const targets = accountIds.map((id): TargetToWrite => {
      const platform = platformOf.get(id);
      if (!platform)
        throw new BadRequestException('The brand or one of the target accounts does not exist.');
      const given = input.networkSettings?.[id];
      const result = normalizeNetworkSettings(platform, given ?? previous.get(id)?.settings ?? {}, {
        partial: true,
      });
      for (const p of result.problems) problems.push(`${NETWORKS[platform].label}: ${p.message}`);
      const own =
        input.bodyOverrides && id in input.bodyOverrides ? input.bodyOverrides[id] : undefined;
      return {
        socialAccountId: id,
        settings: result.settings,
        bodyOverride: own === undefined ? (previous.get(id)?.body_override ?? null) : own,
      };
    });
    if (problems.length > 0) throw new BadRequestException(problems.join(' '));
    return targets;
  }

  private async insertVersion(
    trx: Trx,
    access: Access,
    v: {
      contentItemId: string;
      companyId: string;
      versionNumber: number;
      body: string;
      targets: TargetToWrite[];
      mediaIds: readonly string[];
    },
  ) {
    const row = await trx
      .insertInto('content_versions')
      .values({
        content_item_id: v.contentItemId,
        company_id: v.companyId,
        version_number: v.versionNumber,
        body: v.body,
        created_by: access.userId,
      })
      .returning(VERSION_COLUMNS)
      .executeTakeFirstOrThrow();
    await trx
      .insertInto('content_version_targets')
      .values(
        v.targets.map((target) => ({
          content_version_id: row.id,
          company_id: v.companyId,
          social_account_id: target.socialAccountId,
          settings: target.settings,
          body_override: target.bodyOverride,
        })),
      )
      .execute();
    await this.media.attach(trx, v.companyId, row.id, v.mediaIds);
    return row;
  }

  private async toVersionDto(
    trx: Trx,
    r: {
      id: string;
      content_item_id: string;
      company_id: string;
      version_number: number;
      body: string;
      created_by: string;
      created_at: Date;
    },
  ): Promise<ContentVersionDto> {
    const targets = await trx
      .selectFrom('content_version_targets')
      .select(['social_account_id', 'settings', 'body_override'])
      .where('content_version_id', '=', r.id)
      .execute();
    return {
      id: r.id,
      contentItemId: r.content_item_id,
      companyId: r.company_id,
      versionNumber: r.version_number,
      body: r.body,
      targetAccountIds: targets.map((t) => t.social_account_id),
      targets: targets.map((t): ContentTargetDto => ({
        socialAccountId: t.social_account_id,
        settings: t.settings as ContentTargetDto['settings'],
        bodyOverride: t.body_override,
      })),
      media: (await this.media.ofVersion(trx, r.id)).map(toMediaDto),
      createdBy: r.created_by,
      createdAt: r.created_at.toISOString(),
    };
  }

  private async groupIdOf(trx: Trx, companyId: string): Promise<string> {
    const company = await trx
      .selectFrom('companies')
      .select('group_id')
      .where('id', '=', companyId)
      .executeTakeFirstOrThrow();
    return company.group_id;
  }

  /** Loads the item under the walls (RLS), 404s if hidden, then re-checks `permission` for its company. */
  /**
   * `lock` takes the row for the rest of the transaction (`select ... for update`): a second writer waits here until the first has
   * committed, and then reads the row the first one left. Without it, two saves of the same post at the same instant both read the same
   * `current_version_id`, both pass the stale-edit check, and the second then numbers its version after the first's: both are kept and
   * the second silently stacks on the first's work, which is exactly what the check exists to prevent.
   */
  private async loadItem(
    trx: Trx,
    access: Access,
    id: string,
    permission: Permission,
    options: { lock?: boolean } = {},
  ) {
    const query = trx.selectFrom('content_items').select(ITEM_COLUMNS).where('id', '=', id);
    const item = await (options.lock ? query.forUpdate() : query).executeTakeFirst();
    if (!item) throw new NotFoundException('Content item not found.');
    const groupId = await this.groupIdOf(trx, item.company_id);
    if (!can(access, permission, { groupId, companyId: item.company_id }))
      throw new ForbiddenException('You cannot act on this content item.');
    return item;
  }
}

const toItemDto = (r: {
  id: string;
  company_id: string;
  brand_id: string | null;
  created_by: string;
  current_version_id: string | null;
  category_id: string | null;
  corrects_publication_id: string | null;
  status: string;
  created_at: Date;
  updated_at: Date;
}): ContentItemDto & ContentItemCorrectionFields => ({
  id: r.id,
  companyId: r.company_id,
  brandId: r.brand_id,
  createdBy: r.created_by,
  currentVersionId: r.current_version_id,
  status: r.status as ContentItemDto['status'],
  categoryId: r.category_id,
  correctsPublicationId: r.corrects_publication_id,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});
