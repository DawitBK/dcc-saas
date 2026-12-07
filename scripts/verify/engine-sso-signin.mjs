// Real-browser proof of W-07: engine administrators sign in to Postiz through the Group SSO, and nobody else can.
// Daniel's tool, run by hand on a DEVELOPMENT setup only (never the mirror, never production).
//
// What it needs (see docs/engine/POSTIZ-SSO-AND-HOST-SIZING.md, "How to run it"):
//   - the engine running from an image built from the engine branch that has the change (`dcc-postiz:sso-*`), with
//     DISABLE_REGISTRATION=true and the POSTIZ_OAUTH_* settings pointing at the dev SSO (postiz.env);
//   - the dev SSO running, with the client `dcc-engine` registered (redirect address http://localhost:4007/settings);
//   - one SSO person who ALREADY has a Postiz account with the same e-mail (PROVISIONED), and one who has none (STRANGER);
//   - a browser driver that is not a dependency of this repository: the `playwright-core` of another checkout on this PC.
//
//   SSO_TEST_PASSWORD=<the dev practice password> PLAYWRIGHT_FROM=<folder with node_modules/playwright-core> \
//     node scripts/verify/engine-sso-signin.mjs
//
// Settings (optional): ENGINE_URL (default http://localhost:4007), PROVISIONED (default qa.bulk1@qa.local),
// STRANGER (default qa.bulk2@qa.local), BROWSER_CHANNEL (msedge | chrome), POSTIZ_DB_CONTAINER (default
// dcc-engine-postiz-postgres-1, used only to read the engine's user list).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';

const ENGINE = (process.env.ENGINE_URL ?? 'http://localhost:4007').replace(/\/$/, '');
const PASSWORD = process.env.SSO_TEST_PASSWORD;
const PROVISIONED = process.env.PROVISIONED ?? 'qa.bulk1@qa.local';
const STRANGER = process.env.STRANGER ?? 'qa.bulk2@qa.local';
const DB = process.env.POSTIZ_DB_CONTAINER ?? 'dcc-engine-postiz-postgres-1';
if (!PASSWORD || !process.env.PLAYWRIGHT_FROM) {
  console.error('Set SSO_TEST_PASSWORD and PLAYWRIGHT_FROM (see the top of this file).');
  process.exit(2);
}
const { chromium } = createRequire(
  `${process.env.PLAYWRIGHT_FROM.replace(/[\\/]$/, '')}/package.json`,
)('playwright-core');

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};
const engineUsers = () =>
  execFileSync(
    'docker',
    [
      'exec',
      DB,
      'psql',
      '-U',
      'postiz',
      '-d',
      'postiz',
      '-At',
      '-c',
      'select lower(email) from "User" order by 1',
    ],
    { encoding: 'utf8', windowsHide: true },
  )
    .split(/\r?\n/)
    .filter(Boolean);

const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL });

/** Press the SSO button on the engine's sign-in page, answer the SSO, and report where the browser ends up. */
async function signInThroughSso(email) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await page.goto(`${ENGINE}/auth/login`, { waitUntil: 'domcontentloaded' });
  await page
    .getByText(/Sign in with/i)
    .first()
    .click();
  await page.locator('form[data-hydrated="true"]').first().waitFor({ timeout: 30_000 });
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(PASSWORD);
  await page.locator('button[type="submit"]').click();
  // Back on the engine, either signed in (the app's own call to /user/self answers with the person) or refused (our message).
  let selfEmail;
  page.on('response', async (r) => {
    if (/\/user\/self$/.test(r.url()) && r.ok())
      selfEmail = (await r.json().catch(() => ({}))).email?.toLowerCase();
  });
  await page.waitForURL((url) => url.href.startsWith(ENGINE), { timeout: 60_000 });
  await Promise.race([
    page
      .getByText(/no access to the engine/i)
      .first()
      .waitFor({ timeout: 25_000 }),
    page.waitForURL((url) => url.pathname.startsWith('/launches'), { timeout: 25_000 }),
  ]).catch(() => null);
  await page.waitForTimeout(1500);
  const body = (
    await page
      .locator('body')
      .innerText()
      .catch(() => '')
  )
    .replace(/\s+/g, ' ')
    .trim();
  const refused = /no access to the engine/i.test(body);
  const signedIn = !refused && new URL(page.url()).pathname.startsWith('/launches');
  await page.screenshot({
    path: `${process.env.TEMP ?? '.'}/engine-sso-${email.split('@')[0]}.png`,
  });
  await context.close();
  return { signedIn, alert: refused ? body.slice(0, 200) : '', selfEmail };
}

try {
  const before = engineUsers();
  check(
    'the engine has an account for the provisioned person',
    before.includes(PROVISIONED.toLowerCase()),
  );
  check('the engine has NO account for the stranger yet', !before.includes(STRANGER.toLowerCase()));

  const ok = await signInThroughSso(PROVISIONED);
  check('provisioned person: signed in through the SSO', ok.signedIn, ok.alert);
  check(
    'provisioned person: the engine knows them as themselves',
    ok.selfEmail === PROVISIONED.toLowerCase(),
    ok.selfEmail,
  );

  const no = await signInThroughSso(STRANGER);
  check('stranger: NOT signed in', !no.signedIn);
  check(
    'stranger: told in plain words they have no access',
    /no access to the engine/i.test(no.alert),
    no.alert,
  );

  const after = engineUsers();
  check('stranger: no account was created', !after.includes(STRANGER.toLowerCase()));
  check(
    'nobody else got an account either',
    after.length === before.length,
    `${before.length} before, ${after.length} after`,
  );

  const register = await fetch(`${ENGINE}/api/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      provider: 'LOCAL',
      email: 'should.not.exist@qa.local',
      password: randomBytes(18).toString('base64url'),
      company: 'No',
    }),
  });
  check(
    'plain registration is still closed',
    !register.ok && !engineUsers().includes('should.not.exist@qa.local'),
    `HTTP ${register.status}`,
  );
} finally {
  await browser.close();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length} of ${results.length} passed`);
process.exit(failed.length ? 1 : 0);
