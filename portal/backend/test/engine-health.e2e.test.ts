import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { OperationalEngine } from '@dcc/engine-client';
import { EngineHealthService } from '../src/modules/publishing/engine-health.service';
import { OPERATIONAL_ENGINE } from '../src/modules/publishing/operational-engine.provider';
import { SweepService } from '../src/modules/working-hours/sweep.service';
import { PlanHarness } from './plan-harness';

const MINUTE = 60_000;

/**
 * Premortem PM-03 / PM-13: the engine runs on another machine, so it will stop answering. The people who manage accounts must be told once when
 * it has been silent for the configured time, once when it is back, and the status the screens read must say so. The engine's own error text
 * (which can carry an address) must not reach the status, the bell or the log of the notification.
 */
describe('engine health (premortem PM-03, PM-13)', () => {
  const h = new PlanHarness();
  const { send, json } = h;
  let sweep: SweepService;
  let engine: OperationalEngine;
  let health: EngineHealthService;
  let companyA: string;
  let companyB: string;
  const SECRET_ADDRESS = 'http://100.64.0.9:3000/secret-engine-path';
  const t0 = Date.now() + 10 * MINUTE;
  const at = (minutes: number) => new Date(t0 + minutes * MINUTE);
  const bell = (companyId: string, event: string) =>
    h.query(
      `select recipient_user_id, summary, target_type from notifications where company_id = $1 and event_type = $2`,
      [companyId, event],
    );

  beforeAll(async () => {
    process.env.DCC_ENGINE_DOWN_AFTER_SECONDS = '300';
    // A mail server is configured (nothing is sent in this test): the notice must also be queued as an e-mail.
    process.env.DCC_SMTP_HOST = '127.0.0.1';
    process.env.DCC_SMTP_PORT = '2525';
    process.env.DCC_SMTP_FROM = 'dcc@example.test';
    await h.start();
    companyA = h.f.companyA;
    companyB = h.f.companyB;
    sweep = h.app.get(SweepService);
    engine = h.app.get<OperationalEngine>(OPERATIONAL_ENGINE);
    health = h.app.get(EngineHealthService);
    await h.persona('adminA', [
      { role: 'company_admin', companyId: companyA, groupId: h.f.groupId },
    ]);
    await h.persona('adminB', [
      { role: 'company_admin', companyId: companyB, groupId: h.f.groupId },
    ]);
    await h.persona('groupAdmin', [{ role: 'group_admin', groupId: h.f.groupId }]);
    await h.persona('creator', [
      { role: 'content_creator', companyId: companyA, groupId: h.f.groupId },
    ]);
  });
  afterAll(async () => {
    delete process.env.DCC_ENGINE_DOWN_AFTER_SECONDS;
    for (const n of ['DCC_SMTP_HOST', 'DCC_SMTP_PORT', 'DCC_SMTP_FROM']) delete process.env[n];
    await h.stop();
  });
  afterEach(() => vi.restoreAllMocks());

  it('answers "up" while the engine answers, and tells nobody', async () => {
    await sweep.runOnce(at(0));
    expect(health.health(at(0)).state).toBe('up');
    expect((await bell(companyA, 'engine.down')).length).toBe(0);
    const status = await json(await send('GET', '/api/engine/status', 'adminA'));
    expect(status.health.state).toBe('up');
  });

  it('is only "unreachable" in the first minutes; after the configured silence the account managers are told once, each company its own', async () => {
    vi.spyOn(engine, 'listChannels').mockRejectedValue(
      new Error(`connect ECONNREFUSED ${SECRET_ADDRESS}`),
    );
    await sweep.runOnce(at(1));
    expect(health.health(at(1)).state).toBe('unreachable');
    await sweep.runOnce(at(3));
    expect((await bell(companyA, 'engine.down')).length).toBe(0);

    await sweep.runOnce(at(7));
    expect(health.health(at(7)).state).toBe('down');
    const told = await bell(companyA, 'engine.down');
    expect(told.map((r) => r.recipient_user_id)).toContain(h.userIds.get('adminA'));
    expect(told.map((r) => r.recipient_user_id)).not.toContain(h.userIds.get('creator'));
    expect(told.map((r) => r.recipient_user_id)).not.toContain(h.userIds.get('adminB'));
    expect((await bell(companyB, 'engine.down')).map((r) => r.recipient_user_id)).toContain(
      h.userIds.get('adminB'),
    );

    const mailed = await h.query(
      `select recipient_user_id from notification_mail where company_id = $1 and event_type = 'engine.down'`,
      [companyA],
    );
    expect(mailed.map((r) => r.recipient_user_id)).toContain(h.userIds.get('adminA'));

    // sweeping again while it is still down tells nobody twice
    await sweep.runOnce(at(9));
    await sweep.runOnce(at(20));
    expect((await bell(companyA, 'engine.down')).length).toBe(told.length);
  });

  it('tells them once when the engine answers again, and goes back to "up"', async () => {
    await sweep.runOnce(at(30));
    expect(health.health(at(30)).state).toBe('up');
    expect((await bell(companyA, 'engine.recovered')).length).toBeGreaterThan(0);
    const count = (await bell(companyA, 'engine.recovered')).length;
    await sweep.runOnce(at(31));
    expect((await bell(companyA, 'engine.recovered')).length).toBe(count);
    expect((await json(await send('GET', '/api/engine/status', 'adminA'))).health.state).toBe('up');
  });

  it('a short blip below the silence limit is never announced', async () => {
    vi.spyOn(engine, 'listChannels').mockRejectedValueOnce(new Error('timeout'));
    const before = (await bell(companyA, 'engine.down')).length;
    await sweep.runOnce(at(40));
    expect(health.health(at(40)).state).toBe('unreachable');
    await sweep.runOnce(at(41)); // answers again
    expect(health.health(at(41)).state).toBe('up');
    expect((await bell(companyA, 'engine.down')).length).toBe(before);
  });

  it('shows "down" on the status screen without the engine’s own error text, anywhere', async () => {
    // The screens read the real clock, the sweep tests above use a simulated one: here the silence limit is zero and the probe is real.
    process.env.DCC_ENGINE_DOWN_AFTER_SECONDS = '0';
    vi.spyOn(engine, 'listChannels').mockRejectedValue(
      new Error(`connect ECONNREFUSED ${SECRET_ADDRESS}`),
    );
    await health.probe(new Date());
    const res = await send('GET', '/api/engine/status', 'adminA');
    const text = JSON.stringify(await json(res));
    expect(text).toContain('"state":"down"');
    expect(text).not.toContain('100.64.0.9');
    const notes = JSON.stringify(
      await h.query(`select summary from notifications where event_type like 'engine.%'`),
    );
    expect(notes).not.toContain('100.64.0.9');
    process.env.DCC_ENGINE_DOWN_AFTER_SECONDS = '300';
  });

  it('a person who belongs to every company (group level) is told once per outage and once per recovery, not once per company', async () => {
    await h.query(`delete from notification_mail where event_type like 'engine.%'`);
    await h.query(`delete from notifications where event_type like 'engine.%'`);
    vi.spyOn(engine, 'listChannels').mockRejectedValue(new Error('down'));
    await sweep.runOnce(at(100));
    await sweep.runOnce(at(107));
    await sweep.runOnce(at(120));
    const own = (event: string) =>
      h.query(`select 1 from notifications where event_type = $1 and recipient_user_id = $2`, [
        event,
        h.userIds.get('groupAdmin'),
      ]);
    expect((await own('engine.down')).length).toBe(1);
    // company people are still told about their own company
    expect((await bell(companyA, 'engine.down')).length).toBeGreaterThan(0);
    vi.restoreAllMocks();
    await sweep.runOnce(at(130));
    expect((await own('engine.recovered')).length).toBe(1);
  });

  it('the public probe for the uptime monitor: 200 while the engine answers, 503 once it is down, no engine detail either way (premortem PM-13)', async () => {
    const get = () => fetch(`${h.base}/api/health/engine`, { redirect: 'manual' });
    process.env.DCC_ENGINE_DOWN_AFTER_SECONDS = '0';
    vi.spyOn(engine, 'listChannels').mockResolvedValue([]);
    await health.probe(new Date());
    const up = await get();
    expect(up.status).toBe(200);
    expect(await up.json()).toEqual({ status: 'up' });

    vi.spyOn(engine, 'listChannels').mockRejectedValue(
      new Error(`connect ECONNREFUSED ${SECRET_ADDRESS}`),
    );
    await health.probe(new Date());
    // the silence limit is zero, so the first failed answer already counts as down
    const down = await get();
    expect(down.status).toBe(503);
    const text = JSON.stringify(await down.json());
    expect(text).not.toContain('100.64.0.9');
    process.env.DCC_ENGINE_DOWN_AFTER_SECONDS = '300';
  });
});
