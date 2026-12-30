import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import {
  GovernedEngine,
  GovernanceRefusedError,
  EngineOutcomeUnknownError,
  type EnginePost,
  type OperationalEngine,
  type PublishRequest,
} from '@dcc/engine-client';
import type {
  PublicationDto,
  PublicationRecordDto,
  BypassCheckResultDto,
  PublicationsQuery,
  PublishContentRequest,
  ReconcileResultDto,
  SettleStuckKeyRequest,
  SettleStuckKeyResultDto,
} from '@dcc/contracts';
import { AuditActions, AuditService } from '../../platform/audit/audit.service';
import { can, type Access } from '../../platform/authz/authz';
import { sql, type Transaction } from 'kysely';
import type { DB } from '../../platform/database/schema';
import { TenantDb } from '../../platform/tenancy/tenant-db';
import { ContentApprovalVerifier } from '../content/approval-verifier';
import { usableApproval } from '../content/approval-state';
import { MediaService } from '../content/media.service';
import { DbIdempotencyStore } from './idempotency-store.service';
import { FreezeService } from './freeze.service';
import { ProvenNetworksService } from './proven-networks.service';
import { OPERATIONAL_ENGINE } from './operational-engine.provider';
import { companyIdsWithPermission, ctxOf, NIL, systemCheckContext } from '../shared/tenant-scope';
import { SweepService } from '../working-hours/sweep.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PublicationRemovalService } from './publication-removal.service';
import { closeRecalled, scheduledRecall } from './scheduled-recall';
import { checkVersionTargets, refuseIfProblems } from '../content/network-checks';
import { PUBLICATION_COLUMNS, toPublicationDto, type PublicationRow } from './publication-record';

type PreparedPublish = {
  companyId: string;
  contentItemId: string;
  contentVersionId: string;
  socialAccountId: string;
  approverUserId: string | null;
  /** Round 2: the approval was given in an emergency by one person (kept in the audit trail of the publication). */
  emergency: { by: string | null; confirmed: boolean } | null;
  request: PublishRequest;
};

/** A stuck idempotency key resolved, inside TenantDb, to the company, content version and channel it was made for. */
type StuckKey = {
  key: string;
  state: 'in_progress' | 'unknown';
  createdAt: Date;
  updatedAt: Date;
  publicationId: string | null;
  /** The scheduled time of the key's publication row: a scheduled publication is matched on this, not on the attempt time. */
  scheduledAt: Date | null;
  companyId: string;
  contentItemId: string;
  contentVersionId: string;
  socialAccountId: string;
  engineChannelId: string;
  text: string;
};

/** Who a settlement is recorded as: a person (reconcile, manual settle) or the sweep (no person, audited as `system:sweep`). */
type Actor = { userId: string | null; subject: string | null };
const SWEEP_ACTOR: Actor = { userId: null, subject: 'system:sweep' };
const actorOf = (access: Access): Actor => ({ userId: access.userId, subject: null });

type SettlementArgs = {
  key: StuckKey | null;
  publication: {
    id: string;
    company_id: string;
    content_item_id: string;
    content_version_id: string;
  } | null;
  kind: 'published' | 'scheduled' | 'failed';
  post: EnginePost | null;
  reason: string;
  failureError: string;
  manual: boolean;
  evidenceExtra?: Record<string, unknown>;
};

/**
 * H-05: the actual "publish" action. Loads what GovernedEngine needs to decide (never trusting the
 * engine or the caller beyond what is looked up here), calls it, then records the outcome as one
 * durable row per idempotency key - a double-click upserts the SAME row rather than creating two.
 */
@Injectable()
export class PublicationsService implements OnModuleInit {
  private readonly engine: GovernedEngine;
  private readonly rawEngine: OperationalEngine;
  private readonly idempotency: DbIdempotencyStore;

  constructor(
    private readonly tenant: TenantDb,
    private readonly audit: AuditService,
    approvals: ContentApprovalVerifier,
    private readonly media: MediaService,
    private readonly notifications: NotificationsService,
    freeze: FreezeService,
    idempotency: DbIdempotencyStore,
    private readonly removal: PublicationRemovalService,
    @Inject(OPERATIONAL_ENGINE) operationalEngine: OperationalEngine,
    private readonly sweep: SweepService,
    private readonly networks: ProvenNetworksService,
  ) {
    this.engine = new GovernedEngine(operationalEngine, approvals, freeze, idempotency, networks);
    // Reading post states and removing a not-yet-sent post publish nothing, so they do not pass the gate.
    this.rawEngine = operationalEngine;
    this.idempotency = idempotency;
  }

  onModuleInit(): void {
    this.sweep.register('publications', (companyId, now) =>
      this.settleOpenForCompany(companyId, now),
    );
  }

  /**
   * The sweep's part (every minute, nobody pressing anything): ask the engine what became of this company's publications that are
   * still pending or scheduled, and record the answer: sent becomes published with its link, a failure becomes failed with the engine's
   * reason, anything the engine still holds stays as it is. The engine sends a post some time after accepting it (about two minutes on the
   * first real post), so "pending" has to settle by itself. It never sends anything; it only records what the engine already did.
   */
  async settleOpenForCompany(companyId: string, now: Date): Promise<void> {
    const ctx = systemCheckContext(companyId);
    const open = await this.tenant.run(ctx, (trx) =>
      trx
        .selectFrom('publications')
        .select([
          'id',
          'company_id',
          'content_item_id',
          'content_version_id',
          'engine_operation_id',
          'scheduled_at',
          'requested_at',
        ])
        .where('company_id', '=', companyId)
        .where('status', 'in', ['scheduled', 'pending'])
        .where('engine_operation_id', 'is not', null)
        .execute(),
    );
    if (open.length === 0) return;
    const day = 24 * 60 * 60 * 1000;
    const times = open.map((p) => (p.scheduled_at ?? p.requested_at).getTime());
    let posts: EnginePost[];
    try {
      posts = await this.rawEngine.listPosts({
        from: new Date(Math.min(...times) - day),
        to: new Date(Math.max(...times, now.getTime()) + day),
      });
    } catch {
      return; // the engine cannot be reached right now: try again next minute
    }
    const byId = new Map(posts.map((p) => [p.engineOperationId, p]));
    for (const publication of open) {
      const post = byId.get(publication.engine_operation_id!);
      const kind =
        post?.state === 'published' ? 'published' : post?.state === 'error' ? 'failed' : null;
      if (!post || !kind) continue;
      await this.tenant.run(ctx, (trx) =>
        this.applySettlement(trx, SWEEP_ACTOR, {
          key: null,
          publication,
          kind,
          post,
          reason: 'Settled by the sweep from the engine own state.',
          failureError: post.error ?? 'The engine reported a failure.',
          manual: false,
        }),
      );
    }
  }

