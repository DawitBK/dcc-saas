/**
 * Looks at the engine, publishing, notifications and account screens at phone and desktop width, in the light and the dark theme, in a real
 * browser (premortem PM-03, PM-08, PM-14: the new engine banner, the lost-channel notice and the account-link warning). Development only: it writes
 * a session row into the development database, like engine-labels-pass.mjs.
 *
 *   PLAYWRIGHT_FROM=<folder with node_modules/playwright-core> [PW_CHANNEL=msedge] [BASE=http://localhost:7917] [OUT=<folder>]
 *   [ACCOUNT_ID=<a development account id>] [EXPECT_CHIP=1] [EXPECT_NOTICE=1] node scripts/verify/responsive-dark-pass.mjs
 *
 * Per screen, viewport and theme it checks: no sideways scrolling, no console or page error, every piece of text at least 4.5:1 against its
 * background (WCAG 2.2 AA 1.4.3), and on the phone every button and link at least 24 by 24 pixels (2.5.8). EXPECT_CHIP and EXPECT_NOTICE also
 * demand the account-link warning and the lost-channel notice to be on screen. Exits 1 when a check fails. Prints names and results only.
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
const CONTAINER = process.env.DCC_DEV_DB_CONTAINER || 'dcc-dev-postgres-1';
mkdirSync(OUT, { recursive: true });

const token = randomBytes(32).toString('base64url');
const hash = createHash('sha256').update(token).digest('hex');
execSync(
  `docker exec ${CONTAINER} psql -U postgres -d dcc_dev -At -c "insert into sessions (id_hash, user_id, expires_at, authenticated_at) select '${hash}', id, now() + interval '2 hours', now() from users where email='qa.group_admin@example.test'"`,
  { stdio: 'ignore' },
);

const SCREENS = [
  ['engine', 'engine'],
  ['publishing', 'publishing'],
  ['notifications', 'notifications'],
  ...(process.env.ACCOUNT_ID ? [[`social-accounts/${process.env.ACCOUNT_ID}`, 'account']] : []),
];
const VIEWPORTS = [
  { name: 'phone', width: 375, height: 812 },
  { name: 'desktop', width: 1280, height: 900 },
];

const browser = await chromium.launch({
  headless: true,
  ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
});
let failed = 0;
const check = (name, ok, detail = '') => {
  if (!ok) failed += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? '  -> ' + detail : ''}`);
};

// Runs in the page: text that is too faint, and controls that are too small.
const measure = (phone) => {
  const parse = (c) => {
    const m = c.match(/rgba?\(([^)]+)\)/);
    if (!m) return null;
    const [r, g, b, a = 1] = m[1]
      .split(/[ ,/]+/)
      .filter(Boolean)
      .map(Number);
    return { r, g, b, a };
  };
  const lum = ({ r, g, b }) => {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
  };
  const backdrop = (el) => {
    let layers = [];
    for (let n = el; n; n = n.parentElement) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage !== 'none') return null; // a picture or gradient: cannot judge
      const c = parse(cs.backgroundColor);
      if (c && c.a > 0) {
        layers.push(c);
        if (c.a >= 1) break;
      }
    }
    let base = { r: 255, g: 255, b: 255 };
    if (!layers.length || layers[layers.length - 1].a < 1)
      base =
        getComputedStyle(document.documentElement).colorScheme === 'dark'
          ? { r: 18, g: 18, b: 18 }
          : base;
    for (const l of layers.reverse())
      base = {
        r: l.r * l.a + base.r * (1 - l.a),
        g: l.g * l.a + base.g * (1 - l.a),
        b: l.b * l.a + base.b * (1 - l.a),
      };
    return base;
  };
  const TARGET = 'button, a[href], [role=button], input:not([type=hidden]), select';
  const faint = [];
  const small = [];
  const seen = new Set();
  for (const el of document.querySelectorAll('main *')) {
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || Number(cs.opacity) === 0) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const hasText = [...el.childNodes].some(
      (n) => n.nodeType === 3 && n.textContent.trim().length > 0,
    );
    if (hasText) {
      const fg = parse(cs.color);
      const bg = backdrop(el);
      if (fg && bg) {
        const l1 = lum(fg);
        const l2 = lum(bg);
        const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        const large =
          parseFloat(cs.fontSize) >= 24 ||
          (parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700);
        const key = el.className + '|' + el.textContent.trim().slice(0, 20);
        if (ratio < (large ? 3 : 4.5) && !seen.has(key)) {
          seen.add(key);
          faint.push(
            `${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]} "${el.textContent.trim().slice(0, 30)}" ${ratio.toFixed(2)}`,
          );
        }
      }
    }
    // A browser checkbox or radio the page has not resized is a user-agent control: WCAG 2.5.8 exempts it, and here a label wraps it.
    const nativeBox =
      el.matches('input[type=checkbox], input[type=radio]') && cs.appearance === 'auto';
    if (phone && !nativeBox && el.matches(TARGET)) {
      if (rect.width < 24 || rect.height < 24) {
        // 2.5.8 spacing exception: a 24 px circle centred on the target touches no other target.
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const crowded = [...document.querySelectorAll(TARGET)].some((o) => {
          if (o === el || o.contains(el) || el.contains(o)) return false;
          const r = o.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) return false;
          if (
            o.checkVisibility &&
            !o.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
          )
            return false; // not on screen
          const dx = Math.max(r.left - cx, 0, cx - r.right);
          const dy = Math.max(r.top - cy, 0, cy - r.bottom);
          return Math.hypot(dx, dy) < 12;
        });
        // 2.5.8 inline exception: a link inside a sentence.
        const inline =
          el.matches('a') &&
          [...el.parentElement.childNodes].some(
            (n) => n.nodeType === 3 && n.textContent.trim().length > 3,
          );
        if (crowded && !inline)
          small.push(
            `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 24)}" ${Math.round(rect.width)}x${Math.round(rect.height)}`,
          );
      }
    }
  }
  return { faint, small };
};

for (const vp of VIEWPORTS) {
  for (const theme of ['light', 'dark']) {
    const ctx = await browser.newContext({
      viewport: { width: vp.width, height: vp.height },
      colorScheme: theme,
    });
    await ctx.addCookies([{ name: 'dcc_sid', value: token, url: BASE }]);
    await ctx.addInitScript((t) => window.localStorage.setItem('dcc.theme', t), theme);
    for (const [route, shot] of SCREENS) {
      const label = `${shot} / ${vp.name} / ${theme}`;
      const page = await ctx.newPage();
      const problems = [];
      page.on('pageerror', (e) => problems.push(e.message.slice(0, 120)));
      page.on('console', (m) => m.type() === 'error' && problems.push(m.text().slice(0, 120)));
      await page.goto(`${BASE}/${route}`, { waitUntil: 'networkidle', timeout: 60000 });
      await page.waitForTimeout(700);
      const applied = await page.evaluate(() => document.documentElement.dataset.theme);
      check(`${label}: theme applied (${theme})`, applied === theme, `data-theme=${applied}`);
      const text = await page.locator('main').first().innerText();
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      check(`${label}: no sideways scrolling`, wide <= 1, `${wide}px too wide`);
      check(`${label}: no console or page error`, problems.length === 0, problems.join(' | '));
      const { faint, small } = await page.evaluate(measure, vp.name === 'phone');
      check(
        `${label}: text contrast at least 4.5:1`,
        faint.length === 0,
        faint.slice(0, 4).join(' ; '),
      );
      if (vp.name === 'phone')
        check(
          `${label}: controls at least 24x24`,
          small.length === 0,
          small.slice(0, 4).join(' ; '),
        );
      if (shot === 'account' && process.env.EXPECT_CHIP)
        check(`${label}: personal-profile warning shown`, /personal profile/.test(text));
      if (shot === 'notifications' && process.env.EXPECT_NOTICE)
        check(
          `${label}: lost-channel notice shown`,
          /(switched off|no longer) in the publishing engine/.test(text),
        );
      await page.screenshot({
        path: resolve(OUT, `${shot}-${vp.name}-${theme}.png`),
        fullPage: true,
      });
      await page.close();
    }
    await ctx.close();
  }
}
await browser.close();
console.log(failed === 0 ? '\nALL PASS' : `\n${failed} FAILED`);
process.exitCode = failed === 0 ? 0 : 1;
