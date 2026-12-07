import { SOCIAL_PLATFORMS } from '@dcc/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PlanHarness } from './plan-harness';

/**
 * Per-network settings and a text of its own for one account (the owner's order 2026-11-28: the front end offers everything the back end
 * allows, and a post is never approved and then refused by its network). The test account is a LinkedIn page; the rules are the registry's
 * (`@dcc/contracts` networks.ts). Over HTTP, against the real database and the fake engine.
 */
describe('network settings, own text and the checks at submit and publish', () => {
  const h = new PlanHarness();
  let g!: { groupId: string; companyA: string; accountA: string };
  const { send, json } = h;

  beforeAll(async () => {
    await h.start();
    g = { groupId: h.f.groupId, companyA: h.f.companyA, accountA: h.f.accountA };
    const inA = (role: string) => [{ role, companyId: g.companyA, groupId: g.groupId }];
    await h.persona('creator', inA('content_creator'));
    await h.persona('manager', inA('company_marketing_manager'));
    await h.persona('publisher', inA('publisher'));
  });
  afterAll(async () => {
    await h.stop();
  });

  const draft = (extra: Record<string, unknown> = {}, body = 'A short post for LinkedIn.') =>
    send('POST', '/api/content-items', 'creator', {
      companyId: g.companyA,
      body,
      targetAccountIds: [g.accountA],
      ...extra,
    });
  const submit = (id: string) => send('POST', `/api/content-items/${id}/submit`, 'creator');
  const approve = (requestId: string) =>
    send('POST', `/api/approval-requests/${requestId}/approve`, 'manager', {});
  const publish = (id: string) =>
    send('POST', `/api/content-items/${id}/publish`, 'publisher', { socialAccountId: g.accountA });

  it('keeps the settings and the own text per account, with the defaults filled in, and shows them back', async () => {
    const res = await draft({
      networkSettings: {
        [g.accountA]: { post_as_images_carousel: true, carousel_name: 'Our year' },
      },
      bodyOverrides: { [g.accountA]: 'The LinkedIn-only wording.' },
    });
    expect(res.status).toBe(201);
    const item = await json(res);
    const target = item.currentVersion.targets.find(
      (t: { socialAccountId: string }) => t.socialAccountId === g.accountA,
    );
    expect(target).toMatchObject({
      socialAccountId: g.accountA,
      bodyOverride: 'The LinkedIn-only wording.',
      settings: { post_as_images_carousel: true, carousel_name: 'Our year' },
    });
  });

  it('refuses a setting the network does not have, or a value it does not allow, with a plain sentence (nothing is saved)', async () => {
    const before = await h.query(`select count(*)::int as n from content_items`);
    const unknown = await draft({ networkSettings: { [g.accountA]: { not_a_setting: true } } });
    expect(unknown.status).toBe(400);
    const tooLong = await draft({
      networkSettings: {
        [g.accountA]: { post_as_images_carousel: true, carousel_name: 'x'.repeat(101) },
      },
    });
    expect(tooLong.status).toBe(400);
    const after = await h.query(`select count(*)::int as n from content_items`);
    expect(after).toEqual(before);
  });

  it('a settings key for an account that is not a target of the post is refused', async () => {
    const res = await draft({
      networkSettings: { [h.f.accountB]: { type: 'public' } },
    });
    expect(res.status).toBe(400);
  });

  it('submit refuses a text the network will not take (LinkedIn: 3000 characters), naming the account and the network', async () => {
    const created = await draft({}, 'x'.repeat(3001));
    expect(created.status).toBe(201); // a draft may be too long while it is being written
    const item = await json(created);
    const res = await submit(item.id);
    expect(res.status).toBe(400);
    const message = (await json(res)).message as string;
    expect(message).toContain('A page');
    expect(message).toContain('LinkedIn');
  });

  it('an own text that fits makes a long shared text acceptable, and the engine gets the own text and the settings', async () => {
    const created = await draft(
      {
        networkSettings: { [g.accountA]: { post_as_images_carousel: false } },
        bodyOverrides: { [g.accountA]: 'The wording this page gets.' },
      },
      'y'.repeat(3500),
    );
    expect(created.status).toBe(201);
    const item = await json(created);
    const request = await json(await submit(item.id));
    expect((await approve(request.id)).status).toBe(201);
    const published = await publish(item.id);
    expect(published.status).toBe(201);
    const sent = h.fake.published.at(-1)!;
    expect(sent.text).toBe('The wording this page gets.');
    expect(sent.settings).toMatchObject({ post_as_images_carousel: false });
  });

  it('the database accepts exactly the networks the registry knows (one letter too: X) and refuses any other name', async () => {
    const [brand] = await h.query(`select id from brands where company_id = $1`, [g.companyA]);
    const insert = (platform: string) =>
      h.query(
        `insert into social_accounts (company_id, brand_id, platform, display_name, handle) values ($1, $2, $3, 'Shape test', '@shape')`,
        [g.companyA, brand.id, platform],
      );
    for (const platform of SOCIAL_PLATFORMS) await insert(platform);
    for (const bad of ['', 'X', 'myspace', 'a'.repeat(31), "x'; drop table users;--"])
      await expect(insert(bad)).rejects.toThrow();
  });

  it('editing makes a new version that keeps the previous own text unless it is changed or cleared', async () => {
    const created = await draft({ bodyOverrides: { [g.accountA]: 'Own wording one.' } });
    const item = await json(created);
    const edited = await send('PATCH', `/api/content-items/${item.id}`, 'creator', {
      body: 'The shared text, edited.',
    });
    expect(edited.status).toBe(200);
    const kept = await json(edited);
    expect(kept.currentVersion.targets[0].bodyOverride).toBe('Own wording one.');
    const cleared = await send('PATCH', `/api/content-items/${item.id}`, 'creator', {
      body: 'The shared text, edited again.',
      bodyOverrides: { [g.accountA]: null },
    });
    expect(cleared.status).toBe(200);
    const now = await json(cleared);
    expect(now.currentVersion.targets[0].bodyOverride).toBeNull();
  });
});