  /** How long publish waits for the engine to say whether an immediate post went out, and how often it asks. */
  confirmWaitMs = 20_000;
  confirmPollMs = 1_500;

  /**
   * The engine's own state of a post it accepted a moment ago, once it is final ('published' or 'error'); null when it is still
   * queued after the wait or the engine cannot be read (the caller then leaves the publication pending, never "published").
   */
  private async awaitEngineAnswer(engineOperationId: string): Promise<EnginePost | null> {
    const deadline = Date.now() + this.confirmWaitMs;
    const hours = 6 * 60 * 60 * 1000;
    for (;;) {
      try {
        const now = Date.now();
        const posts = await this.rawEngine.listPosts({
          from: new Date(now - hours),
          to: new Date(now + hours),
        });
        const post = posts.find((p) => p.engineOperationId === engineOperationId);
        if (post && (post.state === 'published' || post.state === 'error')) return post;
      } catch {
        return null;
      }
      if (Date.now() >= deadline) return null;
      await new Promise((resolve) => setTimeout(resolve, this.confirmPollMs));
    }
  }

  async publish(
    access: Access,
    contentItemId: string,
    input: PublishContentRequest,
  ): Promise<PublicationRecordDto> {
    const prepared = await this.prepare(access, contentItemId, input);
    // D-40: asked here, when a person publishes or schedules, and once more by GovernedEngine when the post is handed over.
    const target = {
      companyId: prepared.companyId,
      channelId: prepared.request.channelId,
      socialAccountId: prepared.socialAccountId,
      action: prepared.request.scheduledAt === null ? ('publish' as const) : ('schedule' as const),
      details: {
        contentItemId: prepared.contentItemId,
        contentVersionId: prepared.contentVersionId,
      },
    };
    await this.networks.assertAllowed(access, target);

    const known = await this.alreadyHandedOver(access, prepared.request);
    if (known) return known;

    try {
      const result = await this.engine.publish(prepared.request);
      if (prepared.request.scheduledAt !== null) {
        return await this.record(access, prepared, {
          status: 'scheduled',
          engineOperationId: result.engineOperationId,
          error: null,
          completedAt: null,
        });
      }
      // The engine accepts a post at once and sends it to the network afterwards, and that can still fail (found 2026-12-01 on the
      // first real post: the engine refused a picture after it had accepted the post, and DCC said "published"). So "accepted" is
      // not "published": ask the engine for the post's own state and record that. If it has not settled yet, the publication stays
      // pending, which reconciliation ("Check with the engine") settles when the engine has an answer.
      const answer = await this.awaitEngineAnswer(result.engineOperationId);
      if (answer?.state === 'published')
        return await this.record(access, prepared, {
          status: 'published',
          engineOperationId: result.engineOperationId,
          error: null,
          completedAt: new Date(),
        });
      if (answer?.state === 'error')
        return await this.record(access, prepared, {
          status: 'failed',
          engineOperationId: result.engineOperationId,
          error: answer.error ?? 'The engine reported a failure.',
          completedAt: new Date(),
        });
      return await this.record(access, prepared, {
        status: 'pending',
        engineOperationId: result.engineOperationId,
        error: null,
        completedAt: null,
      });
    } catch (error) {
      if (error instanceof GovernanceRefusedError) {
        if (error.reason === 'not_approved' || error.reason === 'frozen')
          throw new ForbiddenException(error.message);
        if (error.reason === 'network_not_proven')
          return await this.networks.refuse(access, target, error.message);
        // 'in_progress' / 'outcome_unknown': a prior attempt already owns this key. Nothing new to
        // record - whichever attempt resolves it will update the one row that already exists.
        throw new ConflictException(error.message);
      }
      // The outcome genuinely could not be confirmed (timeout, 5xx): record it as still unresolved,
      // never as a silent success or a safe-to-retry failure. GovernedEngine has already marked the
      // idempotency key 'unknown', so a blind retry of the SAME request is refused until reconciled.
      const message = error instanceof Error ? error.message : 'Unknown engine error.';
      return await this.record(access, prepared, {
        status: error instanceof EngineOutcomeUnknownError ? 'pending' : 'failed',
        engineOperationId: null,
        error: message,
        completedAt: error instanceof EngineOutcomeUnknownError ? null : new Date(),
      });
    }
  }

  /**
   * This version was already handed over for this account: nothing is sent, and the record keeps saying what really happened to it.
   * Without this, asking again wrote the new request over the old record: a published post became "scheduled" (and Cancel then freed
   * its key, so it could go out twice), and a scheduled post became "waiting", which nobody can cancel.
   */
  private async alreadyHandedOver(
    access: Access,
    request: PublishRequest,
  ): Promise<PublicationRecordDto | null> {
    const row = await this.tenant.run(ctxOf(access), (trx) =>
      trx
        .selectFrom('publications')
        .select(PUBLICATION_COLUMNS)
        .where('idempotency_key', '=', request.idempotencyKey)
        .executeTakeFirst(),
    );
    if (!row) return null;
    if (row.status === 'published') return toPublicationDto(row);
    if (row.status === 'scheduled') {
      if (request.scheduledAt && request.scheduledAt.getTime() === row.scheduled_at?.getTime())
        return toPublicationDto(row);
      throw new ConflictException(
        `This version is already scheduled for this account, for ${row.scheduled_at?.toISOString()}. To send it at another time, cancel it first.`,
      );
    }
    // The engine has it, or had it and could not send it: planning it for later would only give the old attempt a new time.
    if (
      request.scheduledAt &&
      (await this.idempotency.get(request.idempotencyKey))?.state === 'done'
    )
      throw new ConflictException(
        row.status === 'failed'
          ? 'The engine already took this version for this account and could not send it. Correct the post and have the new version approved, then schedule that.'
          : 'This version was already handed to the engine for this account. Wait for its answer.',
      );
    return null;
  }

