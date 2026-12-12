import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import type { EngineHealthDto } from '@dcc/contracts';
import type { EngineChannel, OperationalEngine } from '@dcc/engine-client';
import { TenantDb } from '../../platform/tenancy/tenant-db';
import { NotificationsService } from '../notifications/notifications.service';
import { systemCheckContext } from '../shared/tenant-scope';
import { SweepService } from '../working-hours/sweep.service';
import { OPERATIONAL_ENGINE } from './operational-engine.provider';

/** How long the engine must stay silent before it counts as down (and people are told). `DCC_ENGINE_DOWN_AFTER_SECONDS`, default 300. */
export const downAfterMs = (): number => {
  const seconds = Number(process.env.DCC_ENGINE_DOWN_AFTER_SECONDS ?? 300);
  return (Number.isFinite(seconds) && seconds >= 0 ? seconds : 300) * 1000;
};
/** The status screen probes by itself when the last answer is older than this. */
const STALE_MS = 30_000;

/**
 * Premortem PM-03 / PM-13: the engine runs on another machine (the office laptop, D-37), so it WILL stop answering. Without this, a person
 * finds out when a post fails. The sweep asks the engine for its channel list (the cheapest call that needs the engine's key and its
 * database); a failure is `unreachable`, and after `DCC_ENGINE_DOWN_AFTER_SECONDS` of silence it is `down` and the people who manage
 * accounts are told once (bell + e-mail); when it answers again they are told once more. The state is in memory: after a restart of DCC
 * the clock starts again, which is the safe side (a restart never reports a healthy engine as down).
 * The engine's own error text is never shown or stored: it can carry an address.
 */
@Injectable()
export class EngineHealthService implements OnModuleInit {
  private readonly log = new Logger('EngineHealth');
  private since: Date | null = null;
  private lastOkAt: Date | null = null;
  private probedAt: Date | null = null;
  private inFlight: Promise<void> | null = null;
  private channelList: EngineChannel[] | null = null;
  /** Per company: what its people were last told, so a restart of the sweep never repeats it. */
  private readonly told = new Map<string, 'down' | null>();
  /**
   * The engine is one for every company, but a notice belongs to a company, and a group-level person belongs to all of them: without this they
   * would be told once per company. Each person is told once per outage, and once per recovery.
   */
  private readonly toldDown = new Set<string>();
  private readonly toldRecovered = new Set<string>();

  constructor(
    private readonly tenant: TenantDb,
    private readonly sweep: SweepService,
    private readonly notifications: NotificationsService,
    @Inject(OPERATIONAL_ENGINE) private readonly engine: OperationalEngine,
  ) {}

  onModuleInit(): void {
    this.sweep.register('engine-health', (companyId, now) => this.runForCompany(companyId, now));
  }

  health(now: Date = new Date()): EngineHealthDto {
    const down = this.since !== null && now.getTime() - this.since.getTime() >= downAfterMs();
    return {
      state:
        this.probedAt === null
          ? 'unknown'
          : this.since === null
            ? 'up'
            : down
              ? 'down'
              : 'unreachable',
      since: this.since?.toISOString() ?? null,
      lastOkAt: this.lastOkAt?.toISOString() ?? null,
    };
  }

  /** The channels the engine listed at the last probe; null while it does not answer or was never asked. */
  channels(): EngineChannel[] | null {
    return this.since === null ? this.channelList : null;
  }

  /** The status screen: a fresh answer when the last one is old, so a closed-sweep install still shows the truth. */
  async healthNow(now: Date = new Date()): Promise<EngineHealthDto> {
    if (this.probedAt === null || now.getTime() - this.probedAt.getTime() > STALE_MS)
      await this.probe(now);
    return this.health(now);
  }

  /** One probe per sweep round, however many companies the round visits. */
  async probe(now: Date): Promise<void> {
    if (this.probedAt && this.probedAt.getTime() === now.getTime()) return;
    if (this.inFlight) return this.inFlight;
    this.inFlight = (async () => {
      try {
        this.channelList = await this.engine.listChannels();
        if (this.since) this.log.log('The publishing engine answers again.');
        this.since = null;
        this.lastOkAt = now;
      } catch {
        if (!this.since) {
          this.since = now;
          this.log.warn('The publishing engine did not answer.');
        }
      } finally {
        this.probedAt = now;
      }
    })().finally(() => {
      this.inFlight = null;
    });
    return this.inFlight;
  }

  private async runForCompany(companyId: string, now: Date): Promise<void> {
    await this.probe(now);
    const state = this.health(now).state;
    const told = this.told.get(companyId) ?? null;
    if (state === 'down' && told !== 'down') {
      await this.notify(
        companyId,
        'engine.down',
        'The publishing engine is not answering. Posts that are due will not go out until it is back. Ask IT to check the engine computer.',
      );
      this.told.set(companyId, 'down');
      this.toldRecovered.clear();
    } else if (state === 'up' && told === 'down') {
      await this.notify(
        companyId,
        'engine.recovered',
        'The publishing engine answers again. Check Publishing for posts that did not go out.',
      );
      this.told.set(companyId, null);
      this.toldDown.clear();
    }
  }

  private async notify(
    companyId: string,
    eventType: 'engine.down' | 'engine.recovered',
    summary: string,
  ): Promise<void> {
    const already = eventType === 'engine.down' ? this.toldDown : this.toldRecovered;
    const told = await this.tenant.run(systemCheckContext(companyId), async (trx) => {
      const company = await trx
        .selectFrom('companies')
        .select('group_id')
        .where('id', '=', companyId)
        .executeTakeFirst();
      if (!company) return [];
      return this.notifications.notifyHolders(trx, {
        companyId,
        groupId: company.group_id,
        permission: 'account.manage',
        eventType,
        targetType: 'engine',
        targetId: companyId,
        summary,
        excludeUserIds: [...already],
      });
    });
    // Remembered only after the transaction committed: a failed one is tried again at the next sweep.
    for (const userId of told) already.add(userId);
  }
}
