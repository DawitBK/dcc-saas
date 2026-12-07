/**
 * Takes pictures of screens, as a person with one role, so that a person (or an agent) can LOOK at them. Development only (writes a session straight
 * into the development database like screens-pass.mjs).
 *
 *   PLAYWRIGHT_FROM=<folder with node_modules/playwright-core>  OUT=<folder>  [ROLE=group_admin] [ROUTES=engine,dashboard] [THEME=light] [SIZES=desktop,phone]
 *   [BASE=http://localhost:7917] [FULL=true]  node scripts/verify/screenshots.mjs
 *
 * Writes <OUT>/<role>-<route>-<size>-<theme>.png. Sizes: desktop 1280x900, phone 360x740. FULL=true takes the whole page, not only the first screen.
 */
import { execSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const need = (name) => {
  if (!process.env[name]) {
    console.error(`Set ${name} (see the header of this file).`);
    process.exit(2);
  }
  return process.env[name];
};
const { chromium } = createRequire(resolve(need('PLAYWRIGHT_FROM'), 'package.json'))(
  'playwright-core',
);
const out = resolve(need('OUT'));
mkdirSync(out, { recursive: true });
const CONTAINER = process.env.DCC_DEV_DB_CONTAINER || 'dcc-dev-postgres-1';
// SESSION_DB_URL (a PostgreSQL connection URL of a DCC database, for example the mirror's) writes the sessions there with psql; without it the
// development container is used. A session is a row: nobody signs in, nothing is typed, no secret is printed.
// PERSONAS (JSON, role to address) names the sample people of a database that is not the development one, for example the mirror's:
//   PERSONAS='{"group_admin":"group.admin@sample.dcc.example","company_admin":"examplecorp-coffee.admin@sample.dcc.example"}'
const PERSONAS = process.env.PERSONAS ? JSON.parse(process.env.PERSONAS) : {};
const personaEmail = (role) => PERSONAS[role] ?? `qa.${role}@example.test`;
function runSql(sql) {
  if (process.env.SESSION_DB_URL)
    execSync(
      'psql -At -c ' + JSON.stringify(sql) + ' ' + JSON.stringify(process.env.SESSION_DB_URL),
      { stdio: 'ignore' },
    );
  else
    execSync(`docker exec ${CONTAINER} psql -U postgres -d dcc_dev -At -c "${sql}"`, {
      stdio: 'ignore',
    });
}
const BASE = process.env.BASE || 'http://localhost:7917';
const role = process.env.ROLE || 'group_admin';
const theme = process.env.THEME || 'light';
const routes = (process.env.ROUTES || 'dashboard,engine').split(',');
const SIZES = { desktop: { width: 1280, height: 900 }, phone: { width: 360, height: 740 } };
const sizes = (process.env.SIZES || 'desktop').split(',');

const session = () => {
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  runSql(
    `insert into sessions (id_hash, user_id, expires_at, authenticated_at) select '${hash}', id, now() + interval '2 hours', now() from users where email='${personaEmail(role)}'`,
  );
  return token;
};

const browser = await chromium.launch({
  headless: true,
  ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
});
for (const size of sizes) {
  const context = await browser.newContext({ viewport: SIZES[size] });
  await context.addCookies([{ name: 'dcc_sid', value: session(), url: BASE }]);
  await context.addInitScript((t) => {
    try {
      localStorage.setItem('dcc.theme', t);
    } catch {}
  }, theme);
  for (const route of routes) {
    const page = await context.newPage();
    await page.goto(`${BASE}/${route}`, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForTimeout(800);
    const file = resolve(out, `${role}-${route.replaceAll('/', '_')}-${size}-${theme}.png`);
    await page.screenshot({ path: file, fullPage: process.env.FULL === 'true' });
    console.log(file);
    await page.close();
  }
  await context.close();
}
await browser.close();
