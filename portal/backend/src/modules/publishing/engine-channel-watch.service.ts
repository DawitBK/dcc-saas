import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { TenantDb } from '../../platform/tenancy/tenant-db';
import { NotificationsService } from '../notifications/notifications.service';
import { systemCheckContext } from '../shared/tenant-scope';
import { SweepService } from '../working-hours/sweep.service';
import { EngineHealthService } from './engine-health.service';

/** The same notice is not repeated to the same owner for the same account inside this many days. */
const REPEAT_AFTER_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;

/**
 * Premortem PM-14: a network can end the engine's access (a token expires, the page owner removes the app) or the engine can be reset. The
 * engine then reports the channel as disabled, or no longer lists it, and every post to that account fails. Until now nobody was told: the
 * owner of the account found out when a post failed. This sweep job compares each linked account with the engine's list (the one the health
 * probe just read, so it asks the engine nothing more) and tells the account's owner, once a week at most (the time is kept on the account), with the account named. When the
 * engine is silent it says nothing about accounts: that is the engine-health notice's business, and a silent engine proves nothing about a channel.
 */
@Injectable()
export class EngineChannelWatchService implements OnModuleInit {
  private readonly log = new Logger('EngineChannelWatch');

  constructor(
    private readonly tenant: TenantDb,
    private readonly sweep: SweepService,
    private readonly notifications: NotificationsService,
    private readonly health: EngineHealthService,
  ) {}

  onModuleInit(): void {
    // Registered after `engine-health` (providers are initialised in order), so the probe of this round is already in.
    this.sweep.register('engine-channel-watch', (companyId, now) =>
      this.runForCompany(companyId, now),
    );
  }

  async runForCompany(companyId: string, now: Date): Promise<void> {
    await this.health.probe(now);
    const channels = this.health.channels();
    if (channels === null) return;
    const byId = new Map(channels.map((c) => [c.engineChannelId, c]));
    await this.tenant.run(systemCheckContext(companyId), async (trx) => {
      const accounts = await trx
        .selectFrom('social_accounts')
        .select([
          'id',
          'display_name',
          'owner_user_id',
          'engine_channel_id',
          'channel_lost_notified_at',
        ])
        .where('engine_channel_id', 'is not', null)
        .where('status', '!=', 'archived')
        .execute();
      for (const account of accounts) {
        const channel = byId.get(account.engine_channel_id!);
        if (channel && !channel.disabled) {
          // Fine again: forget the old notice, so a later loss is announced afresh.
          if (account.channel_lost_notified_at !== null)
            await trx
              .updateTable('social_accounts')
              .set({ channel_lost_notified_at: null })
              .where('id', '=', account.id)
              .execute();
          continue;
        }
        if (!account.owner_user_id) continue;
        const last = account.channel_lost_notified_at;
        if (last && now.getTime() - last.getTime() < REPEAT_AFTER_DAYS * DAY) continue;
        await this.notifications.notifyUser(trx, {
          companyId,
          recipientUserId: account.owner_user_id,
          eventType: 'account.channel_lost',
          targetType: 'social_account',
          targetId: account.id,
          summary: channel
            ? `The account "${account.display_name}" is switched off in the publishing engine, so posts to it will fail. Ask an engine administrator to connect it again.`
            : `The account "${account.display_name}" is no longer in the publishing engine, so posts to it will fail. Ask an engine administrator to connect it again.`,
        });
        await trx
          .updateTable('social_accounts')
          .set({ channel_lost_notified_at: now })
          .where('id', '=', account.id)
          .execute();
        this.log.warn('An account lost its engine channel; its owner was told.');
      }
    });
  }
}