  /**
   * Turns the stuck idempotency keys into what the engine should hold for them: the company comes from the
   * key's content item (<contentItemId>:<version>:<channelId>; the key table has no company column), so a key
   * of a company outside companyIds is never seen. Shared by the reconcile, the bypass check and the manual settle.
   */
  private async resolveStuckKeys(
    trx: Transaction<DB>,
    companyIds: string[],
    stuckKeys: Awaited<ReturnType<DbIdempotencyStore['listStuck']>>,
    publications: Array<{ id: string; idempotency_key: string; scheduled_at: Date | null }>,
  ): Promise<StuckKey[]> {
    const keys: StuckKey[] = [];
    for (const key of stuckKeys) {
      const parsed = parseIdempotencyKey(key.key);
      if (!parsed) continue;
      const row = await trx
        .selectFrom('content_items as i')
        .innerJoin('companies as c', 'c.id', 'i.company_id')
        .innerJoin('content_versions as v', (join) =>
          join.onRef('v.content_item_id', '=', 'i.id').onRef('v.company_id', '=', 'i.company_id'),
        )
        .innerJoin('social_accounts as a', 'a.company_id', 'i.company_id')
        .select([
          'i.company_id as companyId',
          'v.id as contentVersionId',
          'v.body as text',
          'a.id as socialAccountId',
          'a.engine_channel_id as engineChannelId',
        ])
        .where('i.id', '=', parsed.contentItemId)
        .where('i.company_id', 'in', companyIds.length ? companyIds : [NIL])
        .where('v.version_number', '=', parsed.versionNumber)
        .where('a.engine_channel_id', '=', parsed.engineChannelId)
        .executeTakeFirst();
      if (!row || row.engineChannelId === null) continue;
      const publication = publications.find((p) => p.idempotency_key === key.key);
      keys.push({
        ...key,
        publicationId: publication?.id ?? null,
        scheduledAt: publication?.scheduled_at ?? null,
        companyId: row.companyId,
        contentVersionId: row.contentVersionId,
        socialAccountId: row.socialAccountId,
        text: row.text,
        engineChannelId: row.engineChannelId as string,
        contentItemId: parsed.contentItemId,
      });
    }
    return keys;
  }

