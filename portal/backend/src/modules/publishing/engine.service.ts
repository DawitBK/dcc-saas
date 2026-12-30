import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  PROVIDER_TO_PLATFORM,
  supportsChannelCapabilities,
  supportsInbox,
  supportsProviderReports,
  type ChannelCapabilityReport,
  type EngineChannel,
  type OperationalEngine,
  type ProviderAppReport,
} from '@dcc/engine-client';
import { NETWORKS, SOCIAL_PLATFORMS } from '@dcc/contracts';
import type {
  EngineChannelDto,
  EngineNetworkDto,
  EngineStatusDto,
  LinkEngineChannelRequest,
  SocialAccountDto,
} from '@dcc/contracts';
import { APP_CONFIG, type AppConfig } from '../../config/env';
import { AuditActions, AuditService } from '../../platform/audit/audit.service';
import { can, type Access } from '../../platform/authz/authz';
import { TenantDb } from '../../platform/tenancy/tenant-db';
import { ctxOf } from '../shared/tenant-scope';
import { EngineHealthService } from './engine-health.service';
import { OPERATIONAL_ENGINE } from './operational-engine.provider';
import { ProvenNetworksService } from './proven-networks.service';

const uniqueViolation = (e: unknown) => (e as { code?: string })?.code === '23505';

/**
 * The bridge between the registry and the operational engine (W-03/W-09 side of the registry, H-02):
 * what the engine is, which channels it holds, and which registered account each channel belongs to.
 * An account can be published to only after it is linked to an engine channel here.
 *
 * DCC stores the engine's channel id and nothing else: no token, no password. The connection to the
 * social network itself is made inside the engine, through the network's official authorisation.
 */
@Injectable()
export class EngineService {
  constructor(
    private readonly tenant: TenantDb,
    private readonly audit: AuditService,
    @Inject(OPERATIONAL_ENGINE) private readonly engine: OperationalEngine,
    @Inject(APP_CONFIG) private readonly cfg: AppConfig,
    private readonly healthService: EngineHealthService,
    private readonly proven: ProvenNetworksService,
  ) {}

  async status(): Promise<EngineStatusDto> {
    const c = this.engine.capabilities();
    return {
      health: await this.healthService.healthNow(),
      provider: c.provider,
      verification: c.verification,
      canPublish: c.publish,
      inbox: c.inbox === true && supportsInbox(this.engine),
      consoleUrl:
        this.cfg.ENGINE_PROVIDER === 'postiz' && this.cfg.POSTIZ_BASE_URL
          ? new URL(this.cfg.POSTIZ_BASE_URL).origin
          : null,
      provenNetworks: this.proven.networks,
      practiceAllowed: this.proven.practiceAllowed,
      notes: c.notes,
    };
  }

  /**
   * Every network DCC knows, with what DCC can do for it (the registry), whether the engine has its developer app set up, how many channels are
   * connected and linked, and what the engine says the network allows. It is the "plug in the developer apps" page: when an app arrives, its
   * environment values go into the engine, and this shows the network as ready.
   */
  async networks(access: Access): Promise<EngineNetworkDto[]> {
    const channels = await this.listFromEngine();
    const apps: ProviderAppReport[] = supportsProviderReports(this.engine)
      ? await this.engine.providerApps().catch(() => [])
      : [];
    const reports: ChannelCapabilityReport[] = supportsChannelCapabilities(this.engine)
      ? await this.engine.channelCapabilities().catch(() => [])
      : [];
    const accounts = await this.tenant.run(ctxOf(access), (trx) =>
      trx.selectFrom('social_accounts').select(['platform', 'engine_channel_id']).execute(),
    );
    const platformOf = (identifier: string) => PROVIDER_TO_PLATFORM[identifier] ?? null;
    return SOCIAL_PLATFORMS.map((platform) => {
      const spec = NETWORKS[platform];
      const providers = apps.filter((a) => platformOf(a.identifier) === platform);
      const mine = channels.filter((c) => c.platform === platform);
      const report = reports.find((r) => mine.some((c) => c.engineChannelId === r.engineChannelId));
      const own = accounts.filter((a) => a.platform === platform);
      return {
        platform,
        label: spec.label,
        features: spec.features,
        readiness:
          providers.length === 0
            ? 'not_reported'
            : providers.some((p) => p.configured)
              ? 'ready'
              : 'needs_app',
        proven: this.proven.networks?.includes(platform) ?? null,
        providers: providers.map((p) => ({
          identifier: p.identifier,
          label: p.label,
          configured: p.configured,
          missing: p.missing,
          redirectPath: p.redirectPath,
          note: p.note,
        })),
        channels: mine.length,
        registeredAccounts: own.length,
        linkedAccounts: own.filter((a) => a.engine_channel_id !== null).length,
        reported: report
          ? {
              comments: report.comments,
              directMessages: report.directMessages,
              hideComment: report.actions.hideComment,
              deleteComment: report.actions.deleteComment,
              blockAuthor: report.actions.blockAuthor,
              removePost: report.actions.removePost,
            }
          : null,
      } satisfies EngineNetworkDto;
    });
  }

