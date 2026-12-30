import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { PostizEngine } from '@dcc/engine-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OPERATIONAL_ENGINE } from '../src/modules/publishing/operational-engine.provider';
import { SweepService } from '../src/modules/working-hours/sweep.service';
import { startHarness, type Harness } from './replies-harness';

/**
 * The same rule as proven-networks.e2e.test.ts, with nothing replaced inside DCC: the settings are read by loadConfig, the engine is the
 * real Postiz adapter, and it talks HTTP to a small server that writes down everything it is told to do. So what is checked is the only
 * thing that matters: which calls leave DCC. The list says Bluesky; the engine also holds a LinkedIn channel.
 */
const LINKEDIN = 'fake-linkedin-1'; // the harness links company A's LinkedIn account to it; here it is a real channel's id
const BLUESKY = 'bluesky-1';

interface Written {
  method: string;
  path: string;
  body: any;
}

/** The part of the engine's API that DCC uses. Every call that changes something is kept in `written`. */
function startEngine() {
  const written: Written[] = [];
  const posts = new Map<string, { id: string; channel: string; state: string; at: string }>();
  const server: Server = createServer((req, res) => {
    let raw = '';
    req.on('data', (part) => (raw += part));
    req.on('end', () => {
      const url = new URL(req.url!, 'http://engine');
      const body = raw ? JSON.parse(raw) : null;
      const answer = (value: unknown) =>
        res.setHeader('content-type', 'application/json').end(JSON.stringify(value));
      if (req.method !== 'GET') written.push({ method: req.method!, path: url.pathname, body });
      if (url.pathname === '/integrations')
        return answer(
          [
            ['linkedin', LINKEDIN],
            ['bluesky', BLUESKY],
          ].map(([identifier, id]) => ({ id, identifier, name: identifier, disabled: false })),
        );
      if (url.pathname === '/posts' && req.method === 'POST') {
        const channel = body.posts[0].integration.id;
        const id = `engine-post-${posts.size + 1}`;
        const state = body.type === 'now' ? 'PUBLISHED' : 'QUEUE';
        posts.set(id, { id, channel, state, at: body.date });
        return answer([{ postId: id, integration: channel }]);
      }
      if (url.pathname === '/posts')
        return answer({
          posts: [...posts.values()].map((p) => ({
            id: p.id,
            state: p.state,
            publishDate: p.at,
            content: '',
            integration: { id: p.channel },
          })),
        });
      if (url.pathname === '/inbox')
        return answer({
          messages: [LINKEDIN, BLUESKY].map((integrationId) => ({
            id: `message-${integrationId}`,
            integrationId,
            kind: 'comment',
            authorName: 'A customer',
            text: 'When do you open?',
            receivedAt: new Date(Date.now() - 60_000).toISOString(),
            replied: false,
          })),
          problems: [],
        });
      return answer({});
    });
  });
  return { server, written, posts };
}

