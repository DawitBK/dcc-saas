import { describe, expect, it, vi } from 'vitest';
import { CompositeEngine } from './composite';
import { supportsChannelCapabilities, supportsRemoval } from './engine';
import { FakeEngine } from './fake';
import { supportsModeration } from './inbox-moderation';
import { PostizEngine, toPostizSettings } from './postiz';
import { EngineRejectedError, EngineUnsupportedError } from './types';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const engineWith = (fetchImpl: unknown, inbox = true) =>
  new PostizEngine({
    baseUrl: 'https://p.example/api/public/v1',
    apiKey: 'KEY',
    inbox,
    fetchImpl: fetchImpl as never,
  });
const calls = (f: ReturnType<typeof vi.fn>) =>
  f.mock.calls.map(([url, init]) => [
    (init as RequestInit)?.method ?? 'GET',
    String(url).replace('https://p.example/api/public/v1', ''),
    (init as RequestInit)?.body,
  ]);

describe('PostizEngine: hide, delete, block and take a post down, through the engine', () => {
  it('sends each moderation action to the engine with the message id, and nothing without the inbox switched on', async () => {
    const f = vi.fn(async () => json({ done: true }));
    const engine = engineWith(f);
    expect(
      supportsModeration(engine) && supportsRemoval(engine) && supportsChannelCapabilities(engine),
    ).toBe(true);
    await engine.hideMessage('int-1:c:cmt_1');
    await engine.deleteMessage('int-1:c:cmt_1');
    await engine.blockAuthor('int-1:c:cmt_1');
    expect(calls(f)).toEqual([
      ['POST', '/inbox/moderate', JSON.stringify({ id: 'int-1:c:cmt_1', action: 'hide' })],
      ['POST', '/inbox/moderate', JSON.stringify({ id: 'int-1:c:cmt_1', action: 'delete' })],
      ['POST', '/inbox/moderate', JSON.stringify({ id: 'int-1:c:cmt_1', action: 'block' })],
    ]);
    const off = vi.fn();
    await expect(engineWith(off, false).hideMessage('x:c:y')).rejects.toBeInstanceOf(
      EngineUnsupportedError,
    );
    expect(off).not.toHaveBeenCalled();
  });

  it('takes a published post down from the network, then tidies the engine record, and a tidy failure changes nothing', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json({ removed: true }))
      .mockResolvedValueOnce(json({ error: 'gone' }, 404));
    await engineWith(f).removePublishedPost('post-1');
    expect(calls(f)).toEqual([
      ['POST', '/posts/post-1/remove-from-network', undefined],
      ['DELETE', '/posts/post-1', undefined],
    ]);
  });

  it('keeps the network’s own reason when it offers no way (422), and nothing else of a rejection', async () => {
    const reason =
      'Instagram offers no way to delete a post through its API. Delete it in the Instagram app.';
    const f = vi.fn(async () => json({ message: reason }, 422));
    const error = await engineWith(f)
      .removePublishedPost('post-1')
      .catch((e) => e);
    expect(error).toBeInstanceOf(EngineRejectedError);
    expect(error.status).toBe(422);
    expect(error.detail).toBe(reason);
    expect(error.message).not.toContain(reason);
    const other = await engineWith(vi.fn(async () => json({ message: 'secret detail' }, 403)))
      .hideMessage('a:c:b')
      .catch((e) => e);
    expect(other.detail).toBeUndefined();
  });

  it('reads what each channel’s network allows from the engine', async () => {
    const allowed = { supported: true as const };
    const f = vi.fn(async () =>
      json([
        {
          integrationId: 'int-1',
          identifier: 'tiktok',
          comments: { supported: false, reason: 'no' },
          directMessages: { supported: false, reason: 'no' },
          actions: {
            hideComment: allowed,
            deleteComment: allowed,
            blockAuthor: allowed,
            removePost: allowed,
          },
        },
      ]),
    );
    const [report] = await engineWith(f).channelCapabilities();
    expect(report).toMatchObject({ engineChannelId: 'int-1', identifier: 'tiktok' });
    expect(calls(f)).toEqual([['GET', '/capabilities', undefined]]);
  });
});

describe('toPostizSettings', () => {
  it('passes DCC’s settings through, adds the provider, and shapes YouTube tags as Postiz wants them', () => {
    expect(toPostizSettings('youtube', { title: 'T', type: 'public', tags: ['a', 'b c'] })).toEqual(
      {
        __type: 'youtube',
        title: 'T',
        type: 'public',
        tags: [
          { value: 'a', label: 'a' },
          { value: 'b c', label: 'b c' },
        ],
      },
    );
    expect(toPostizSettings('x', undefined)).toEqual({ __type: 'x' });
    expect(toPostizSettings('x', { who_can_reply_post: 'everyone', made_with_ai: false })).toEqual({
      __type: 'x',
      who_can_reply_post: 'everyone',
      made_with_ai: false,
    });
  });
});

