#!/usr/bin/env node
/**
 * Step 7 of a release: is what is running the thing that should be running? Looks at the answers, not only at status codes.
 *
 *   node scripts/deploy/verify-release.mjs --env <file> [--public] [--go-live] [--wait 120]
 *
 * Waits (default 120 s) for the API to say ready, then checks: the database is up; the web app serves the sign-in page with the product's title;
 * the API is reachable through the web process (the path the browser takes); and, with `--public`, the same through DCC_WEB_ORIGIN (Apache).
 * With `--public --go-live` it also checks what a stranger can see (premortem PM-02): the API documentation is NOT public, and the public address
 * sends a Strict-Transport-Security header. Prints PASS/FAIL per check and exits 1 if any fails. It signs nobody in: the sign-in itself is the one check a person does (the runbook).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

const root = resolve(import.meta.dirname, '..', '..');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** Polls until `check` returns true or the time is up. */
export async function waitFor(check, seconds, every = 2000, now = Date.now, pause = sleep) {
  const until = now() + seconds * 1000;
  for (;;) {
    try {
      if (await check()) return true;
    } catch {
      // not up yet
    }
    if (now() >= until) return false;
    await pause(every);
  }
}

export async function verify(
  env,
  { wait = 120, publicToo = false, goLive = false, fetchImpl = fetch, pause = sleep } = {},
) {
  const results = [];
  const add = (ok, title) => results.push({ ok, title });
  const base = env.DCC_WEB_BASE_PATH ?? '';
  const api = `http://127.0.0.1:${env.DCC_API_PORT ?? 7716}`;
  const web = `http://127.0.0.1:${env.DCC_WEB_PORT ?? 7717}`;
  const get = (url) => fetchImpl(url, { signal: AbortSignal.timeout(8000) });

  const ready = await waitFor(
    async () => {
      const response = await get(`${api}/api/health/ready`);
      const body = await response.json();
      return response.ok && body.status === 'ok' && body.checks?.database === 'up';
    },
    wait,
    2000,
    Date.now,
    pause,
  );
  add(ready, 'The API says ready and the database is up');

  const page = await get(`${web}${base}`)
    .then(async (r) => ({ status: r.status, text: await r.text() }))
    .catch(() => null);
  add(
    page?.status === 200 && /Digital Communications Control Center/.test(page.text),
    'The web app serves the sign-in page (checked by its title)',
  );

  const throughWeb = await get(`${web}${base}/api/health/ready`)
    .then((r) => r.ok)
    .catch(() => false);
  add(throughWeb, 'The API is reachable through the web process, the way the browser reaches it');

  if (publicToo && env.DCC_WEB_ORIGIN) {
    const origin = env.DCC_WEB_ORIGIN.replace(/\/+$/, '');
    const open = await get(`${origin}${base}/api/health/ready`)
      .then((r) => r.ok)
      .catch(() => false);
    add(open, 'The API is reachable at the public address (Apache, HTTPS)');
    if (goLive) {
      // A production DCC does not publish its API documentation. 200 means anyone on the internet can read every route.
      const docs = await fetchImpl(`${origin}${base}/api/docs`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      add(
        docs !== null && docs.status !== 200,
        'Go-live (PM-02): the API documentation is not public (/api/docs does not answer 200)',
      );
      const page = await fetchImpl(`${origin}${base}`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
      }).catch(() => null);
      add(
        page !== null && Boolean(page.headers.get('strict-transport-security')),
        'Go-live (PM-02): the public address sends Strict-Transport-Security',
      );
    }
  }
  return results;
}

async function main() {
  const args = process.argv.slice(2);
  const file = args[args.indexOf('--env') + 1];
  if (!file || file.startsWith('--')) {
    console.error('Usage: verify-release.mjs --env <file> [--public] [--go-live] [--wait 120]');
    process.exitCode = 2;
    return;
  }
  const env = parseEnv(readFileSync(resolve(root, file), 'utf8'));
  const waitArg = args.indexOf('--wait');
  const results = await verify(env, {
    wait: waitArg >= 0 ? Number(args[waitArg + 1]) : 120,
    publicToo: args.includes('--public'),
    goLive: args.includes('--go-live'),
  });
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.title}`);
  process.exitCode = results.every((r) => r.ok) ? 0 : 1;
}

if (process.argv[1]?.endsWith('verify-release.mjs')) await main();
