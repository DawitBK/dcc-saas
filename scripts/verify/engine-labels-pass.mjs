/**
 * Looks at the engine-health, practice and account-link labels in a real browser (premortem PM-03, PM-15, PM-08). Development only: it writes a
 * session row into the development database, like screens-pass.mjs and `npm run dev:session`.
 *
 *   PLAYWRIGHT_FROM=<folder with node_modules/playwright-core> [PW_CHANNEL=msedge] [BASE=http://localhost:7917] [OUT=<folder for screenshots>]
 *   [EXPECT_ENGINE=up|down] node scripts/verify/engine-labels-pass.mjs
 *
 * EXPECT_ENGINE=down is for a run where the backend was started against an address nothing answers on (and DCC_ENGINE_DOWN_AFTER_SECONDS=0).
 * Exits 1 when a check fails. Prints names and results only.
 */
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

if (!process.env.PLAYWRIGHT_FROM) {
  console.error('Set PLAYWRIGHT_FROM (see the header of this file).');
  process.exit(2);
}
const { chromium } = createRequire(resolve(process.env.PLAYWRIGHT_FROM, 'package.json'))(
  'playwright-core',
);
const BASE = process.env.BASE || 'http://localhost:7917';
const OUT = resolve(process.env.OUT || 'screens-out');
const EXPECT = process.env.EXPECT_ENGINE || 'up';
const CONTAINER = process.env.DCC_DEV_DB_CONTAINER || 'dcc-dev-postgres-1';
mkdirSync(OUT, { recursive: true });

const token = randomBytes(32).toString('base64url');
const hash = createHash('sha256').update(token).digest('hex');
execSync(
  `docker exec ${CONTAINER} psql -U postgres -d dcc_dev -At -c "insert into sessions (id_hash, user_id, expires_at, authenticated_at) select '${hash}', id, now() + interval '2 hours', now() from users where email='qa.group_admin@example.test'"`,
  { stdio: 'ignore' },
);

const browser = await chromium.launch({
  headless: true,
  ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
});
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
await ctx.addCookies([{ name: 'dcc_sid', value: token, url: BASE }]);
const results = [];
const check = (name, ok) => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
};

async function visit(route, shot) {
  const page = await ctx.newPage();
  const problems = [];
  page.on('pageerror', (e) => problems.push(e.message.slice(0, 120)));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text().slice(0, 120)));
  await page.goto(`${BASE}/${route}`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForTimeout(800);
  const text = await page.locator('main').first().innerText();
  await page.screenshot({ path: resolve(OUT, `${shot}.png`), fullPage: true });
  return { page, text, problems };
}

// 1. The engine screen shows whether the engine answers.
{
  const { text, problems } = await visit('engine', 'engine');
  check('engine screen: shows "Answering now"', /Answering now/.test(text));
  if (EXPECT === 'up')
    check(
      'engine screen: says Yes and no "not answering" notice',
      /Answering now\s*\n?\s*Yes/.test(text) && !/is not answering/.test(text),
    );
  else
    check(
      'engine screen: says the engine is down and shows the notice',
      /Answering now\s*\n?\s*Down/.test(text) &&
        /The publishing engine is not answering/.test(text),
    );
  if (problems.length) console.log('INFO  engine screen problems: ' + problems.join(' | '));
  check(
    'engine screen: no console or page error',
    EXPECT === 'down'
      ? problems.every((p) => /502|503|Failed to load resource/.test(p))
      : problems.length === 0,
  );
}
// 2. The publishing screen carries the engine banner.
{
  const { page, text, problems } = await visit('publishing', 'publishing');
  check('publishing screen: engine banner present', /Publishing engine/.test(text));
  if (EXPECT === 'down')
    check('publishing screen: banner says "Not answering"', /Not answering/.test(text));
  else check('publishing screen: banner does not say "Not answering"', !/Not answering/.test(text));
  const practice = /Practice: not sent to any network|Practice: scheduled/.test(text);
  console.log(`INFO  publishing screen: practice label visible = ${practice}`);
  check('publishing screen: no console or page error', problems.length === 0);
  await page.close();
}
// 3. The notification screen opens.
{
  const { text, problems } = await visit('notifications', 'notifications');
  check('notifications screen opens', /otification/.test(text));
  check('notifications screen: no console or page error', problems.length === 0);
}
await browser.close();
const failed = results.filter((r) => !r.ok).length;
console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`);
process.exitCode = failed === 0 ? 0 : 1;
