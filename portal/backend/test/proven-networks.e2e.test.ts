import {
  FakeEngine,
  type ApprovedPublishRequest,
  type EngineChannel,
  type PublishResult,
} from '@dcc/engine-client';
import type { SocialPlatform } from '@dcc/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { APP_CONFIG, type AppConfig } from '../src/config/env';
import { FreezeService } from '../src/modules/publishing/freeze.service';
import { SweepService } from '../src/modules/working-hours/sweep.service';
import { startHarness, type Harness } from './replies-harness';

/**
 * Decision D-40: with the real engine DCC acts only on the networks of DCC_ENGINE_PROVEN_NETWORKS. Company A's account is LinkedIn,
 * company B's is Facebook. The engine is a stand-in for the real one: it keeps everything in memory, but its posts do not carry the
 * practice engine's ids, so DCC treats them as real.
 */
class RealEngineStandIn extends FakeEngine {
  /** Set to make every cancellation fail. */
  refuseDelete = false;

  constructor(readonly channelList: EngineChannel[]) {
    super(channelList);
  }

  override async publish(request: ApprovedPublishRequest): Promise<PublishResult> {
    const result = await super.publish(request);
    const engineOperationId = result.engineOperationId.replace('fake-post-', 'engine-post-');
    const post = this.posts.get(result.engineOperationId)!;
    this.posts.delete(result.engineOperationId);
    this.posts.set(engineOperationId, { ...post, engineOperationId });
    return { ...result, engineOperationId };
  }

  override async deletePost(engineOperationId: string) {
    if (this.refuseDelete) throw new Error('engine unavailable');
    return super.deletePost(engineOperationId);
  }
}

const channel = (platform: SocialPlatform): EngineChannel => ({
  engineChannelId: `fake-${platform}-1`,
  name: `${platform} page`,
  platform,
  providerIdentifier: platform,
  disabled: false,
});

const HOUR = 60 * 60 * 1000;
const SETTINGS = {
  ENGINE_PROVIDER: 'postiz',
  POSTIZ_BASE_URL: 'http://127.0.0.1:9/api/public/v1',
  POSTIZ_API_KEY: 'not-a-real-key',
  // What a settings file can say today. The tests set the list themselves (`allow`), as if other networks had been proven too.
  DCC_ENGINE_PROVEN_NETWORKS: 'bluesky',
};

