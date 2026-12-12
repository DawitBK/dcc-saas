import { Injectable, NotFoundException } from '@nestjs/common';
import {
  ROLES,
  ROLE_PERMISSIONS,
  type Role,
  type MarkedReadDto,
  type NotificationDto,
  type UnreadCountDto,
} from '@dcc/contracts';
import type { Permission } from '@dcc/contracts';
import { randomUUID } from 'node:crypto';
import { sql, type Transaction } from 'kysely';
import { TenantDb } from '../../platform/tenancy/tenant-db';
import type { Access } from '../../platform/authz/authz';
import type { DB } from '../../platform/database/schema';
import { ctxOf } from '../shared/tenant-scope';
import { readAlertConfig } from '../alerts/alert-config';
import { composeNotificationMail, notificationMailOn } from './notification-mail';

type Trx = Transaction<DB>;

const NOTIFICATION_COLUMNS = [
  'id',
  'company_id',
  'event_type',
  'target_type',
  'target_id',
  'summary',
  'read_at',
  'created_at',
] as const;

/**
 * H-06: every notification is a row for the bell; since the premortem (PM-01) the events people must act on are also queued
 * as e-mail (`queueMail`, sent by the sweep). Called by other modules from WITHIN their own TenantDb.run transaction, the
 * same way they call AuditService - never opens its own transaction for a write.
 */
@Injectable()
export class NotificationsService {
  constructor(private readonly tenant: TenantDb) {}

  /** Broadcasts to every active user who currently holds `permission` in this company, or at group
   * level in the company's group (`groupId` is kept for callers; the database derives the group itself). Excludes `excludeUserId` (normally the actor) so nobody is told about
   * their own action. */
  async notifyHolders(
    trx: Trx,
    params: {
      companyId: string;
      groupId: string;
      permission: Permission;
      eventType: NotificationDto['eventType'];
      targetType: string;
      targetId: string;
      summary: string;
      excludeUserId?: string;
      /** More people to leave out (for a notice that must reach each person once across companies). */
      excludeUserIds?: readonly string[];
    },
  ): Promise<string[]> {
    const roles = ROLES.filter((r) => ROLE_PERMISSIONS[r].includes(params.permission));
    if (roles.length === 0) return [];
    // Not a plain query on `memberships`: the actor's row-level scope hides group-level memberships
    // from a company-level person, so group-level holders would be silently skipped. The database
    // function answers for the whole company and its group, and only if the actor may touch the company.
    const { rows: recipients } = await sql<{
      user_id: string;
    }>`select user_id from notification_recipients(${params.companyId}::uuid, ${sql.val(roles)}::text[])`.execute(
      trx,
    );
    const excluded = new Set([params.excludeUserId, ...(params.excludeUserIds ?? [])]);
    const recipientIds = recipients.map((r) => r.user_id).filter((id) => !excluded.has(id));
    await this.insertMany(trx, recipientIds, params);
    return recipientIds;
  }

  /**
   * Broadcasts to every active user who holds one of `roles` in this company or at group level in its
   * group (Round 2: "the Digital Marketing Manager", "the Marketing & Communications Manager", the people an
   * escalation goes to are roles, not permissions). Excludes `excludeUserIds` (the actor, the people already told).
   * Returns the user ids that were notified.
   */
  async notifyRoles(
    trx: Trx,
    params: {
      companyId: string;
      roles: readonly Role[];
      eventType: NotificationDto['eventType'];
      targetType: string;
      targetId: string;
      summary: string;
      excludeUserIds?: readonly string[];
    },
  ): Promise<string[]> {
    if (params.roles.length === 0) return [];
    const { rows } = await sql<{
      user_id: string;
    }>`select user_id from notification_recipients(${params.companyId}::uuid, ${sql.val([...params.roles])}::text[])`.execute(
      trx,
    );
    const excluded = new Set(params.excludeUserIds ?? []);
    const recipientIds = rows.map((r) => r.user_id).filter((id) => !excluded.has(id));
    await this.insertMany(trx, recipientIds, params);
    return recipientIds;
  }

  /** Notifies exactly one person (e.g. the content's creator, once a decision is made on it). */
  async notifyUser(
    trx: Trx,
    params: {
      companyId: string;
      recipientUserId: string;
      eventType: NotificationDto['eventType'];
      targetType: string;
      targetId: string;
      summary: string;
    },
  ): Promise<void> {
    await this.insertMany(trx, [params.recipientUserId], params);
  }