  /** H-16: inspect recent engine posts without sending or deleting anything. */
  async reconcileBypass(access: Access): Promise<BypassCheckResultDto> {
    const stuckKeys = await this.idempotency.listStuck();
    const scope = await this.tenant.run(ctxOf(access), async (trx) => {
      // Opening an incident needs incident.manage everywhere else, so the same permission scopes this check.
      const companyIds = await companyIdsWithPermission(trx, access, 'incident.manage');
      const channels = await trx
        .selectFrom('social_accounts as a')
        .innerJoin('companies as c', 'c.id', 'a.company_id')
        .select([
          'a.id as socialAccountId',
          'a.company_id as companyId',
          'a.engine_channel_id as engineChannelId',
          'c.group_id as groupId',
        ])
        .where('a.company_id', 'in', companyIds.length ? companyIds : [NIL])
        .where('a.engine_channel_id', 'is not', null)
        .execute();
      const publications = await trx
        .selectFrom('publications')
        .select(['engine_operation_id as engineOperationId', 'company_id as companyId'])
        .where('company_id', 'in', companyIds.length ? companyIds : [NIL])
        .where('engine_operation_id', 'is not', null)
        .execute();
      // A post DCC really sent whose outcome is still unsettled has no publication id yet: not a bypass.
      // (a stuck scheduled publication is matched on its scheduled time, so its row is read for that time only.)
      const stuckPublications = stuckKeys.length
        ? await trx
            .selectFrom('publications')
            .select(['id', 'idempotency_key', 'scheduled_at'])
            .where('company_id', 'in', companyIds.length ? companyIds : [NIL])
            .where(
              'idempotency_key',
              'in',
              stuckKeys.map((key) => key.key),
            )
            .execute()
        : [];
      const stuck = await this.resolveStuckKeys(trx, companyIds, stuckKeys, stuckPublications);
      return { channels, publications, stuck };
    });
    let posts;
    try {
      posts = await this.rawEngine.listPosts({
        from: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000),
        to: new Date(Date.now() + 24 * 60 * 60 * 1000),
      });
    } catch {
      throw new BadGatewayException('The operational engine could not be reached.');
    }
    const channels = new Map(scope.channels.map((channel) => [channel.engineChannelId!, channel]));
    const authorized = new Map(
      scope.publications.map((publication) => [
        publication.engineOperationId!,
        publication.companyId,
      ]),
    );
    const suspects = posts.filter((post) => {
      const channel = channels.get(post.engineChannelId);
      if (channel === undefined) return false;
      if (post.creationMethod !== 'api') return true;
      if (authorized.get(post.engineOperationId) === channel.companyId) return false;
      return !scope.stuck.some((key) =>
        isStuckCandidate(post, key.engineChannelId, key.text, stuckReferenceTime(key)),
      );
    });
    let incidentsCreated = 0;
    let incidentsUpdated = 0;
    await this.tenant.run(ctxOf(access), async (trx) => {
      for (const post of suspects) {
        const channel = channels.get(post.engineChannelId)!;
        const title = `Suspected bypass post ${post.engineOperationId}`;
        const evidence = JSON.stringify({
          engineOperationId: post.engineOperationId,
          engineChannelId: post.engineChannelId,
          state: post.state,
          publishDate: post.publishDate?.toISOString() ?? null,
          releaseUrl: post.releaseUrl,
          networkPostId: post.networkPostId,
          creationMethod: post.creationMethod,
          content: post.content,
        });
        const existing = await trx
          .selectFrom('incidents')
          .select(['id', 'status', 'description'])
          .where('company_id', '=', channel.companyId)
          .where('title', '=', title)
          .executeTakeFirst();
        if (existing) {
          // A person who resolved or closed it has decided: leave it alone. Nothing changed: no new audit entry.
          if (existing.status === 'resolved' || existing.status === 'closed') continue;
          if (existing.description === evidence) continue;
          await trx
            .updateTable('incidents')
            .set({ description: evidence, severity: 'high' })
            .where('id', '=', existing.id)
            .execute();
          await this.audit.record(trx, {
            action: AuditActions.incidentUpdated,
            actorUserId: access.userId,
            targetType: 'incident',
            targetId: existing.id,
            companyId: channel.companyId,
            details: { suspectedBypass: true, evidence },
          });
          incidentsUpdated += 1;
          continue;
        }
        const incident = await trx
          .insertInto('incidents')
          .values({
            company_id: channel.companyId,
            social_account_id: channel.socialAccountId,
            title,
            description: evidence,
            severity: 'high',
            opened_by: access.userId,
          })
          .returning(['id'])
          .executeTakeFirstOrThrow();
        await this.audit.record(trx, {
          action: AuditActions.incidentOpened,
          actorUserId: access.userId,
          targetType: 'incident',
          targetId: incident.id,
          companyId: channel.companyId,
          details: { suspectedBypass: true, evidence },
        });
        await this.notifications.notifyHolders(trx, {
          companyId: channel.companyId,
          groupId: channel.groupId,
          permission: 'incident.read',
          eventType: 'incident.opened',
          targetType: 'incident',
          targetId: incident.id,
          summary: `Suspected bypass post detected: ${post.engineOperationId}.`,
          excludeUserId: access.userId,
        });
        incidentsCreated += 1;
      }
    });
    return {
      checked: posts.length,
      suspected: suspects.length,
      incidentsCreated,
      incidentsUpdated,
    };
  }

  /** Newest first; with `from`/`to` only what is planned or was sent in that window (the calendar). */
  async list(access: Access, range: PublicationsQuery = {}): Promise<PublicationRecordDto[]> {
    return this.tenant.run(ctxOf(access), async (trx) => {
      const companyIds = await companyIdsWithPermission(trx, access, 'content.read');
      const rows = await trx
        .selectFrom('publications')
        .select(PUBLICATION_COLUMNS)
        .where('company_id', 'in', companyIds.length ? companyIds : [NIL])
        .$if(range.from !== undefined, (q) =>
          q.where(
            (eb) => eb.fn.coalesce('scheduled_at', 'requested_at'),
            '>=',
            new Date(range.from!),
          ),
        )
        .$if(range.to !== undefined, (q) =>
          q.where(
            (eb) => eb.fn.coalesce('scheduled_at', 'requested_at'),
            '<=',
            new Date(range.to!),
          ),
        )
        .orderBy('requested_at', 'desc')
        .execute();
      // Round 3: who may remove or correct each post, and the corrections made of it, depend on the caller.
      return this.removal.enrich(trx, access, rows.map(toPublicationDto));
    });
  }

  /** Cancel a scheduled publication before its time. */
  async cancel(access: Access, id: string): Promise<PublicationRecordDto> {
    const row = await this.tenant.run(ctxOf(access), async (trx) => {
      const publication = await trx
        .selectFrom('publications as p')
        .innerJoin('companies as c', 'c.id', 'p.company_id')
        .select([
          'p.id',
          'p.company_id',
          'p.status',
          'p.engine_operation_id',
          'p.idempotency_key',
          'p.scheduled_at',
          'c.group_id',
        ])
        .where('p.id', '=', id)
        .executeTakeFirst();
      if (!publication) throw new NotFoundException('Publication not found.');
      if (
        !can(access, 'content.publish', {
          groupId: publication.group_id,
          companyId: publication.company_id,
        })
      )
        throw new ForbiddenException('You cannot cancel this publication.');
      if (publication.status !== 'scheduled')
        throw new ConflictException(
          `Only a scheduled publication can be cancelled; this one is ${publication.status}.`,
        );
      return publication;
    });

    const recall = await scheduledRecall(this.rawEngine, [row]);
    const outcome = await recall(row);
    if (outcome === 'may_have_gone_out')
      throw new ConflictException(
        'This post can no longer be cancelled: its time has come and it may already have gone out. DCC asks the engine every minute and shows what happened. If it is out, use "Remove" on the publication.',
      );
    if (outcome === 'unconfirmed')
      throw new BadGatewayException(
        'The engine did not confirm the cancellation. The post may still go out: check the engine.',
      );

    return this.tenant.run(ctxOf(access), async (trx) => {
      // The same approved version may be scheduled again afterwards: its key is freed together with the record.
      const updated = await closeRecalled(trx, row, { completedAt: new Date() });
      if (!updated) throw new ConflictException('Somebody else settled this publication first.');
      await this.audit.record(trx, {
        action: AuditActions.publicationCancelled,
        actorUserId: access.userId,
        targetType: 'publication',
        targetId: id,
        companyId: row.company_id,
        details: { engineOperationId: row.engine_operation_id },
      });
      return toPublicationDto(updated);
    });
  }

  /**
   * Reconciliation, on request: ask the engine what became of the scheduled and unresolved publications
   * and record it. A scheduled post that went out becomes "published" with its link; one the engine
   * reports as failed becomes "failed". A stuck scheduled publication is matched on its scheduled time and,
   * when the engine holds it queued, recorded as "scheduled". Nothing is published by this.
   */
  async reconcile(access: Access): Promise<ReconcileResultDto> {
    const stuckKeys = await this.idempotency.listStuck();
    const inventory = await this.tenant.run(ctxOf(access), async (trx) => {
      const companyIds = await companyIdsWithPermission(trx, access, 'content.publish');
      const publications = await trx
        .selectFrom('publications')
        .select([
          'id',
          'company_id',
          'content_item_id',
          'content_version_id',
          'idempotency_key',
          'engine_operation_id',
          'scheduled_at',
          'requested_at',
        ])
        .where('company_id', 'in', companyIds.length ? companyIds : [NIL])
        .where('status', 'in', ['scheduled', 'pending'])
        .execute();

      const keys = await this.resolveStuckKeys(trx, companyIds, stuckKeys, publications);
      return { publications, keys };
    });
    const open = inventory.publications.filter(
      (publication) =>
        publication.engine_operation_id !== null ||
        inventory.keys.some((key) => key.publicationId === publication.id),
    );
    const result: ReconcileResultDto = {
      checked: open.length + inventory.keys.filter((key) => key.publicationId === null).length,
      published: 0,
      failed: 0,
      scheduled: 0,
      stillWaiting: 0,
      unresolvedKeys: [],
    };
    if (open.length === 0 && inventory.keys.length === 0) return result;

    const times = [
      ...open.map((p) => (p.scheduled_at ?? p.requested_at).getTime()),
      ...inventory.keys.map((key) => stuckReferenceTime(key).getTime()),
    ];
    const day = 24 * 60 * 60 * 1000;
    let posts;
    try {
      posts = await this.rawEngine.listPosts({
        from: new Date(Math.min(...times) - day),
        to: new Date(Math.max(...times, Date.now()) + day),
      });
    } catch {
      throw new BadGatewayException('The operational engine could not be reached.');
    }
    const byId = new Map(posts.map((p) => [p.engineOperationId, p]));

    const settle = async (
      key: StuckKey | null,
      publication: (typeof open)[number] | null,
      post: EnginePost,
    ): Promise<'published' | 'scheduled' | 'failed' | undefined> => {
      // A queued post settles only a stuck SCHEDULED publication: that is where "queued" is the answer.
      const kind =
        post.state === 'published'
          ? 'published'
          : post.state === 'error'
            ? 'failed'
            : post.state === 'queued' && key !== null && publication?.scheduled_at
              ? 'scheduled'
              : undefined;
      if (kind === undefined) return undefined;
      const settled = await this.tenant.run(ctxOf(access), (trx) =>
        this.applySettlement(trx, access, {
          key,
          publication,
          kind,
          post,
          reason: post.error ?? 'Unique engine match.',
          failureError: post.error ?? 'The engine reported a failure.',
          manual: false,
        }),
      );
      return settled ? kind : undefined;
    };

    for (const p of open) {
      const stuck = inventory.keys.find((key) => key.publicationId === p.id) ?? null;
      const candidates = !p.engine_operation_id && stuck ? candidatesFor(posts, stuck) : [];
      const post = p.engine_operation_id
        ? byId.get(p.engine_operation_id)
        : candidates.length === 1
          ? candidates[0]
          : undefined;
      const kind = post ? await settle(stuck, p, post) : undefined;
      if (kind === undefined) {
        result.stillWaiting += 1;
        if (stuck)
          result.unresolvedKeys.push({
            key: stuck.key,
            state: stuck.state,
            publicationId: p.id,
            reason:
              candidates.length > 1 ? 'ambiguous_match' : post ? 'engine_waiting' : 'no_match',
            ...(candidates.length > 1 && {
              candidateEngineOperationIds: candidates.map((c) => c.engineOperationId),
            }),
          });
        continue;
      }
      result[kind] = (result[kind] ?? 0) + 1;
    }
    for (const key of inventory.keys.filter((candidate) => candidate.publicationId === null)) {
      const candidates = candidatesFor(posts, key);
      const post = candidates.length === 1 ? candidates[0] : undefined;
      const kind = post ? await settle(key, null, post) : undefined;
      if (kind === undefined) {
        result.stillWaiting += 1;
        result.unresolvedKeys.push({
          key: key.key,
          state: key.state,
          reason: candidates.length > 1 ? 'ambiguous_match' : post ? 'engine_waiting' : 'no_match',
          ...(candidates.length > 1 && {
            candidateEngineOperationIds: candidates.map((c) => c.engineOperationId),
          }),
        });
        continue;
      }
      result[kind] = (result[kind] ?? 0) + 1;
    }
    return result;
  }

  /**
   * H-17: a person who may publish for the key's company settles a stuck key that reconciliation could not:
   * `published` names the engine post that is this publication (checked against the engine: same channel,
   * created through the API like DCC's own posts, sent or queued, not already claimed), `not_published` says
   * nothing was sent (refused while the engine still holds a matching post, because releasing the key would
   * allow a second send). Resolver, time, evidence and reason are audited in the same transaction as the change.
   * A key outside the caller's companies, or one that is not stuck, answers 404 so its existence is not revealed.
   */
  async settleStuckKey(
    access: Access,
    key: string,
    input: SettleStuckKeyRequest,
  ): Promise<SettleStuckKeyResultDto> {
    const notFound = () => new NotFoundException('No unsettled publish key with that name.');
    const stuckRow = await this.idempotency.findStuck(key);
    if (!stuckRow) throw notFound();
    const resolved = await this.tenant.run(ctxOf(access), async (trx) => {
      const companyIds = await companyIdsWithPermission(trx, access, 'content.publish');
      const publications = await trx
        .selectFrom('publications')
        .select([
          'id',
          'company_id',
          'content_item_id',
          'content_version_id',
          'idempotency_key',
          'scheduled_at',
        ])
        .where('company_id', 'in', companyIds.length ? companyIds : [NIL])
        .where('idempotency_key', '=', key)
        .execute();
      const [stuck] = await this.resolveStuckKeys(trx, companyIds, [stuckRow], publications);
      return stuck ? { stuck, publication: publications[0] ?? null } : undefined;
    });
    if (!resolved) throw notFound();
    const { stuck, publication } = resolved;

    // A person settling by hand looks further ahead than the automatic match: with no publication row nothing
    // says whether the lost publish was meant for later, and a queued post must still be found.
    const day = 24 * 60 * 60 * 1000;
    const reference = stuckReferenceTime(stuck).getTime();
    let posts: EnginePost[];
    try {
      posts = await this.rawEngine.listPosts({
        from: new Date(reference - day),
        to: new Date(Math.max(reference, Date.now()) + SETTLE_LOOKAHEAD_DAYS * day),
      });
    } catch {
      throw new BadGatewayException('The operational engine could not be reached.');
    }

    let settlement: SettlementArgs;
    if (input.outcome === 'published') {
      const post = posts.find((p) => p.engineOperationId === input.engineOperationId);
      if (!post)
        throw new BadRequestException(
          'The engine does not report a post with that id in the time window of this key.',
        );
      if (post.engineChannelId !== stuck.engineChannelId)
        throw new ConflictException('That post is on a different channel than this publish key.');
      if (post.creationMethod !== 'api')
        throw new ConflictException(
          'That post was not created through the DCC publishing path, so it cannot settle a DCC publish key. It is a suspected bypass: use the bypass check.',
        );
      if (post.state !== 'published' && post.state !== 'queued')
        throw new ConflictException(
          `That post is ${post.state}: only a sent or queued post can settle a key as published.`,
        );
      if (post.state === 'queued' && !post.publishDate)
        throw new ConflictException('That queued post has no scheduled time.');
      const claimed = await this.engineIdClaimedElsewhere(access, post.engineOperationId, key);
      if (claimed)
        throw new ConflictException('That post already belongs to another publication of DCC.');
      settlement = {
        key: stuck,
        publication,
        kind: post.state === 'published' ? 'published' : 'scheduled',
        post,
        reason: input.reason,
        failureError: input.reason,
        manual: true,
        evidenceExtra: { textMatches: normalizeText(post.content) === normalizeText(stuck.text) },
      };
    } else {
      // Any sent or queued DCC-made post with this text on this channel blocks the declaration, at whatever time.
      const blocking = posts.filter(
        (p) =>
          p.engineChannelId === stuck.engineChannelId &&
          p.creationMethod === 'api' &&
          normalizeText(p.content) === normalizeText(stuck.text) &&
          (p.state === 'published' || p.state === 'queued'),
      );
      if (blocking.length > 0)
        throw new ConflictException(
          'The engine holds a post that matches this key. Settle it as published and name that post instead; releasing the key would allow a second send.',
        );
      settlement = {
        key: stuck,
        publication,
        kind: 'failed',
        post: null,
        reason: input.reason,
        failureError: `Declared not published: ${input.reason}`,
        manual: true,
        evidenceExtra: { declaredNotPublished: true, enginePostsChecked: posts.length },
      };
    }

    const applied = await this.tenant.run(ctxOf(access), async (trx) => {
      // The company is re-checked inside the writing transaction, next to the change itself.
      const companyIds = await companyIdsWithPermission(trx, access, 'content.publish');
      if (!companyIds.includes(stuck.companyId)) throw notFound();
      return this.applySettlement(trx, access, settlement);
    });
    if (!applied) throw new ConflictException('This publish key was settled by someone else.');
    return {
      key,
      outcome: settlement.kind === 'failed' ? 'not_published' : settlement.kind,
      // A record that was just settled is published, scheduled or failed, never removed.
      publication: applied.publication
        ? (toPublicationDto(applied.publication) as unknown as PublicationDto)
        : null,
    };
  }

  /** True when this engine post id is already on another DCC publication or was already given to another key. */
  private async engineIdClaimedElsewhere(
    access: Access,
    engineOperationId: string,
    exceptKey: string,
  ): Promise<boolean> {
    return this.tenant.run(ctxOf(access), async (trx) => {
      const companyIds = await companyIdsWithPermission(trx, access, 'content.publish');
      const publication = await trx
        .selectFrom('publications')
        .select('id')
        .where('company_id', 'in', companyIds.length ? companyIds : [NIL])
        .where('engine_operation_id', '=', engineOperationId)
        .where('idempotency_key', '!=', exceptKey)
        .executeTakeFirst();
      if (publication) return true;
      const key = await trx
        .selectFrom('idempotency_keys')
        .select('key')
        .where(sql<boolean>`result ->> 'engineOperationId' = ${engineOperationId}`)
        .where('key', '!=', exceptKey)
        .executeTakeFirst();
      return key !== undefined;
    });
  }

  /**
   * The one place a stuck key or an unresolved publication is closed from what the engine holds (or a person
   * declared): key state, the publication record (created when a crash left none), the content item and the
   * audit event all change in the caller's transaction. Returns null when the key is no longer stuck (someone else
   * settled it first), changing nothing.
   */
  private async applySettlement(
    trx: Transaction<DB>,
    who: Access | Actor,
    args: SettlementArgs,
  ): Promise<{ publication: PublicationRow | null } | null> {
    const actor: Actor = 'subject' in who ? who : actorOf(who);
    const { key, kind, post } = args;
    const now = new Date();
    if (key) {
      const settled =
        kind === 'failed'
          ? await trx
              .deleteFrom('idempotency_keys')
              .where('key', '=', key.key)
              .where('state', 'in', ['in_progress', 'unknown'])
              .returning('key')
              .executeTakeFirst()
          : await trx
              .updateTable('idempotency_keys')
              .set({
                state: 'done',
                result: {
                  engineOperationId: post!.engineOperationId,
                  engineChannelId: post!.engineChannelId,
                },
                updated_at: now,
              })
              .where('key', '=', key.key)
              .where('state', 'in', ['in_progress', 'unknown'])
              .returning('key')
              .executeTakeFirst();
      if (!settled) return null;
    }

    let row: PublicationRow | null = null;
    let recordCreated = false;
    if (args.publication) {
      row = await trx
        .updateTable('publications')
        .set({
          status: kind,
          ...(post && {
            engine_operation_id: post.engineOperationId,
            external_post_url: post.releaseUrl,
          }),
          error: kind === 'failed' ? args.failureError : null,
          completed_at: kind === 'scheduled' ? null : now,
          // A queued post found for a publication that has no scheduled time of its own takes the engine's.
          ...(kind === 'scheduled' && post?.publishDate && { scheduled_at: post.publishDate }),
        })
        .where('id', '=', args.publication.id)
        .returning(PUBLICATION_COLUMNS)
        .executeTakeFirstOrThrow();
    } else if (key && post && kind !== 'failed') {
      // A crash between the engine accepting the post and DCC saving its record left only the key. The post is
      // DCC's own (created through the gate), so it gets its record now: otherwise the bypass check would flag it.
      const approval = await trx
        .selectFrom('approval_decisions as d')
        .innerJoin('approval_requests as r', 'r.id', 'd.approval_request_id')
        .select('d.decided_by')
        .where('r.content_version_id', '=', key.contentVersionId)
        .where('d.decision', '=', 'approved')
        .orderBy('d.decided_at', 'desc')
        .executeTakeFirst();
      const completedAt = kind === 'published' ? (post.publishDate ?? now) : null;
      row = await trx
        .insertInto('publications')
        .values({
          company_id: key.companyId,
          content_item_id: key.contentItemId,
          content_version_id: key.contentVersionId,
          social_account_id: key.socialAccountId,
          // After a crash nothing records who pressed publish: the resolver is recorded, in the audit event too.
          requested_by: actor.userId!,
          approved_by: approval?.decided_by ?? null,
          idempotency_key: key.key,
          engine_operation_id: post.engineOperationId,
          external_post_url: post.releaseUrl,
          status: kind,
          scheduled_at: kind === 'scheduled' ? post.publishDate : null,
          completed_at: completedAt,
        })
        .onConflict((oc) =>
          oc.column('idempotency_key').doUpdateSet({
            status: kind,
            engine_operation_id: post.engineOperationId,
            external_post_url: post.releaseUrl,
            completed_at: completedAt,
          }),
        )
        .returning(PUBLICATION_COLUMNS)
        .executeTakeFirstOrThrow();
      recordCreated = true;
    }

    const companyId = key?.companyId ?? args.publication!.company_id;
    if (kind === 'published') {
      await trx
        .updateTable('content_items')
        .set({ status: 'published', updated_at: now })
        .where('id', '=', key?.contentItemId ?? args.publication!.content_item_id)
        .where(
          'current_version_id',
          '=',
          key?.contentVersionId ?? args.publication!.content_version_id,
        )
        .execute();
    }
    await this.audit.record(trx, {
      action:
        kind === 'published'
          ? AuditActions.publicationPublished
          : kind === 'scheduled'
            ? AuditActions.publicationScheduled
            : AuditActions.publicationFailed,
      actorUserId: actor.userId,
      actorSubject: actor.subject,
      targetType: row ? 'publication' : 'idempotency_key',
      targetId: row ? row.id : key?.key,
      companyId,
      details: {
        reconciled: !args.manual,
        manual: args.manual,
        ...(key && { idempotencyKey: key.key }),
        ...(recordCreated && { recordCreatedFromKey: true }),
        engineState: post?.state ?? null,
        releaseUrl: post?.releaseUrl ?? null,
        resolver: actor.userId ?? actor.subject,
        resolvedAt: now.toISOString(),
        reason: args.reason,
        evidence: {
          ...(post && {
            engineOperationId: post.engineOperationId,
            engineChannelId: post.engineChannelId,
            networkPostId: post.networkPostId,
            creationMethod: post.creationMethod,
            content: post.content,
          }),
          ...args.evidenceExtra,
        },
      },
    });
    return { publication: row };
  }

  private async prepare(
    access: Access,
    contentItemId: string,
    input: PublishContentRequest,
  ): Promise<PreparedPublish> {
    return this.tenant.run(ctxOf(access), async (trx) => {
      const item = await trx
        .selectFrom('content_items')
        .select(['id', 'company_id', 'current_version_id'])
        .where('id', '=', contentItemId)
        .executeTakeFirst();
      if (!item) throw new NotFoundException('Content item not found.');
      const company = await trx
        .selectFrom('companies')
        .select('group_id')
        .where('id', '=', item.company_id)
        .executeTakeFirstOrThrow();
      if (
        !can(access, 'content.publish', { groupId: company.group_id, companyId: item.company_id })
      )
        throw new ForbiddenException('You cannot publish this content item.');
      if (!item.current_version_id)
        throw new BadRequestException('This item has no version to publish.');
      const scheduledAt = input.scheduledAt ? new Date(input.scheduledAt) : null;
      if (scheduledAt && scheduledAt.getTime() <= Date.now())
        throw new BadRequestException('The scheduled time must be in the future.');

      const account = await trx
        .selectFrom('social_accounts')
        .select(['id', 'engine_channel_id'])
        .where('id', '=', input.socialAccountId)
        .where('company_id', '=', item.company_id)
        .executeTakeFirst();
      if (!account) throw new NotFoundException('Social account not found.');
      if (!account.engine_channel_id)
        throw new BadRequestException(
          'This account is not connected to the operational engine yet.',
        );

      const version = await trx
        .selectFrom('content_versions')
        .select(['id', 'version_number', 'body'])
        .where('id', '=', item.current_version_id)
        .executeTakeFirstOrThrow();

      // Round 2 (C1-07): the approval is good for 7 days. A version can have several requests (an expired one,
      // then a new one); the usable one is an approved request still inside its validity.
      const requests = await trx
        .selectFrom('approval_requests')
        .select([
          'id',
          'status',
          'valid_until',
          'requested_at',
          'emergency',
          'emergency_by',
          'emergency_confirmed_at',
        ])
        .where('content_version_id', '=', version.id)
        .execute();
      const usable = usableApproval(requests, new Date());
      if (!usable.ok)
        throw new ForbiddenException(
          usable.expired ? usable.reason : 'This content has not been approved for publishing.',
        );
      const approvedRequest = requests.find((r) => r.id === usable.request.id)!;
      // A post scheduled for after the approval runs out would go out on an approval that no longer counts.
      if (
        scheduledAt &&
        approvedRequest.valid_until &&
        scheduledAt.getTime() > approvedRequest.valid_until.getTime()
      )
        throw new BadRequestException(
          `The approval is valid until ${approvedRequest.valid_until.toISOString()}: schedule the post for a time before that, or submit it for approval again.`,
        );
      const approval = await trx
        .selectFrom('approval_decisions')
        .select('decided_by')
        .where('approval_request_id', '=', approvedRequest.id)
        .where('decision', '=', 'approved')
        .orderBy('decided_at', 'desc')
        .executeTakeFirst();
      if (!approval)
        throw new ForbiddenException('This content has not been approved for publishing.');

      // The network's own rules, once more at the moment of sending (an account's network, the pictures or a setting may have changed since).
      const [check] = await checkVersionTargets(trx, version.id, account.id);
      if (check) refuseIfProblems([check]);

      const idempotencyKey = `${contentItemId}:${version.version_number}:${account.engine_channel_id}`;
      // Round 3: a post that was taken down on purpose is never brought back by publishing the same approved version again
      // (the publish would find the finished key and record it as published again). The wording has to be corrected and approved anew.
      const removed = await trx
        .selectFrom('publications')
        .select('id')
        .where('idempotency_key', '=', idempotencyKey)
        .where('status', '=', 'removed')
        .executeTakeFirst();
      if (removed)
        throw new ConflictException(
          'This version of the post was removed from the network. To post it again, correct it: the corrected text goes through approval first.',
        );
      return {
        companyId: item.company_id,
        contentItemId,
        contentVersionId: version.id,
        socialAccountId: account.id,
        approverUserId: approval.decided_by,
        emergency: approvedRequest.emergency
          ? {
              by: approvedRequest.emergency_by,
              confirmed: approvedRequest.emergency_confirmed_at !== null,
            }
          : null,
        request: {
          idempotencyKey,
          dccContentId: contentItemId,
          approvalVersion: version.version_number,
          approverUserId: approval.decided_by,
          companyId: item.company_id,
          channelId: account.engine_channel_id,
          text: check?.text ?? version.body,
          settings: check?.settings,
          media: (await this.media.ofVersion(trx, version.id)).map((m) => ({
            path: this.media.absolutePath(m.storage_key),
            fileName: m.file_name,
            mimeType: m.mime_type,
            kind: m.kind,
          })),
          scheduledAt,
        },
      };
    });
  }

  private async record(
    access: Access,
    prepared: PreparedPublish,
    outcome: {
      status: 'pending' | 'scheduled' | 'published' | 'failed';
      engineOperationId: string | null;
      error: string | null;
      completedAt: Date | null;
    },
  ): Promise<PublicationRecordDto> {
    return this.tenant.run(ctxOf(access), async (trx) => {
      const row = await trx
        .insertInto('publications')
        .values({
          company_id: prepared.companyId,
          content_item_id: prepared.contentItemId,
          content_version_id: prepared.contentVersionId,
          social_account_id: prepared.socialAccountId,
          requested_by: access.userId,
          approved_by: prepared.approverUserId,
          idempotency_key: prepared.request.idempotencyKey,
          engine_operation_id: outcome.engineOperationId,
          status: outcome.status,
          error: outcome.error,
          scheduled_at: prepared.request.scheduledAt,
          completed_at: outcome.completedAt,
        })
        .onConflict((oc) =>
          oc
            .column('idempotency_key')
            // One row per key, for the latest hand-over: its time and its people too, or a post that was cancelled and planned
            // again would keep showing the old time.
            .doUpdateSet({
              requested_by: access.userId,
              approved_by: prepared.approverUserId,
              requested_at: new Date(),
              status: outcome.status,
              engine_operation_id: outcome.engineOperationId,
              error: outcome.error,
              scheduled_at: prepared.request.scheduledAt,
              completed_at: outcome.completedAt,
            })
            // The answer of an earlier hand-over (two requests at the same moment) never overwrites a record that is settled.
            .where((eb) =>
              eb.or([
                eb('publications.status', '=', 'pending'),
                eb('excluded.engine_operation_id', 'is', null),
                eb(
                  'publications.engine_operation_id',
                  'is distinct from',
                  eb.ref('excluded.engine_operation_id'),
                ),
              ]),
            ),
        )
        .returning(PUBLICATION_COLUMNS)
        .executeTakeFirst();
      if (!row)
        return toPublicationDto(
          await trx
            .selectFrom('publications')
            .select(PUBLICATION_COLUMNS)
            .where('idempotency_key', '=', prepared.request.idempotencyKey)
            .executeTakeFirstOrThrow(),
        );

      // The item itself says it is published once its CURRENT version reached a network. An edit
      // afterwards makes a new version and puts the item back to draft (content.service).
      if (outcome.status === 'published') {
        await trx
          .updateTable('content_items')
          .set({ status: 'published', updated_at: new Date() })
          .where('id', '=', prepared.contentItemId)
          .where('current_version_id', '=', prepared.contentVersionId)
          .execute();
      }

      // Every outcome is on record, including "we do not know": that is the case someone will ask about.
      await this.audit.record(trx, {
        action:
          outcome.status === 'published'
            ? AuditActions.publicationPublished
            : outcome.status === 'scheduled'
              ? AuditActions.publicationScheduled
              : outcome.status === 'failed'
                ? AuditActions.publicationFailed
                : AuditActions.publicationOutcomeUnknown,
        actorUserId: access.userId,
        targetType: 'publication',
        targetId: row.id,
        companyId: prepared.companyId,
        details: {
          contentItemId: prepared.contentItemId,
          socialAccountId: prepared.socialAccountId,
          status: outcome.status,
          // Round 2 (C1-14): a post that went out on an emergency approval says so in its audit trail.
          ...(prepared.emergency && {
            emergencyApproval: true,
            emergencyBy: prepared.emergency.by,
            emergencyConfirmed: prepared.emergency.confirmed,
          }),
        },
      });
      return toPublicationDto(row);
    });
  }
}

