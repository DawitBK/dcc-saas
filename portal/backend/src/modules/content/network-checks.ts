import { BadRequestException } from '@nestjs/common';
import {
  NETWORKS,
  checkPostForNetwork,
  normalizeNetworkSettings,
  type NetworkProblem,
  type NetworkSettingValue,
  type SocialPlatform,
} from '@dcc/contracts';
import type { Transaction } from 'kysely';
import type { DB } from '../../platform/database/schema';

/** One account a version is for, checked against its own network: the text it will get, the settings it will be sent, what is wrong. */
interface TargetCheck {
  socialAccountId: string;
  accountName: string;
  platform: SocialPlatform;
  /** The text this account gets: its own text if it has one, else the version's. */
  text: string;
  /** The network's settings with the defaults filled in. */
  settings: Record<string, NetworkSettingValue>;
  problems: NetworkProblem[];
}

/**
 * Checks every target of a version (or just one of them) against the rules of its network. The same rules the composer shows while the person
 * writes (`@dcc/contracts` networks.ts), applied here so that a post is never approved and then refused by the network. Reads only; the caller
 * decides what to do with the answer (`refuseIfProblems` at submit and at publish).
 */
export async function checkVersionTargets(
  trx: Transaction<DB>,
  versionId: string,
  onlyAccountId?: string,
): Promise<TargetCheck[]> {
  const version = await trx
    .selectFrom('content_versions')
    .select('body')
    .where('id', '=', versionId)
    .executeTakeFirstOrThrow();
  let query = trx
    .selectFrom('content_version_targets as t')
    .innerJoin('social_accounts as a', 'a.id', 't.social_account_id')
    .select([
      't.social_account_id',
      't.settings',
      't.body_override',
      'a.platform',
      'a.display_name',
    ])
    .where('t.content_version_id', '=', versionId);
  if (onlyAccountId) query = query.where('t.social_account_id', '=', onlyAccountId);
  const targets = await query.orderBy('a.display_name').execute();
  const media = (
    await trx
      .selectFrom('content_version_media as vm')
      .innerJoin('content_media as m', 'm.id', 'vm.media_id')
      .select(['m.kind', 'm.mime_type'])
      .where('vm.content_version_id', '=', versionId)
      .execute()
  ).map((m) => ({ kind: m.kind, mimeType: m.mime_type }));

  return targets.map((t) => {
    const platform = t.platform as SocialPlatform;
    const text = t.body_override ?? version.body;
    const settings = normalizeNetworkSettings(platform, t.settings);
    return {
      socialAccountId: t.social_account_id,
      accountName: t.display_name,
      platform,
      text,
      settings: settings.settings,
      problems: [...checkPostForNetwork(platform, text, media), ...settings.problems],
    };
  });
}

/** Throws one plain sentence per account that has a problem, naming the account and its network. Nothing is thrown when there is none. */
export function refuseIfProblems(checks: TargetCheck[]): void {
  const bad = checks.filter((c) => c.problems.length > 0);
  if (bad.length === 0) return;
  const lines = bad.map(
    (c) =>
      `${c.accountName} (${NETWORKS[c.platform].label}): ${c.problems.map((p) => p.message).join(' ')}`,
  );
  throw new BadRequestException(
    `This post cannot go out as it is. ${lines.join(' ')} Fix it in the composer, which saves a new version.`,
  );
}
