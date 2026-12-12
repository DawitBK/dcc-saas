import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ALERT_BACKOFF_MINUTES, ALERT_MAX_ATTEMPTS } from '@dcc/contracts';
import { sql, type Transaction } from 'kysely';
import type { DB } from '../../platform/database/schema';
import { TenantDb } from '../../platform/tenancy/tenant-db';
import { systemCheckContext } from '../shared/tenant-scope';
import { SweepService } from '../working-hours/sweep.service';
import { readAlertConfig } from './alert-config';
import { AlertSendError, deliver, type TransportOptions } from './alert-transport';

type Trx = Transaction<DB>;

interface Claimed {
  id: string;
  company_id: string;
  recipient_user_id: string;
  subject: string;
  body: string;
  attempts: number;
  /** The address, read at send time: null when the person is no longer an active member with an address. */
  target: string | null;
  /** The five attempts are used up and the last one never reported back (the server stopped during it). */
  exhausted?: boolean;
}

/**
 * Premortem PM-01: sends the e-mails that mirror notifications (`notification_mail`, written by `NotificationsService`
 * in the same transaction as the notification). The sweep job `notification-mail` claims every due row BEFORE sending
 * (moving its next attempt time), so running the sweep twice, or from two processes, sends once; five attempts with the
 * same back-off as the incident alerts; the last failure is recorded on the row and logged without any address. A failed
 * mail never touches the notification itself: the bell still shows it.
 */
@Injectable()
export class NotificationMailService implements OnModuleInit {
  private readonly log = new Logger('NotificationMail');
  /** Timeouts and TLS options of the transport. Tests shorten them; production leaves the defaults. */
  transportOptions: TransportOptions = {};

  constructor(
    private readonly tenant: TenantDb,
    private readonly sweep: SweepService,
  ) {}

  onModuleInit(): void {
    this.sweep.register('notification-mail', (companyId, now) => this.sendDue(companyId, now));
  }

  /** Sends every pending mail of the company that is due. */
  async sendDue(companyId: string, now: Date): Promise<void> {
    const claimed = await this.claim(companyId, now);
    if (claimed.length === 0) return;
    const config = readAlertConfig();
    for (const item of claimed) {
      let error: string | null = null;
      let final = false;
      if (item.exhausted) {
        error = 'The last attempt did not finish (the server stopped during it).';
        final = true;
      } else if (!config.email) {
        error = 'E-mail is no longer configured on this server.';
        final = true;
      } else if (!item.target) {
        error = 'The person is no longer an active member with an e-mail address.';
        final = true;
      } else {
        try {
          await deliver(config, 'email', item.target, item, this.transportOptions);
        } catch (e) {
          error = e instanceof AlertSendError ? e.message : 'The mail could not be sent.';
        }
      }
      await this.settle(item, error, final || item.attempts >= ALERT_MAX_ATTEMPTS, now);
    }
  }

  private async claim(companyId: string, now: Date): Promise<Claimed[]> {
    return this.tenant.run(systemCheckContext(companyId), async (trx) => {
      const due = await trx
        .selectFrom('notification_mail')
        .select(['id', 'company_id', 'recipient_user_id', 'subject', 'body', 'attempts'])
        .where('company_id', '=', companyId)
        .where('status', '=', 'pending')
        .where('next_attempt_at', '<=', now)
        .orderBy('next_attempt_at')
        .orderBy('id')
        .limit(50)
        .forUpdate()
        .skipLocked()
        .execute();
      const claimed: Claimed[] = [];
      for (const row of due) {
        if (row.attempts >= ALERT_MAX_ATTEMPTS) {
          claimed.push({ ...row, target: null, exhausted: true });
          continue;
        }
        const attempts = row.attempts + 1;
        const wait = ALERT_BACKOFF_MINUTES[Math.min(attempts, ALERT_BACKOFF_MINUTES.length) - 1]!;
        await trx
          .updateTable('notification_mail')
          .set({
            attempts,
            next_attempt_at: new Date(now.getTime() + wait * 60_000),
            updated_at: now,
          })
          .where('id', '=', row.id)
          .execute();
        claimed.push({ ...row, attempts, target: await this.addressOf(trx, row) });
      }
      return claimed;
    });
  }

  /** The person's address, read now from their account; the outbox row never stores it. */
  private async addressOf(
    trx: Trx,
    row: { company_id: string; recipient_user_id: string },
  ): Promise<string | null> {
    const { rows } = await sql<{
      email: string;
    }>`select email from alert_recipients(${row.company_id}::uuid, '{}'::text[], ${sql.val([row.recipient_user_id])}::uuid[])`.execute(
      trx,
    );
    return rows[0]?.email ?? null;
  }

  private async settle(
    item: Claimed,
    error: string | null,
    final: boolean,
    now: Date,
  ): Promise<void> {
    await this.tenant.run(systemCheckContext(item.company_id), async (trx) => {
      if (error === null) {
        await trx
          .updateTable('notification_mail')
          .set({ status: 'sent', sent_at: now, last_error: null, updated_at: now })
          .where('id', '=', item.id)
          .execute();
        return;
      }
      await trx
        .updateTable('notification_mail')
        .set({
          ...(final && { status: 'failed' as const }),
          last_error: error.slice(0, 300),
          updated_at: now,
        })
        .where('id', '=', item.id)
        .execute();
      if (final)
        this.log.warn(`A notification mail failed for good after ${item.attempts} attempt(s).`);
    });
  }
}
