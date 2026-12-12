import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { EngineChannel, OperationalEngine } from '@dcc/engine-client';
import { OPERATIONAL_ENGINE } from '../src/modules/publishing/operational-engine.provider';
import { SweepService } from '../src/modules/working-hours/sweep.service';
import { PlanHarness } from './plan-harness';

const MINUTE = 60_000;

/**
 * Premortem PM-14: when the engine switches a channel off or no longer lists it, the owner of the account linked to it is told, once, with the
 * account named; nobody else is, and an engine that does not answer says nothing about channels.
 */
describe('account channel watch (premortem PM-14)', () => {
  const h = new PlanHarness();
  let sweep: SweepService;
  let engine: OperationalEngine;
  let companyA: string;
  let companyB: string;
  let accountA2: string;
  const t0 = Date.now() + 10 * MINUTE;
  const at = (minutes: number) => new Date(t0 + minutes * MINUTE);
  const channel = (id: string, disabled = false): EngineChannel => ({
    engineChannelId: id,
    name: id,
    platform: 'linkedin',
    providerIdentifier: 'linkedin',
    disabled,
  });
  const told = (companyId: string) =>
    h.query(
      `select recipient_user_id, target_id, summary from notifications where company_id = $1 and event_type = 'account.channel_lost'`,
      [companyId],
    );

  beforeAll(async () => {
    await h.start();
    companyA = h.f.companyA;
    companyB = h.f.companyB;
    sweep = h.app.get(SweepService);
    engine = h.app.get<OperationalEngine>(OPERATIONAL_ENGINE);
    await h.persona('ownerA1', [
      { role: 'content_creator', companyId: companyA, groupId: h.f.groupId },
    ]);
    await h.persona('ownerA2', [
      { role: 'content_creator', companyId: companyA, groupId: h.f.groupId },
    ]);
    await h.persona('ownerB', [
      { role: 'content_creator', companyId: companyB, groupId: h.f.groupId },
    ]);
    accountA2 = (
      await h.query(
        `insert into social_accounts (company_id, platform, display_name, handle, status)
         select company_id, platform, 'Second account', 'second', 'active' from social_accounts where id = $1 returning id`,
        [h.f.accountA],
      )
    )[0].id as string;
    await h.query(
      `update social_accounts set owner_user_id = $1, engine_channel_id = 'ch-1' where id = $2`,
      [h.userIds.get('ownerA1'), h.f.accountA],
    );
    await h.query(
      `update social_accounts set owner_user_id = $1, engine_channel_id = 'ch-2' where id = $2`,
      [h.userIds.get('ownerA2'), accountA2],
    );
    await h.query(
      `update social_accounts set owner_user_id = $1, engine_channel_id = 'ch-b' where id = $2`,
      [h.userIds.get('ownerB'), h.f.accountB],
    );
  });
  afterAll(async () => h.stop());
  afterEach(() => vi.restoreAllMocks());

  it('says nothing while every linked channel is there and enabled', async () => {
    vi.spyOn(engine, 'listChannels').mockResolvedValue([
      channel('ch-1'),
      channel('ch-2'),
      channel('ch-b'),
    ]);
    await sweep.runOnce(at(0));
    expect((await told(companyA)).length + (await told(companyB)).length).toBe(0);
  });

  it('tells the owner of an account whose channel is switched off, and the owner of one whose channel is gone, each only about their own', async () => {
    vi.spyOn(engine, 'listChannels').mockResolvedValue([channel('ch-1', true), channel('ch-b')]);
    await sweep.runOnce(at(1));
    const rows = await told(companyA);
    expect(rows.length).toBe(2);
    const first = rows.find((r) => r.recipient_user_id === h.userIds.get('ownerA1'))!;
    const second = rows.find((r) => r.recipient_user_id === h.userIds.get('ownerA2'))!;
    expect(first.target_id).toBe(h.f.accountA);
    expect(first.summary).toContain('switched off');
    expect(second.target_id).toBe(accountA2);
    expect(second.summary).toContain('no longer in the publishing engine');
    // company B's account is fine, so company B's owner hears nothing
    expect((await told(companyB)).length).toBe(0);
  });

  it('does not tell them again at the next sweep, and tells again only after a week', async () => {
    vi.spyOn(engine, 'listChannels').mockResolvedValue([channel('ch-1', true), channel('ch-b')]);
    await sweep.runOnce(at(2));
    await sweep.runOnce(at(60));
    expect((await told(companyA)).length).toBe(2);
    await sweep.runOnce(new Date(t0 + 8 * 24 * 60 * MINUTE));
    expect((await told(companyA)).length).toBe(4);
  });

  it('an engine that does not answer produces no account notices (that is the engine-health notice)', async () => {
    await h.query(`delete from notifications where event_type = 'account.channel_lost'`);
    vi.spyOn(engine, 'listChannels').mockRejectedValue(new Error('refused'));
    await sweep.runOnce(new Date(t0 + 20 * 24 * 60 * MINUTE));
    expect((await told(companyA)).length).toBe(0);
  });

  it('an archived account or one without an owner is not announced', async () => {
    await h.query(`delete from notifications where event_type = 'account.channel_lost'`);
    await h.query(`update social_accounts set status = 'archived' where id = $1`, [accountA2]);
    await h.query(`update social_accounts set owner_user_id = null where id = $1`, [h.f.accountA]);
    vi.spyOn(engine, 'listChannels').mockResolvedValue([channel('ch-b')]);
    await sweep.runOnce(new Date(t0 + 30 * 24 * 60 * MINUTE));
    expect((await told(companyA)).length).toBe(0);
  });

  it('a channel that is fine again is forgotten, so losing it again is announced at once', async () => {
    await h.query(`delete from notifications where event_type = 'account.channel_lost'`);
    await h.query(`update social_accounts set owner_user_id = $1 where id = $2`, [
      h.userIds.get('ownerA1'),
      h.f.accountA,
    ]);
    vi.spyOn(engine, 'listChannels').mockResolvedValue([channel('ch-1'), channel('ch-b')]);
    await sweep.runOnce(new Date(t0 + 40 * 24 * 60 * MINUTE));
    expect(
      (
        await h.query(`select channel_lost_notified_at from social_accounts where id = $1`, [
          h.f.accountA,
        ])
      )[0].channel_lost_notified_at,
    ).toBeNull();
    vi.restoreAllMocks();
    vi.spyOn(engine, 'listChannels').mockResolvedValue([channel('ch-1', true), channel('ch-b')]);
    await sweep.runOnce(new Date(t0 + 40 * 24 * 60 * MINUTE + 5 * MINUTE));
    expect((await told(companyA)).length).toBe(1);
  });
});