  /** The engine's channels, each with the registered account it is linked to (if the caller can see it). */
  async channels(access: Access): Promise<EngineChannelDto[]> {
    const channels = await this.listFromEngine();
    if (channels.length === 0) return [];
    const linked = await this.tenant.run(ctxOf(access), (trx) =>
      trx
        .selectFrom('social_accounts')
        .select(['id', 'engine_channel_id'])
        .where(
          'engine_channel_id',
          'in',
          channels.map((c) => c.engineChannelId),
        )
        .execute(),
    );
    const byChannel = new Map(linked.map((a) => [a.engine_channel_id, a.id]));
    return channels.map((c) => ({
      engineChannelId: c.engineChannelId,
      name: c.name,
      platform: c.platform,
      disabled: c.disabled,
      linkedAccountId: byChannel.get(c.engineChannelId) ?? null,
    }));
  }

  /** Links a registered account to one engine channel, or unlinks it (`engineChannelId: null`). */
  async link(
    access: Access,
    accountId: string,
    input: LinkEngineChannelRequest,
  ): Promise<Pick<SocialAccountDto, 'id' | 'engineChannelId'>> {
    // Ask the engine before opening the transaction: a slow engine must not hold a database lock.
    let channel: EngineChannel | undefined;
    if (input.engineChannelId !== null) {
      channel = (await this.listFromEngine()).find(
        (c) => c.engineChannelId === input.engineChannelId,
      );
      if (!channel)
        throw new BadRequestException('The operational engine has no channel with that id.');
      if (channel.disabled)
        throw new BadRequestException('That channel is disabled in the operational engine.');
    }
    try {
      return await this.tenant.run(ctxOf(access), async (trx) => {
        const account = await trx
          .selectFrom('social_accounts')
          .select(['id', 'company_id', 'platform', 'engine_channel_id'])
          .where('id', '=', accountId)
          .executeTakeFirst();
        if (!account) throw new NotFoundException('Social account not found.');
        const company = await trx
          .selectFrom('companies')
          .select('group_id')
          .where('id', '=', account.company_id)
          .executeTakeFirstOrThrow();
        if (
          !can(access, 'account.manage', {
            groupId: company.group_id,
            companyId: account.company_id,
          })
        )
          throw new ForbiddenException('You cannot manage this account.');
        if (channel && channel.platform !== account.platform)
          throw new BadRequestException(
            `That channel is a ${channel.platform ?? 'network DCC does not govern'} channel; this account is registered as ${account.platform}.`,
          );

        await trx
          .updateTable('social_accounts')
          .set({ engine_channel_id: input.engineChannelId, updated_at: new Date() })
          .where('id', '=', accountId)
          .execute();

        await this.audit.record(trx, {
          action: input.engineChannelId
            ? AuditActions.accountEngineLinked
            : AuditActions.accountEngineUnlinked,
          actorUserId: access.userId,
          targetType: 'social_account',
          targetId: accountId,
          companyId: account.company_id,
          details: { from: account.engine_channel_id, to: input.engineChannelId },
        });
        return { id: accountId, engineChannelId: input.engineChannelId };
      });
    } catch (error) {
      if (uniqueViolation(error))
        throw new ConflictException('That channel is already linked to another account.');
      throw error;
    }
  }

  private async listFromEngine(): Promise<EngineChannel[]> {
    try {
      return await this.engine.listChannels();
    } catch (error) {
      throw new BadGatewayException(
        `The operational engine did not answer: ${error instanceof Error ? error.message : 'unknown error'}`,
      );
    }
  }
}
