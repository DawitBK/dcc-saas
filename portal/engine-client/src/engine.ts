import type {
  AnalyticsResult,
  EngineCapabilities,
  EngineChannel,
  EnginePost,
  InboxMessage,
  PublishRequest,
  PublishResult,
  ChannelCapabilityReport,
  ProviderAppReport,
} from './types';

declare const approvedBrand: unique symbol;

/**
 * A publish request that has passed DCC's governance gate. The brand is a type-level guard: code
 * outside this package cannot construct one, so a raw engine can only be handed requests that
 * GovernedEngine approved. (It is a compile-time guard, not a runtime one: the runtime guard is
 * that the engine API key lives only on the DCC server and Postiz is not reachable by users.)
 */
export type ApprovedPublishRequest = PublishRequest & { readonly [approvedBrand]: true };

/** @internal Only GovernedEngine calls this. */
export function markApproved(request: PublishRequest): ApprovedPublishRequest {
  return request as ApprovedPublishRequest;
}

/**
 * The provider-neutral engine. Derived from what Postiz really offers (docs/engine/POSTIZ-INTEGRATION.md),
 * not from a wish list. Add a method only after the engine in use proves it can do it.
 */
export interface OperationalEngine {
  capabilities(): EngineCapabilities;
  listChannels(): Promise<EngineChannel[]>;
  publish(request: ApprovedPublishRequest): Promise<PublishResult>;
  listPosts(range: { from: Date; to: Date }): Promise<EnginePost[]>;
  deletePost(engineOperationId: string): Promise<void>;
}

/**
 * Unified inbox (FR-13). Separate from OperationalEngine because the stock Postiz API has no inbox: it
 * comes from our engine (decision D-12, task W-08). An engine that lacks it simply does not
 * implement this interface; check `capabilities().inbox` and `supportsInbox()` before use.
 * A reply is public communication: the caller (Harper's inbox module) must authorise it and audit it
 * before calling `replyToMessage`. The inbox permissions do not exist yet in the permission table
 * (`@dcc/contracts`): they and the roles that get them need Daniel's review, so they are not invented here.
 */
export interface InboxEngine {
  listInbox(range: { from: Date; to: Date }, engineChannelId?: string): Promise<InboxMessage[]>;
  replyToMessage(engineMessageId: string, text: string): Promise<void>;
}

/**
 * Analytics, read only. Separate from OperationalEngine like the inbox: an engine that cannot provide
 * them simply does not implement this; check `capabilities().analytics` and `supportsAnalytics()`.
 * Metrics keep the network's own names and are never summed across networks (see `AnalyticsSeries`).
 * Nothing here is stored by the engine client: whether DCC keeps readings is the backend's decision (H-12).
 */
export interface AnalyticsEngine {
  channelAnalytics(engineChannelId: string, days: number): Promise<AnalyticsResult>;
  postAnalytics(engineOperationId: string, days: number): Promise<AnalyticsResult>;
}

/**
 * Taking a PUBLISHED post down from its network (Round 3, RQ-026). Separate from `deletePost`, which cancels a scheduled post: that one only
 * removes the engine's own record. An engine that cannot do it does not implement this. A network that offers no way answers with
 * `EngineRejectedError` status 422 and its reason in `detail`, and nothing is faked.
 */
export interface RemovalEngine {
  removePublishedPost(engineOperationId: string): Promise<void>;
}

/** What each connected channel's network allows, as the engine reports it. Optional like analytics. */
export interface CapabilityReportingEngine {
  channelCapabilities(): Promise<ChannelCapabilityReport[]>;
}

/** Which networks have their developer app set up in the engine. Optional like analytics: stock Postiz does not report it. */
export interface ProviderReportingEngine {
  providerApps(): Promise<ProviderAppReport[]>;
}

export function supportsProviderReports<T extends object>(
  engine: T,
): engine is T & ProviderReportingEngine {
  return typeof (engine as Partial<ProviderReportingEngine>).providerApps === 'function';
}

export function supportsRemoval<T extends object>(engine: T): engine is T & RemovalEngine {
  return typeof (engine as Partial<RemovalEngine>).removePublishedPost === 'function';
}

export function supportsChannelCapabilities<T extends object>(
  engine: T,
): engine is T & CapabilityReportingEngine {
  return typeof (engine as Partial<CapabilityReportingEngine>).channelCapabilities === 'function';
}

export function supportsAnalytics<T extends object>(engine: T): engine is T & AnalyticsEngine {
  return (
    typeof (engine as Partial<AnalyticsEngine>).channelAnalytics === 'function' &&
    typeof (engine as Partial<AnalyticsEngine>).postAnalytics === 'function'
  );
}

export function supportsInbox<T extends object>(engine: T): engine is T & InboxEngine {
  return (
    typeof (engine as Partial<InboxEngine>).listInbox === 'function' &&
    typeof (engine as Partial<InboxEngine>).replyToMessage === 'function'
  );
}