describe('the real adapter: nothing reaches a network that is not proven', () => {
  let h: Harness;
  let blueskyAccount: string;
  const engine = startEngine();
  const names = [
    'ENGINE_PROVIDER',
    'POSTIZ_BASE_URL',
    'POSTIZ_API_KEY',
    'DCC_ENGINE_POSTIZ_INBOX',
    'DCC_ENGINE_PROVEN_NETWORKS',
  ];
  const before = Object.fromEntries(names.map((name) => [name, process.env[name]]));

  beforeAll(async () => {
    await new Promise<void>((done) => engine.server.listen(0, '127.0.0.1', done));
    Object.assign(process.env, {
      ENGINE_PROVIDER: 'postiz',
      POSTIZ_BASE_URL: `http://127.0.0.1:${(engine.server.address() as AddressInfo).port}`,
      POSTIZ_API_KEY: 'not-a-real-key',
      DCC_ENGINE_POSTIZ_INBOX: 'true',
      DCC_ENGINE_PROVEN_NETWORKS: 'bluesky',
    });
    h = await startHarness();
    blueskyAccount = (
      await h.query(
        `insert into social_accounts (company_id, platform, display_name, handle, engine_channel_id, status)
         select company_id, 'bluesky', 'A on Bluesky', 'a.example', $2, status from social_accounts where id = $1 returning id`,
        [h.f.accountA, BLUESKY],
      )
    )[0].id;
  });
  afterAll(async () => {
    await h?.stop();
    await new Promise((done) => engine.server.close(done));
    for (const name of names)
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
  });

  const post = async (text: string, accounts: string[]) => {
    const item = await h.json(
      await h.send('POST', '/api/content-items', 'writerA', {
        companyId: h.f.companyA,
        body: text,
        targetAccountIds: accounts,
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
    return (socialAccountId: string, scheduledAt?: string) =>
      h.send('POST', `/api/content-items/${item.id}/publish`, 'execA', {
        socialAccountId,
        ...(scheduledAt && { scheduledAt }),
      });
  };
  const tomorrow = () => new Date(Date.now() + 24 * 3_600_000).toISOString();

  it('DCC starts with the real adapter and a list of one', () => {
    expect(h.app.get(OPERATIONAL_ENGINE)).toBeInstanceOf(PostizEngine);
  });

  it('one approved post for two accounts: Bluesky gets it, LinkedIn never does, now, later or on a second try', async () => {
    const publish = await post('For both accounts.', [h.f.accountA, blueskyAccount]);
    expect(engine.written).toEqual([]); // writing, submitting and approving send nothing
    for (const at of [undefined, tomorrow(), undefined])
      expect((await publish(h.f.accountA, at)).status).toBe(403);
    expect(engine.written).toEqual([]);

    const sent = await publish(blueskyAccount);
    expect(sent.status).toBe(201);
    expect((await h.json(sent)).status).toBe('published');
    expect(engine.written).toHaveLength(1);
    expect(engine.written[0]!.body.posts[0].integration.id).toBe(BLUESKY);
  });

  it('a failed post of the past cannot be tried again on LinkedIn', async () => {
    const publish = await post('It failed when LinkedIn was still open.', [h.f.accountA]);
    await h.query(
      `insert into publications (company_id, content_item_id, content_version_id, social_account_id, requested_by, idempotency_key, status, error)
       select i.company_id, i.id, i.current_version_id, $1, i.created_by, i.id || ':1:' || $2, 'failed', 'The network was busy.'
       from content_items i order by i.created_at desc limit 1`,
      [h.f.accountA, LINKEDIN],
    );
    const calls = engine.written.length;
    expect((await publish(h.f.accountA)).status).toBe(403);
    expect(engine.written).toHaveLength(calls);
  });

  it('an account registered as Bluesky cannot be linked to the LinkedIn channel to get round the list', async () => {
    await h.query(`update social_accounts set engine_channel_id = null where id = $1`, [
      h.f.accountA,
    ]);
    try {
      const linked = await h.send(
        'PATCH',
        `/api/social-accounts/${blueskyAccount}/engine-channel`,
        'adminA',
        { engineChannelId: LINKEDIN },
      );
      expect(linked.status).toBe(400);
      expect((await h.json(linked)).message).toContain('registered as bluesky');
    } finally {
      await h.query(`update social_accounts set engine_channel_id = $2 where id = $1`, [
        h.f.accountA,
        LINKEDIN,
      ]);
    }
  });

  it('comments: Bluesky is answered and moderated, LinkedIn is not', async () => {
    const calls = engine.written.length;
    const inbox = (path: string, who: string, account: string, channel: string, extra: object) =>
      h.send('POST', `/api/inbox/${path}`, who, {
        socialAccountId: account,
        engineMessageId: `message-${channel}`,
        ...extra,
      });
    for (const [path, who, extra] of [
      ['reply', 'writerA', { text: 'At nine.' }],
      ['reply-approvals', 'writerA', { text: 'At nine.', kind: 'safety' }],
      ['moderation/hide', 'mgrA', {}],
      ['moderation/delete', 'mgrA', { reason: 'Rude words in it.' }],
      ['moderation/block', 'mgrA', { reason: 'Rude words in it.' }],
    ] as const)
      expect([path, (await inbox(path, who, h.f.accountA, LINKEDIN, extra)).status]).toEqual([
        path,
        403,
      ]);
    // Naming the allowed account beside the other channel's message does not help either, even when the engine ignores the filter
    // and answers with the messages of every channel (as this one does).
    expect(
      (await inbox('reply', 'writerA', blueskyAccount, LINKEDIN, { text: 'At nine.' })).status,
    ).toBe(404);
    expect(engine.written).toHaveLength(calls);

    const answered = await inbox('reply', 'writerA', blueskyAccount, BLUESKY, { text: 'At nine.' });
    expect(answered.status).toBeLessThan(300);
    expect(engine.written.at(-1)).toMatchObject({
      path: '/inbox/reply',
      body: { id: `message-${BLUESKY}` },
    });
  });

  it('a post left in the engine for LinkedIn is recalled at start-up; the Bluesky one stays', async () => {
    const keep = await post('Stays planned.', [blueskyAccount]);
    expect((await keep(blueskyAccount, tomorrow())).status).toBe(201);
    await post('Planned when LinkedIn was still open.', [h.f.accountA]);
    await h.query(
      `insert into publications (company_id, content_item_id, content_version_id, social_account_id, requested_by, idempotency_key, status, engine_operation_id, scheduled_at)
       select i.company_id, i.id, i.current_version_id, $1, i.created_by, i.id || ':1:' || $2, 'scheduled', 'old-linkedin-post', now() + interval '1 day'
       from content_items i order by i.created_at desc limit 1`,
      [h.f.accountA, LINKEDIN],
    );
    expect(await h.app.get(SweepService).runOnce(new Date(), new Set(['proven-networks']))).toEqual(
      [],
    );
    const deleted = engine.written.filter((call) => call.method === 'DELETE');
    expect(deleted.map((call) => call.path)).toEqual(['/posts/old-linkedin-post']);
  });

  it('in the whole run no post went to the LinkedIn channel', () => {
    const channels = engine.written
      .filter((call) => call.path === '/posts')
      .map((call) => call.body.posts[0].integration.id);
    expect(new Set(channels)).toEqual(new Set([BLUESKY]));
  });
});
