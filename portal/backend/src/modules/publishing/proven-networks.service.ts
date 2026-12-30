import {
  BadGatewayException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common';
import {
  PRACTICE_CHANNEL_PREFIX,
  type NetworkCheck,
  type OperationalEngine,
} from '@dcc/engine-client';
import { NETWORKS, NETWORK_PROOFS, isPracticeOperation, type SocialPlatform } from '@dcc/contracts';
import { APP_CONFIG, type AppConfig } from '../../config/env';
import { AuditActions, AuditService } from '../../platform/audit/audit.service';
import type { Access } from '../../platform/authz/authz';
import { TenantDb } from '../../platform/tenancy/tenant-db';
import { NotificationsService } from '../notifications/notifications.service';
import { ctxOf, systemCheckContext } from '../shared/tenant-scope';
import { SweepService } from '../working-hours/sweep.service';
import { OPERATIONAL_ENGINE } from './operational-engine.provider';
import { closeRecalled, scheduledRecall } from './scheduled-recall';

/** What a person was trying to do when the network was refused. */
type NetworkAction = 'publish' | 'schedule' | 'reply' | 'hide' | 'delete' | 'block';

const labelOf = (platform: SocialPlatform | null): string =>
  platform ? NETWORKS[platform].label : 'this network';

/**
 * Decision D-40 (owner, 2026-12-25): with the real engine DCC acts only on the networks a real post has been proven on
 * (`DCC_ENGINE_PROVEN_NETWORKS`, which loadConfig accepts only for networks with a recorded proof). Every call that makes something happen on a network asks here first:
 *  - publishing: when a person asks (PublicationsService.prepare) and again when DCC hands the post to the engine (GovernedEngine);
 *  - replies, approved replies, the automatic acknowledgement and moderation: immediately before the engine is called;
 *  - posts already handed over for later: the ENGINE sends those at their time on its own, so a check in DCC would come too late.
 *    `holdScheduled` therefore cancels them in the engine as soon as DCC runs with a list that no longer has their network
 *    (the list can only change with a restart, so it runs at start-up, and every minute after that until each is settled).
 *
 * Not asked: taking a published post down, cancelling a scheduled one, and reading. Those only ever make less public, and they
 * must keep working exactly when a network was taken off the list because something went wrong on it.
 *
 * The practice channels and the engine's practice network reach no real network, so they are always allowed where they exist
 * (production refuses both settings). The fake engine sends nothing anywhere, so it has no list.
 */
@Injectable()
export class ProvenNetworksService implements NetworkCheck, OnModuleInit {
  private readonly log = new Logger('ProvenNetworks');
  /** Publications whose cancellation the engine refused: put on record once, tried again every minute. */
  private readonly reportedStuck = new Set<string>();

  constructor(
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    @Inject(OPERATIONAL_ENGINE) private readonly engine: OperationalEngine,
    private readonly tenant: TenantDb,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly sweep: SweepService,
  ) {}

  onModuleInit(): void {
    this.sweep.register('proven-networks', (companyId, now) => this.holdScheduled(companyId, now), {
      atStart: true,
    });
  }

  /** The networks this server acts on; null = the fake engine, which reaches no network and has no list. */
  get networks(): SocialPlatform[] | null {
    return this.cfg.ENGINE_PROVIDER === 'postiz' ? this.cfg.DCC_ENGINE_PROVEN_NETWORKS : null;
  }

  /** Are practice accounts allowed beside the real engine? (Production refuses both settings.) */
  get practiceAllowed(): boolean {
    return (
      this.networks !== null &&
      (this.cfg.DCC_ENGINE_PRACTICE_CHANNELS === 'true' ||
        this.cfg.DCC_ENGINE_PRACTICE_NETWORK_PLATFORM !== undefined)
    );
  }

  /** NetworkCheck: the refusal in plain words, or null when DCC may act on this channel. */
  async refusal(scope: { companyId: string; channelId: string }): Promise<string | null> {
    if (this.networks === null) return null;
    const account = await this.tenant.run(systemCheckContext(scope.companyId), (trx) =>
      trx
        .selectFrom('social_accounts')
        .select('platform')
        .where('company_id', '=', scope.companyId)
        .where('engine_channel_id', '=', scope.channelId)
        .executeTakeFirst(),
    );
    const platform = (account?.platform as SocialPlatform | undefined) ?? null;
    if (await this.allows(platform, scope.channelId)) return null;
    return this.message(platform);
  }

  /**
   * For a call a person made: does nothing when the network is allowed, otherwise puts the refusal on record and answers 403 in
   * plain words. Nothing else changes: the post, its approval and the message stay as they were.
   */
  async assertAllowed(
    access: Access,
    target: {
      companyId: string;
      channelId: string;
      socialAccountId: string;
      action: NetworkAction;
      details?: Record<string, unknown>;
    },
  ): Promise<void> {
    const refusal = await this.refusal(target);
    if (refusal !== null) await this.refuse(access, target, refusal);
  }

  /** Records a refusal and throws it. Also used for the refusal GovernedEngine makes at the moment of sending. */
  async refuse(
    access: Access,
    target: {
      companyId: string;
      socialAccountId: string;
      action: NetworkAction;
      details?: Record<string, unknown>;
    },
    refusal: string,
  ): Promise<never> {
    await this.tenant.run(ctxOf(access), (trx) =>
      this.audit.record(trx, {
        action: AuditActions.publishingNetworkRefused,
        actorUserId: access.userId,
        targetType: 'social_account',
        targetId: target.socialAccountId,
        companyId: target.companyId,
        details: { attempted: target.action, provenNetworks: this.networks, ...target.details },
      }),
    );
    throw new ForbiddenException({ message: refusal, code: 'NETWORK_NOT_PROVEN' });
  }

  /**
   * One company's posts that wait in the engine for a network this server no longer acts on: cancelled in the engine, recorded on
   * the post with the reason, audited, and the people who may publish are told. The approved version's key is released, so the
   * post can be scheduled again once the network is back on the list. A post whose time has passed is left alone: the engine may
   * have sent it, and only the engine's own answer (the publications sweep) may say what became of it.
   */
  async holdScheduled(companyId: string, now: Date): Promise<void> {
    if (this.networks === null) return;
    const ctx = systemCheckContext(companyId);
    const waiting = await this.tenant.run(ctx, (trx) =>
      trx
        .selectFrom('publications as p')
        .innerJoin('social_accounts as a', 'a.id', 'p.social_account_id')
        .innerJoin('companies as c', 'c.id', 'p.company_id')
        .select([
          'p.id',
          'p.engine_operation_id',
          'p.idempotency_key',
          'p.scheduled_at',
          'p.social_account_id',
          'a.platform',
          'c.group_id',
        ])
        .where('p.company_id', '=', companyId)
        .where('p.status', '=', 'scheduled')
        .where('p.scheduled_at', '>', now)
        .execute(),
    );
    const held: { id: string; label: string }[] = [];
    let recall: Awaited<ReturnType<typeof scheduledRecall>> | null = null;
    for (const row of waiting) {
      // The practice engine's own posts go nowhere, whatever channel the account is linked to today.
      if (isPracticeOperation(row.engine_operation_id)) continue;
      const platform = row.platform as SocialPlatform;
      // The channel the post was handed over for is the last part of its key.
      const channelId = row.idempotency_key.split(':').slice(2).join(':');
      // If it cannot be told whether a channel is the practice network, this throws and the next sweep tries again.
      if (await this.allows(platform, channelId)) continue;

      recall ??= await scheduledRecall(this.engine, waiting);
      const outcome = await recall(row);
      // Sent, or on its way: only the engine's own answer (the publications sweep) may say what became of it.
      if (outcome === 'may_have_gone_out') continue;
      if (outcome === 'unconfirmed') {
        this.log.warn('A scheduled post for a network that is not allowed was not cancelled.');
        if (this.reportedStuck.has(row.id)) continue;
        await this.tenant.run(ctx, (trx) =>
          this.audit.record(trx, {
            action: AuditActions.publicationNetworkHoldFailed,
            actorUserId: null,
            actorSubject: 'system:sweep',
            targetType: 'publication',
            targetId: row.id,
            companyId,
            details: {
              platform,
              engineOperationId: row.engine_operation_id,
              note: 'The engine did not confirm the cancellation. DCC tries again every minute; until then the post may still go out: check the engine.',
            },
          }),
        );
        this.reportedStuck.add(row.id);
        continue;
      }
      const done = await this.tenant.run(ctx, async (trx) => {
        const updated = await closeRecalled(trx, row, {
          completedAt: now,
          error: `Cancelled before its time: ${labelOf(platform)} is not on this server's list of proven networks. The post stays approved: schedule it again when the network is allowed.`,
        });
        if (!updated) return false;
        await this.audit.record(trx, {
          action: AuditActions.publicationCancelled,
          actorUserId: null,
          actorSubject: 'system:sweep',
          targetType: 'publication',
          targetId: row.id,
          companyId,
          details: {
            engineOperationId: row.engine_operation_id,
            reason: 'network_not_proven',
            platform,
            provenNetworks: this.networks,
          },
        });
        return true;
      });
      if (!done) continue;
      this.reportedStuck.delete(row.id);
      held.push({ id: row.id, label: labelOf(platform) });
    }
    if (held.length === 0) return;
    const names = [...new Set(held.map((h) => h.label))].join(', ');
    await this.tenant.run(ctx, (trx) =>
      this.notifications.notifyHolders(trx, {
        companyId,
        groupId: waiting[0]!.group_id,
        permission: 'content.publish',
        eventType: 'publication.held',
        targetType: 'publication',
        targetId: held[0]!.id,
        summary:
          held.length === 1
            ? `A scheduled post was cancelled because DCC does not publish to ${names} yet. It stays approved and can be scheduled again later.`
            : `${held.length} scheduled posts were cancelled because DCC does not publish to ${names} yet. They stay approved and can be scheduled again later.`,
      }),
    );
  }

  private async allows(platform: SocialPlatform | null, channelId: string): Promise<boolean> {
    if (platform !== null && this.networks?.includes(platform)) return true;
    // Practice channels beside the real ones: the composite engine keeps them in memory, nothing leaves this computer.
    if (
      this.cfg.DCC_ENGINE_PRACTICE_CHANNELS === 'true' &&
      channelId.startsWith(PRACTICE_CHANNEL_PREFIX)
    )
      return true;
    // The engine's practice network counts as a real platform (say LinkedIn), so the platform alone cannot tell a pretend LinkedIn
    // from the real one: only the engine knows which kind of channel this is.
    if (platform === null || platform !== this.cfg.DCC_ENGINE_PRACTICE_NETWORK_PLATFORM)
      return false;
    let channels;
    try {
      channels = await this.engine.listChannels();
    } catch {
      throw new BadGatewayException('The operational engine could not be reached.');
    }
    return channels.some(
      (c) => c.engineChannelId === channelId && c.providerIdentifier === 'practice',
    );
  }

  private message(platform: SocialPlatform | null): string {
    const proven = (this.networks ?? []).map(labelOf).join(', ');
    const why =
      platform && NETWORK_PROOFS[platform]
        ? 'because it is not switched on for this server'
        : 'because it has not been proven there';
    return `DCC does not send anything to ${labelOf(platform)} yet, ${why}. Nothing was sent and nothing was lost. Networks DCC sends to today: ${proven}.`;
  }
}
