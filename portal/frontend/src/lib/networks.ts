import {
  NETWORKS,
  checkPostForNetwork,
  type MediaLike,
  type NetworkSettingValue,
  type SocialPlatform,
} from '@dcc/contracts';

/**
 * What each network accepts, for the preview. The one source is the registry of networks in `@dcc/contracts` (the same one the server checks
 * against); this file only reshapes it for the previews, so the preview and the server can never disagree.
 */
type NetworkRule = {
  /** The longest text the network takes. */
  limit: number;
  /** Roughly where the network cuts the text and shows "see more". null = it shows all of it. */
  cutoff: number | null;
  needsMedia: boolean;
  needsVideo: boolean;
};

export const NETWORK_RULES = Object.fromEntries(
  (Object.keys(NETWORKS) as SocialPlatform[]).map((platform) => {
    const spec = NETWORKS[platform];
    const rule: NetworkRule = {
      limit: spec.textLimit,
      cutoff: spec.textCutoff,
      needsMedia: spec.media.rule !== 'none',
      needsVideo: spec.media.rule === 'video',
    };
    return [platform, rule];
  }),
) as Record<SocialPlatform, NetworkRule>;

/** The own texts of a version's targets, by account (null = the version's text). */
export function ownTexts(
  targets: readonly { socialAccountId: string; bodyOverride: string | null }[],
): Record<string, string | null> {
  return Object.fromEntries(targets.map((t) => [t.socialAccountId, t.bodyOverride]));
}

/** The network settings of a version's targets, by account. */
export function settingsOf(
  targets: readonly { socialAccountId: string; settings: Record<string, NetworkSettingValue> }[],
): Record<string, Record<string, NetworkSettingValue>> {
  return Object.fromEntries(targets.map((t) => [t.socialAccountId, t.settings]));
}

/** The problems this post would have on this network, in plain words. Empty = none found. */
export function networkWarnings(
  platform: SocialPlatform,
  body: string,
  media: readonly MediaLike[],
): string[] {
  return checkPostForNetwork(platform, body, media).map((problem) => problem.message);
}