describe('the list of proven networks (D-40)', () => {
  let h: Harness;
  let cfg: AppConfig;
  let sweeps: SweepService;
  const engine = new RealEngineStandIn([channel('linkedin'), channel('facebook')]);
  const before = Object.fromEntries(Object.keys(SETTINGS).map((k) => [k, process.env[k]]));

  /** The list as a restart with another setting would give it. */
  const allow = (...networks: SocialPlatform[]) => {
    cfg.DCC_ENGINE_PROVEN_NETWORKS = networks;
  };

  beforeAll(async () => {
    Object.assign(process.env, SETTINGS);
    h = await startHarness({ engine });
    cfg = h.app.get<AppConfig>(APP_CONFIG);
    sweeps = h.app.get(SweepService);
  });
  afterAll(async () => {
    await h.stop();
    for (const [name, value] of Object.entries(before))
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
  });
  beforeEach(() => {
    allow('facebook');
    engine.refuseDelete = false;
  });

  const post = async (text: string) => {
    const item = await h.json(
      await h.send('POST', '/api/content-items', 'writerA', {
        companyId: h.f.companyA,
        body: text,
        targetAccountIds: [h.f.accountA],
      }),
    );
    const request = await h.json(
      await h.send('POST', `/api/content-items/${item.id}/submit`, 'writerA'),
    );
    const approved = await h.send(
      'POST',
      `/api/approval-requests/${request.id}/approve`,
      'mgrA',
      {},
    );
    expect(approved.status).toBeLessThan(300);
    return {
      id: item.id as string,
      publish: (inHours?: number) =>
        h.send('POST', `/api/content-items/${item.id}/publish`, 'execA', {
          socialAccountId: h.f.accountA,
          ...(inHours && { scheduledAt: new Date(Date.now() + inHours * HOUR).toISOString() }),
        }),
    };
  };
  const refusals = (attempted: string) =>
    h.query(
      `select details from audit_events where action = 'publishing.network_refused' and details ->> 'attempted' = $1`,
      [attempted],
    );
  const publicationOf = async (id: string) =>
    (await h.query(`select status, error from publications where id = $1`, [id]))[0];
  const auditOf = (action: string, id: string) =>
    h.query(`select details from audit_events where action = $1 and target_id = $2`, [action, id]);
  const scheduled = async (text: string) => {
    allow('facebook', 'linkedin');
    const item = await post(text);
    const publication = await h.json(await item.publish(48));
    expect(publication.status).toBe('scheduled');
    return { ...item, publication };
  };

  it.each([
    ['publish', undefined],
    ['schedule', 48],
  ] as const)(
    '%s to a network that is not on the list: 403 in plain words, on record, nothing sent, nothing lost',
    async (attempted, inHours) => {
      const item = await post(`A post to ${attempted}.`);
      const sent = engine.published.length;
      const refused = await item.publish(inHours);
      expect(refused.status).toBe(403);
      const body = await h.json(refused);
      expect(body.message).toContain('does not send anything to LinkedIn');
      expect(body.message).toContain('Networks DCC sends to today: Facebook.');
      expect(engine.published).toHaveLength(sent);
      expect(
        await h.query(`select id from publications where content_item_id = $1`, [item.id]),
      ).toHaveLength(0);
      const [audit] = (await refusals(attempted)).filter(
        (row) => row.details.contentItemId === item.id,
      );
      expect(audit!.details).toMatchObject({ provenNetworks: ['facebook'] });

      // the same approved post goes out, unchanged, once the network is proven
      expect(
        (await h.query(`select status from content_items where id = $1`, [item.id]))[0].status,
      ).toBe('approved');
      allow('facebook', 'linkedin');
      expect((await item.publish(inHours)).status).toBe(201);
      expect(engine.published).toHaveLength(sent + 1);
    },
  );

  it('is asked the moment a person publishes: nothing is started for a post that cannot go out', async () => {
    const item = await post('Refused before anything is started.');
    // The freeze check is the first thing GovernedEngine does. A refusal that only came from there would pass this point.
    const freeze = h.app.get(FreezeService);
    const isFrozen = freeze.isFrozen.bind(freeze);
    let handedOver = 0;
    freeze.isFrozen = async (scope) => {
      handedOver += 1;
      return isFrozen(scope);
    };
    try {
      expect((await item.publish()).status).toBe(403);
      expect((await item.publish(48)).status).toBe(403);
    } finally {
      freeze.isFrozen = isFrozen;
    }
    expect(handedOver).toBe(0);
  });

  it('is asked again at the moment DCC hands the post to the engine, not only when the person asked', async () => {
    allow('facebook', 'linkedin');
    const item = await post('The list shrinks while this is on its way.');
    const sent = engine.published.length;
    const earlier = (await refusals('publish')).length;
    // The freeze check is the first thing GovernedEngine does: at that moment the request has passed every earlier check.
    const freeze = h.app.get(FreezeService);
    const isFrozen = freeze.isFrozen.bind(freeze);
    freeze.isFrozen = async (scope) => {
      allow('facebook');
      return isFrozen(scope);
    };
    try {
      const refused = await item.publish();
      expect(refused.status).toBe(403);
      expect((await h.json(refused)).message).toContain('LinkedIn');
    } finally {
      freeze.isFrozen = isFrozen;
    }
    expect(engine.published).toHaveLength(sent);
    expect(await refusals('publish')).toHaveLength(earlier + 1);
    // no key is left behind that would block the post later
    allow('facebook', 'linkedin');
    expect((await item.publish()).status).toBe(201);
  });

  it('a post already scheduled in the engine is recalled when its network leaves the list, with the reason, and can be scheduled again', async () => {
    const item = await scheduled('Scheduled while LinkedIn was allowed.');
    const id = item.publication.id as string;
    expect(await sweeps.runOnce()).toEqual([]);
    expect(await publicationOf(id)).toMatchObject({ status: 'scheduled' }); // still allowed: untouched

    allow('facebook');
    expect(await sweeps.runOnce()).toEqual([]);
    expect(engine.posts.has(item.publication.engineOperationId)).toBe(false);
    const row = await publicationOf(id);
    expect(row.status).toBe('cancelled');
    expect(row.error).toContain('LinkedIn is not on this server');
    const cancelled = await auditOf('publication.cancelled', id);
    expect(cancelled).toHaveLength(1);
    expect(cancelled[0]!.details).toMatchObject({ reason: 'network_not_proven' });
    // One notice for the sweep, however many posts it recalled (an earlier test left one scheduled too).
    const told = await h.query(
      `select summary from notifications where event_type = 'publication.held'`,
    );
    expect(told.length).toBeGreaterThan(0);
    expect(told[0]!.summary).toContain('DCC does not publish to LinkedIn yet');

    // the next sweep has nothing left to do
    expect(await sweeps.runOnce()).toEqual([]);
    expect(await auditOf('publication.cancelled', id)).toHaveLength(1);

    allow('facebook', 'linkedin');
    const again = await item.publish(48);
    expect(again.status).toBe(201);
    expect((await h.json(again)).status).toBe('scheduled');
  });

  it('an engine that will not cancel leaves the post scheduled, on record once, and DCC keeps trying', async () => {
    const item = await scheduled('The engine will not let go of this one.');
    const id = item.publication.id as string;
    allow('facebook');
    engine.refuseDelete = true;
    await sweeps.runOnce();
    await sweeps.runOnce();
    expect(await publicationOf(id)).toMatchObject({ status: 'scheduled' });
    expect(await auditOf('publication.network_hold_failed', id)).toHaveLength(1);
    engine.refuseDelete = false;
    await sweeps.runOnce();
    expect(await publicationOf(id)).toMatchObject({ status: 'cancelled' });
  });

  it('a post whose time has passed is left to the engine’s own answer: it may have gone out', async () => {
    const item = await scheduled('Its time passed before the restart.');
    const id = item.publication.id as string;
    await h.query(
      `update publications set scheduled_at = now() - interval '5 minutes' where id = $1`,
      [id],
    );
    allow('facebook');
    await sweeps.runOnce();
    expect(engine.posts.has(item.publication.engineOperationId)).toBe(true);
    expect(await publicationOf(id)).toMatchObject({ status: 'scheduled' });
  });

  it('taking a published post down and cancelling a scheduled one work on a network that left the list', async () => {
    allow('facebook', 'linkedin');
    const out = await post('Published while LinkedIn was allowed.');
    const published = await h.json(await out.publish());
    expect(published.status).toBe('published');
    const waiting = await scheduled('Scheduled, then cancelled by a person.');

    allow('facebook');
    const removed = await h.send('POST', `/api/publications/${published.id}/remove`, 'mgrA', {
      reason: 'The network was taken off the list and this post is wrong.',
    });
    expect(removed.status).toBeLessThan(300);
    expect(engine.removedFromNetwork).toContain(published.engineOperationId);
    expect(await publicationOf(published.id)).toMatchObject({ status: 'removed' });

    const cancelled = await h.send(
      'POST',
      `/api/publications/${waiting.publication.id}/cancel`,
      'execA',
    );
    expect(cancelled.status).toBeLessThan(300);
  });

  it('a reply, a reply sent for approval and moderation are refused on record; the message stays as it was', async () => {
    h.addMessage('m-refused');
    const body = { socialAccountId: h.f.accountA, engineMessageId: 'm-refused' };
    const replies = engine.replies.length;
    for (const [method, path, who, extra] of [
      ['POST', '/api/inbox/reply', 'writerA', { text: 'Thank you.' }],
      ['POST', '/api/inbox/reply-approvals', 'writerA', { text: 'Sorry.', kind: 'safety' }],
      ['POST', '/api/inbox/moderation/hide', 'mgrA', {}],
      ['POST', '/api/inbox/moderation/delete', 'mgrA', { reason: 'Rude words in it.' }],
      ['POST', '/api/inbox/moderation/block', 'mgrA', { reason: 'Rude words in it.' }],
    ] as const) {
      const answer = await h.send(method, path, who, { ...body, ...extra });
      expect([path, answer.status]).toEqual([path, 403]);
      expect((await h.json(answer)).message).toContain('LinkedIn');
    }
    expect(engine.replies).toHaveLength(replies);
    expect(engine.moderated).toHaveLength(0);
    expect(await refusals('reply')).toHaveLength(2);
    for (const action of ['hide', 'delete', 'block'])
      expect(await refusals(action)).toHaveLength(1);

    allow('facebook', 'linkedin');
    expect(
      (await h.send('POST', '/api/inbox/reply', 'writerA', { ...body, text: 'Thank you.' })).status,
    ).toBeLessThan(300);
  });

  it('an approved reply is not sent when the network left the list: before the decision it keeps waiting, after it the send fails', async () => {
    allow('facebook', 'linkedin');
    h.addMessage('m-approval');
    const asked = await h.send('POST', '/api/inbox/reply-approvals', 'writerA', {
      socialAccountId: h.f.accountA,
      engineMessageId: 'm-approval',
      text: 'We are sorry about the delay.',
      kind: 'safety',
    });
    expect(asked.status).toBeLessThan(300);
    const { id } = await h.json(asked);
    const replies = engine.replies.length;
    const status = async () =>
      (await h.query(`select status from reply_approval_requests where id = $1`, [id]))[0].status;
    const approve = () => h.send('POST', `/api/inbox/reply-approvals/${id}/approve`, 'mgrA', {});

    allow('facebook');
    expect((await approve()).status).toBe(403);
    expect(await status()).toBe('pending');

    allow('facebook', 'linkedin');
    const freeze = h.app.get(FreezeService);
    const isFrozen = freeze.isFrozen.bind(freeze);
    let calls = 0;
    freeze.isFrozen = async (scope) => {
      calls += 1;
      if (calls === 2) allow('facebook'); // the second time is right before the send
      return isFrozen(scope);
    };
    try {
      const answer = await approve();
      expect(answer.status).toBe(502);
      expect((await h.json(answer)).message).toContain('LinkedIn');
    } finally {
      freeze.isFrozen = isFrozen;
    }
    expect(await status()).toBe('failed');
    expect(engine.replies).toHaveLength(replies);
  });

  it('the automatic acknowledgement is not sent on a network that is not on the list', async () => {
    const version = (
      await h.json(
        await h.send('PUT', '/api/inbox/acknowledgement', 'mgrA', {
          companyId: h.f.companyA,
          textEn: 'Thank you. We answer during working hours.',
          textAm: null,
          enabled: true,
        }),
      )
    ).version;
    const approved = await h.send('POST', '/api/inbox/acknowledgement/approve', 'execA', {
      companyId: h.f.companyA,
      version,
    });
    expect(approved.status).toBeLessThan(300);
    const sunday = new Date();
    sunday.setUTCHours(12, 0, 0, 0);
    do sunday.setUTCDate(sunday.getUTCDate() + 1);
    while (sunday.getUTCDay() !== 0);
    h.addMessage('m-ack', { receivedAt: sunday });
    const later = new Date(sunday.getTime() + HOUR);
    const acks = () => engine.replies.filter((r) => r.engineMessageId === 'm-ack');

    expect(await sweeps.runOnce(later)).toEqual([]);
    expect(acks()).toHaveLength(0);
    allow('facebook', 'linkedin');
    expect(await sweeps.runOnce(later)).toEqual([]);
    expect(acks()).toHaveLength(1);
  });

  it('the screens read the list from the server', async () => {
    const status = await h.json(await h.send('GET', '/api/engine/status', 'adminA'));
    expect(status.provenNetworks).toEqual(['facebook']);
    expect(status.practiceAllowed).toBe(false);
    const networks = await h.json(await h.send('GET', '/api/engine/networks', 'adminA'));
    const proven = networks.filter((n: { proven: boolean }) => n.proven);
    expect(proven.map((n: { platform: string }) => n.platform)).toEqual(['facebook']);
  });

  it('practice networks work without being on the list, and never open the real network they stand for', async () => {
    try {
      // The engine's practice network counts as LinkedIn here, but this account's channel is a REAL LinkedIn page: refused.
      cfg.DCC_ENGINE_PRACTICE_NETWORK_PLATFORM = 'linkedin';
      const real = await post('The practice setting must not open the real LinkedIn.');
      expect((await real.publish()).status).toBe(403);
      // The same account linked to the practice network's channel: allowed.
      engine.channelList[0]!.providerIdentifier = 'practice';
      expect((await real.publish()).status).toBe(201);
      cfg.DCC_ENGINE_PRACTICE_NETWORK_PLATFORM = undefined;

      // Practice channels beside the real ones (their ids start with "fake-").
      const beside = await post('To a practice channel beside the real ones.');
      expect((await beside.publish()).status).toBe(403);
      cfg.DCC_ENGINE_PRACTICE_CHANNELS = 'true';
      expect((await beside.publish()).status).toBe(201);
    } finally {
      engine.channelList[0]!.providerIdentifier = 'linkedin';
      cfg.DCC_ENGINE_PRACTICE_NETWORK_PLATFORM = undefined;
      cfg.DCC_ENGINE_PRACTICE_CHANNELS = 'false';
    }
  });
});
