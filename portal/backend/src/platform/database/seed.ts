import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

const root = resolve(__dirname, '..', '..', '..', '..', '..');
if (!process.env.DCC_ENV_FILE && existsSync(resolve(root, '.env')))
  process.loadEnvFile(resolve(root, '.env'));

/** The shared guard (plain CommonJS in scripts/db; docs/devops/DESTRUCTIVE-SCRIPTS.md). */
interface Guard {
  environmentOf(env: NodeJS.ProcessEnv): string;
  isProtected(env: NodeJS.ProcessEnv, database: string): boolean;
  databaseOf(url: string): string;
  hostOf(url: string): string;
  rowCounts(client: pg.Client): Promise<Record<string, number>>;
  formatDiff(before: Record<string, number>, after: Record<string, number>): string;
}
// eslint-disable-next-line @typescript-eslint/no-require-imports
const guard = require(resolve(root, 'scripts', 'db', 'guard-lib.cjs')) as Guard;

/**
 * Safe DEVELOPMENT seed. It creates the group and clearly fictional demo companies ("Demo Company A/B/C",
 * the placeholders used in the proposal's mock-up). It contains NO real subsidiary, brand, account or
 * employee data: that comes from the onboarding process, never from a seed.
 * Runs as the owner role (the runtime role cannot insert groups).
 */
if (process.env.NODE_ENV === 'production' || guard.environmentOf(process.env) === 'production') {
  console.error('Refusing to seed in production.');
  process.exit(1);
}
const url = process.env.DCC_MIGRATE_DATABASE_URL;
if (!url) {
  console.error('Missing DCC_MIGRATE_DATABASE_URL. Copy .env.example to .env.');
  process.exit(1);
}
// The mirror (or any database called *prod*) holds data that matters: the demo companies go in only when the database is named.
const databaseName = guard.databaseOf(url);
if (
  guard.isProtected(process.env, databaseName) &&
  process.env.I_UNDERSTAND_THIS_SEEDS_SAMPLE_DATA !== databaseName
) {
  console.error(
    `Refusing to seed the protected database "${databaseName}". Set I_UNDERSTAND_THIS_SEEDS_SAMPLE_DATA=${databaseName} to confirm.`,
  );
  process.exit(1);
}

async function main() {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    const before = await guard.rowCounts(client);
    console.log(`seed: database "${databaseName}" on ${guard.hostOf(url!)}`);
    const slug = process.env.DCC_DEFAULT_GROUP_SLUG ?? 'examplecorp';
    const group = await client.query<{ id: string }>(
      `insert into groups (name, slug) values ('Example Corp', $1)
       on conflict (slug) do update set name = excluded.name returning id`,
      [slug],
    );
    const groupId = group.rows[0]!.id;
    for (const [name, companySlug] of [
      ['Demo Company A', 'demo-company-a'],
      ['Demo Company B', 'demo-company-b'],
      ['Demo Company C', 'demo-company-c'],
    ] as const) {
      const company = await client.query<{ id: string }>(
        `insert into companies (group_id, name, slug) values ($1, $2, $3)
         on conflict (group_id, slug) do update set name = excluded.name returning id`,
        [groupId, name, companySlug],
      );
      const brand = await client.query<{ id: string }>(
        `insert into brands (company_id, name, slug) values ($1, $2, 'demo-brand')
         on conflict (company_id, slug) do update set name = excluded.name returning id`,
        [company.rows[0]!.id, `${name} brand`],
      );
      await client.query(
        `insert into social_accounts (company_id, brand_id, platform, display_name, handle, status)
         values ($1, $2, 'linkedin', $3, $4, 'active') on conflict (company_id, platform, handle) do nothing`,
        [company.rows[0]!.id, brand.rows[0]!.id, `${name} (demo account)`, `@${companySlug}`],
      );
    }
    console.log(`seed: group "${slug}" with 3 demo companies ready. Rows before -> after:
${guard.formatDiff(before, await guard.rowCounts(client))}`);
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
