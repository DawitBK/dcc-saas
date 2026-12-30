import { PRACTICE_OPERATION_PREFIX } from '@dcc/contracts';
import { sql, type RawBuilder } from 'kysely';

/** SQL twin of `isPracticeOperation`: true for a publication only the practice engine took (`column` holds the engine's id). */
export const isPracticeSql = (column: string): RawBuilder<boolean> =>
  sql<boolean>`coalesce(starts_with(${sql.ref(column)}, ${PRACTICE_OPERATION_PREFIX}), false)`;
