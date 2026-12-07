import { sql, type RawBuilder } from 'kysely';

/**
 * The platform owner is invisible to everyone else (owner requirement, restated 2026-12-03): in no list of people, no audit trail, no
 * contact list. This is the one rule for the audit trail: an event is hidden from every viewer but the owner when the owner did it, when it is
 * about the owner (`target_id`), or when the owner is named inside it (`details.userId`). Its stored copy is untouched: the owner sees all of it and
 * the hash chain is intact; it is only that nobody else is shown a row that would say such an account acts here.
 *
 * `ownerIds` comes from `AccessService.platformOwnerIds`; an empty list (the viewer IS the owner, or no owner is configured) hides nothing.
 */
export function notAboutOwner(ownerIds: readonly string[]): RawBuilder<boolean> {
  if (ownerIds.length === 0) return sql<boolean>`true`;
  const ids = sql.val([...ownerIds]);
  return sql<boolean>`(
    (actor_user_id is null or actor_user_id <> all(${ids}::uuid[]))
    and (target_id is null or target_id <> all(${ids}::text[]))
    and coalesce(details->>'userId', '') <> all(${ids}::text[])
  )`;
}