describe('the composite engine sends each action to the engine that owns the message or post', () => {
  const messages = (practice: FakeEngine) => {
    practice.inboxMessages.push({
      engineMessageId: 'practice-message-1',
      engineChannelId: 'fake-facebook-1',
      kind: 'comment',
      authorName: 'Ana',
      text: 'rude',
      receivedAt: new Date(),
      replied: false,
      networkPostId: null,
    } as never);
  };

  it('never sends a practice message or post to the real engine, and sends the rest to it', async () => {
    const practice = new FakeEngine();
    messages(practice);
    const f = vi.fn(async () => json({ done: true }));
    const composite = new CompositeEngine(engineWith(f), practice);
    await composite.hideMessage('practice-message-1');
    expect(practice.moderated).toEqual([{ action: 'hide', engineMessageId: 'practice-message-1' }]);
    expect(f).not.toHaveBeenCalled();
    await composite.deleteMessage('int-1:c:cmt_1');
    expect(calls(f)).toEqual([
      ['POST', '/inbox/moderate', JSON.stringify({ id: 'int-1:c:cmt_1', action: 'delete' })],
    ]);
    practice.posts.set('fake-post-1', {} as never);
    await composite.removePublishedPost('fake-post-1');
    expect(practice.removedFromNetwork).toEqual(['fake-post-1']);
  });

  it('refuses plainly when the real engine has no inbox', async () => {
    const composite = new CompositeEngine(engineWith(vi.fn(), false), new FakeEngine());
    await expect(composite.hideMessage('int-1:c:x')).rejects.toBeInstanceOf(EngineUnsupportedError);
  });

  it('lists the capability of the practice channels beside the real ones', async () => {
    const composite = new CompositeEngine(
      engineWith(vi.fn(async () => json([]))),
      new FakeEngine([
        {
          engineChannelId: 'fake-facebook-1',
          providerIdentifier: 'facebook',
          displayName: 'Practice',
          disabled: false,
        } as never,
      ]),
    );
    const reports = await composite.channelCapabilities();
    expect(reports.length).toBeGreaterThan(0);
    expect(reports.every((r) => r.actions.removePost.supported)).toBe(true);
  });
});

describe('provider apps: which networks have their developer app set up in the engine', () => {
  it('the composite lists each provider once: the real engine wins over the practice entry', async () => {
    const real = [
      {
        identifier: 'x',
        label: 'X',
        configured: false,
        missing: ['X_API_KEY'],
        redirectPath: '/integrations/social/x',
        note: null,
      },
    ];
    const practice = new FakeEngine([
      {
        engineChannelId: 'fake-x-1',
        providerIdentifier: 'x',
        displayName: 'P',
        disabled: false,
      } as never,
      {
        engineChannelId: 'fake-bluesky-1',
        providerIdentifier: 'bluesky',
        displayName: 'P',
        disabled: false,
      } as never,
    ]);
    const composite = new CompositeEngine(engineWith(vi.fn(async () => json(real))), practice);
    const apps = await composite.providerApps();
    expect(apps.map((a) => a.identifier)).toEqual(['x', 'bluesky']);
    expect(apps[0]).toMatchObject({ configured: false, missing: ['X_API_KEY'] });
  });

  it('reads the report from the engine and keeps only names, and the practice engine says every network is ready', async () => {
    const report = [
      {
        identifier: 'x',
        label: 'X',
        configured: false,
        missing: ['X_API_KEY', 'X_API_SECRET'],
        redirectPath: '/integrations/social/x',
        note: null,
      },
    ];
    const f = vi.fn(async () => json(report));
    expect(await engineWith(f).providerApps()).toEqual(report);
    expect(calls(f)).toEqual([['GET', '/providers', undefined]]);
    await expect(engineWith(vi.fn(), false).providerApps()).rejects.toBeInstanceOf(
      EngineUnsupportedError,
    );
    const practice = new FakeEngine([
      {
        engineChannelId: 'fake-x-1',
        providerIdentifier: 'x',
        displayName: 'P',
        disabled: false,
      } as never,
    ]);
    expect((await practice.providerApps())[0]).toMatchObject({ identifier: 'x', configured: true });
  });
});
