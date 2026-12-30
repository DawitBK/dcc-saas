import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './replies-harness';

/**
 * The address DCC writes in the audit trail and counts calls against. Apache is the only proxy that writes `X-Forwarded-For`: it adds
 * the caller's address at the end of whatever the caller sent. It passes /dcc/api straight to the API, and the web process (the other
 * route) hands the header on unchanged. So exactly one entry can be trusted: with 2, the caller chooses their own address.
 */
describe('the caller’s address behind the reverse proxy', () => {
  const production = parseEnv(
    readFileSync(resolve(__dirname, '..', '..', '..', '.env.production.example'), 'utf8'),
  );
  const before = process.env.DCC_TRUST_PROXY_HOPS;
  let h: Harness;

  beforeAll(async () => {
    process.env.DCC_TRUST_PROXY_HOPS = production.DCC_TRUST_PROXY_HOPS;
    h = await startHarness();
  });
  afterAll(async () => {
    await h.stop();
    if (before === undefined) delete process.env.DCC_TRUST_PROXY_HOPS;
    else process.env.DCC_TRUST_PROXY_HOPS = before;
  });

  it.each([
    ['nothing forged', '203.0.113.9'],
    ['a forged address in front', '198.51.100.1, 203.0.113.9'],
  ])('%s: the address Apache saw is recorded', async (_name, header) => {
    const res = await fetch(`${await h.app.getUrl()}/api/auth/callback?error=access_denied`, {
      redirect: 'manual',
      headers: { 'x-forwarded-for': header },
    });
    expect(res.status).toBe(302);
    const [last] = await h.query(
      `select ip from audit_events where action = 'auth.login_failed' order by occurred_at desc limit 1`,
    );
    expect(last.ip).toBe('203.0.113.9');
  });
});
