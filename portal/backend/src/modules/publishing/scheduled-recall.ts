import type { EnginePost, OperationalEngine } from '@dcc/engine-client';
import type { Transaction } from 'kysely';
import type { DB } from '../../platform/database/schema';
import type { PublicationRow } from './publication-record';
import { PUBLICATION_COLUMNS } from './publication-record';

/**
 * Taking back a post the engine holds for later: used by Cancel, by a publishing freeze and by the proven-networks check, so all
 * three follow one rule.
 *
 * The engine's delete answers OK whatever became of the post. For a post that already went out it only drops the engine's own record:
 * the post stays public. If DCC believed that answer it would call the post cancelled and free its key, the same approved version
 * could be sent a second time, and DCC could no longer take the first one down. So a post is only called back when its time is still
 * ahead AND the engine says it is still waiting.
 */
export type RecallOutcome =
  /** The engine no longer holds it and it did not go out: the publication may be closed and its key freed. */
  | 'recalled'
  /** Its time has come, or the engine already sent it (or tried to). Nothing was touched; the sweep records what became of it. */
  | 'may_have_gone_out'
  /** The engine did not answer. The delete was still attempted, but nothing may be recorded as cancelled. */
  | 'unconfirmed';

/** This close to its time a post counts as on its way: the engine may be handing it to the network already. */
const ON_ITS_WAY_MS = 3_000;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How far past the planned time the engine is asked: a post somebody moved in the engine must not look as if it were gone. */
const LOOKAHEAD_DAYS = 90;

type Waiting = { engine_operation_id: string | null; scheduled_at: Date | null };

/** Reads the engine once for all `rows`, then answers for each of them, one at a time. */
export async function scheduledRecall(
  engine: OperationalEngine,
  rows: readonly Waiting[],
): Promise<(row: Waiting) => Promise<RecallOutcome>> {
  let posts: Map<string, EnginePost> | null = null;
  const times = rows.map((row) => row.scheduled_at?.getTime() ?? Date.now());
  if (rows.length > 0) {
    try {
      const listed = await engine.listPosts({
        from: new Date(Math.min(...times) - DAY_MS),
        to: new Date(Math.max(...times, Date.now()) + LOOKAHEAD_DAYS * DAY_MS),
      });
      posts = new Map(listed.map((post) => [post.engineOperationId, post]));
    } catch {
      posts = null;
    }
  }
  return async (row) => {
    const ahead =
      row.scheduled_at !== null && row.scheduled_at.getTime() > Date.now() + ON_ITS_WAY_MS;
    const id = row.engine_operation_id;
    if (id === null) return ahead ? 'recalled' : 'may_have_gone_out';
    const post = posts?.get(id);
    if (post && post.state !== 'queued' && post.state !== 'draft') return 'may_have_gone_out';
    if (!ahead) {
      // Past its time and the engine answers that it holds no such post: it will not send it, so a person may close the record.
      return posts !== null && post === undefined ? 'recalled' : 'may_have_gone_out';
    }
    try {
      await engine.deletePost(id);
    } catch {
      return 'unconfirmed';
    }
    return posts === null ? 'unconfirmed' : 'recalled';
  };
}

/**
 * Closes a recalled publication and frees its key in ONE transaction, so there is no moment in which the same version could be handed
 * over again while this record still says "scheduled". Returns null when somebody else settled the publication first (nothing changed).
 */
export async function closeRecalled(
  trx: Transaction<DB>,
  publication: { id: string; engine_operation_id: string | null; idempotency_key: string },
  outcome: { completedAt: Date; error?: string },
): Promise<PublicationRow | null> {
  const row = await trx
    .updateTable('publications')
    .set({
      status: 'cancelled',
      completed_at: outcome.completedAt,
      ...(outcome.error !== undefined && { error: outcome.error }),
    })
    .where('id', '=', publication.id)
    .where('status', '=', 'scheduled')
    .where('engine_operation_id', 'is not distinct from', publication.engine_operation_id)
    .returning(PUBLICATION_COLUMNS)
    .executeTakeFirst();
  if (!row) return null;
  await trx.deleteFrom('idempotency_keys').where('key', '=', publication.idempotency_key).execute();
  return row;
}