const parseIdempotencyKey = (
  key: string,
): { contentItemId: string; versionNumber: number; engineChannelId: string } | undefined => {
  const [contentItemId, version, engineChannelId] = key.split(':');
  const versionNumber = Number(version);
  if (!contentItemId || !engineChannelId || !Number.isInteger(versionNumber) || versionNumber < 1)
    return undefined;
  return { contentItemId, versionNumber, engineChannelId };
};

const normalizeText = (value: string | null | undefined): string =>
  (value ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase();

const STUCK_MATCH_WINDOW_MS = 15 * 60 * 1000;
const SETTLE_LOOKAHEAD_DAYS = 90;

/** The moment an engine post for this key should carry: its scheduled time, else when the attempt was made. */
const stuckReferenceTime = (key: Pick<StuckKey, 'scheduledAt' | 'updatedAt'>): Date =>
  key.scheduledAt ?? key.updatedAt;

const isStuckCandidate = (
  post: EnginePost,
  engineChannelId: string,
  text: string,
  attemptAt: Date,
): boolean => {
  const publishedAt = post.publishDate?.getTime();
  return (
    post.engineChannelId === engineChannelId &&
    post.creationMethod === 'api' &&
    normalizeText(post.content) === normalizeText(text) &&
    publishedAt !== undefined &&
    Math.abs(publishedAt - attemptAt.getTime()) <= STUCK_MATCH_WINDOW_MS
  );
};

const candidatesFor = (posts: EnginePost[], key: StuckKey): EnginePost[] =>
  posts.filter((post) =>
    isStuckCandidate(post, key.engineChannelId, key.text, stuckReferenceTime(key)),
  );