  private async insertMany(
    trx: Trx,
    recipientIds: string[],
    params: {
      companyId: string;
      eventType: NotificationDto['eventType'];
      targetType: string;
      targetId: string;
      summary: string;
    },
  ): Promise<void> {
    if (recipientIds.length === 0) return;
    // The ids are made here, not read back with RETURNING: the actor's row-level scope shows them only their OWN
    // notifications, so a RETURNING on other people's rows is refused by the database.
    const inserted = recipientIds.map((recipientUserId) => ({
      id: randomUUID(),
      recipient_user_id: recipientUserId,
    }));
    await trx
      .insertInto('notifications')
      .values(
        inserted.map((row) => ({
          id: row.id,
          company_id: params.companyId,
          recipient_user_id: row.recipient_user_id,
          event_type: params.eventType,
          target_type: params.targetType,
          target_id: params.targetId,
          summary: params.summary,
        })),
      )
      .execute();
    await this.queueMail(trx, inserted, params);
  }

  /**
   * Premortem PM-01: the same event also goes out by e-mail, so a person who does not have DCC open is still told. One outbox
   * row per notification, written in THIS transaction (a rolled-back action sends nothing) and sent later by the sweep job
   * `notification-mail`. Nothing is queued when this kind of event is not mailed, when `DCC_NOTIFICATION_MAIL=false`, or when
   * the server has no mail settings (then the bell is all there is, and the Alerts screen says the e-mail channel is not set up).
   */
  private async queueMail(
    trx: Trx,
    inserted: { id: string; recipient_user_id: string }[],
    params: {
      companyId: string;
      eventType: NotificationDto['eventType'];
      targetType: string;
      targetId: string;
      summary: string;
    },
  ): Promise<void> {
    if (!notificationMailOn() || !readAlertConfig().email) return;
    const mail = composeNotificationMail(params);
    if (!mail) return;
    await trx
      .insertInto('notification_mail')
      .values(
        inserted.map((row) => ({
          company_id: params.companyId,
          notification_id: row.id,
          recipient_user_id: row.recipient_user_id,
          event_type: params.eventType,
          subject: mail.subject,
          body: mail.body,
        })),
      )
      .execute();
  }

  /** The caller's own inbox, newest first. */
  async list(access: Access, unreadOnly: boolean): Promise<NotificationDto[]> {
    return this.tenant.run(ctxOf(access), async (trx) => {
      let query = trx
        .selectFrom('notifications')
        .select(NOTIFICATION_COLUMNS)
        .orderBy('created_at', 'desc')
        .limit(200);
      if (unreadOnly) query = query.where('read_at', 'is', null);
      const rows = await query.execute();
      return rows.map(toDto);
    });
  }

  async unreadCount(access: Access): Promise<UnreadCountDto> {
    return this.tenant.run(ctxOf(access), async (trx) => {
      const row = await trx
        .selectFrom('notifications')
        .select((eb) => eb.fn.countAll().as('count'))
        .where('read_at', 'is', null)
        .executeTakeFirstOrThrow();
      return { unread: Number(row.count) };
    });
  }

  /** Marks every unread notification of the caller read; returns how many changed. */
  async markAllRead(access: Access): Promise<MarkedReadDto> {
    return this.tenant.run(ctxOf(access), async (trx) => {
      const rows = await trx
        .updateTable('notifications')
        .set({ read_at: new Date() })
        .where('read_at', 'is', null)
        .returning('id')
        .execute();
      return { marked: rows.length };
    });
  }

  async markRead(access: Access, id: string): Promise<NotificationDto> {
    return this.tenant.run(ctxOf(access), async (trx) => {
      const row = await trx
        .updateTable('notifications')
        .set({ read_at: new Date() })
        .where('id', '=', id)
        .returning(NOTIFICATION_COLUMNS)
        .executeTakeFirst();
      // RLS makes someone else's notification invisible to this update, same as every other module.
      if (!row) throw new NotFoundException('Notification not found.');
      return toDto(row);
    });
  }
}

const toDto = (r: {
  id: string;
  company_id: string;
  event_type: string;
  target_type: string;
  target_id: string;
  summary: string;
  read_at: Date | null;
  created_at: Date;
}): NotificationDto => ({
  id: r.id,
  companyId: r.company_id,
  eventType: r.event_type as NotificationDto['eventType'],
  targetType: r.target_type,
  targetId: r.target_id,
  summary: r.summary,
  readAt: r.read_at ? r.read_at.toISOString() : null,
  createdAt: r.created_at.toISOString(),
});
