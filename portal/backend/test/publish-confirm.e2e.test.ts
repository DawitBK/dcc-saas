import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { EngineOutcomeUnknownError, type FakeEngine } from '@dcc/engine-client';
import pg from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { OPERATIONAL_ENGINE } from '../src/modules/publishing/operational-engine.provider';
import { PublicationsService } from '../src/modules/publishing/publications.service';
import { SweepService } from '../src/modules/working-hours/sweep.service';
import { SessionService } from '../src/platform/auth/session.service';
import { listenForTests, ownerUrl, resetTestDatabase, seedFixture, type Fixture } from './helpers';

const ORIGIN = 'http://localhost:7717';

/**
 * Found on the first real post (2026-12-01): the engine accepts a post at once and sends it afterwards, and the send can fail. DCC used to
 * record "published" the moment the engine accepted. Now the publication is recorded from the engine's own state.
 */
describe('an immediate publish is recorded from the engine answer', () => {
  let app: INestApplication;
  let base: string;
  let f: Fixture;
  let fake: FakeEngine;
  const cookies = new Map<string, string>();

  beforeAll(async () => {
    await resetTestDatabase();
    f = await seedFixture();
    const owner = new pg.Client({ connectionString: ownerUrl() });
    await owner.connect();
    const grant = (userId: string, companyId: string, role: string) =>
      owner.query(
        `insert into memberships (user_id, group_id, company_id, role) values ($1, $2, $3, $4)`,
        [userId, f.groupId, companyId, role],
      );
    await owner.query(
      `update social_accounts set engine_channel_id = 'fake-linkedin-1' where id = $1`,
      [f.accountA],
    );
    await grant(f.users.adminA, f.companyA, 'content_creator');
    await grant(f.users.auditorA, f.companyA, 'company_marketing_manager');
    await grant(f.users.outsider, f.companyA, 'company_executive');
    await grant(f.users.creatorB, f.companyB, 'publisher');
    await owner.end();

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    base = await listenForTests(app);
    fake = app.get(OPERATIONAL_ENGINE);
    Object.assign(app.get(PublicationsService), { confirmWaitMs: 200, confirmPollMs: 50 });
    const sessions = app.get(SessionService);
    for (const [name, id] of Object.entries(f.users)) {
      cookies.set(name, `dcc_sid=${(await sessions.create({ userId: id })).id}`);
    }
  });
  afterAll(async () => {
    await app.close();
  });

  afterEach(() => vi.restoreAllMocks());

  const send = (method: string, path: string, who: string, body?: unknown) =>
    fetch(`${base}${path}`, {
      method,
      redirect: 'manual',
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        cookie: cookies.get(who)!,
        origin: ORIGIN,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
    });
  const json = async (r: Response) => r.json() as Promise<any>;
  const approved = async (text: string) => {
    const item = await json(
      await send('POST', '/api/content-items', 'adminA', {
        companyId: f.companyA,
        body: text,
        targetAccountIds: [f.accountA],
      }),
    );
    const request = await json(
      await send('POST', `/api/content-items/${item.id}/submit`, 'adminA'),
    );
    await send('POST', `/api/approval-requests/${request.id}/approve`, 'auditorA', {});
    return item as { id: string };
  };
  const publishNow = async (itemId: string) =>
    json(
      await send('POST', `/api/content-items/${itemId}/publish`, 'outsider', {
        socialAccountId: f.accountA,
      }),
    );

  it('a post the engine sends is recorded as published', async () => {
    const item = await approved('Goes out.');
    const publication = await publishNow(item.id);
    expect(publication.status).toBe('published');
    expect(publication.completedAt).not.toBeNull();
  });

  it('a post the engine accepted but could not send is failed with the engine reason and never published', async () => {
    const item = await approved('The network will refuse this.');
    fake.nextPostOutcome = {
      state: 'error',
      error: 'Could not prepare the post for Bluesky: Blocked IP',
    };
    const publication = await publishNow(item.id);
    expect(publication.status).toBe('failed');
    expect(publication.error).toContain('Blocked IP');
    expect(
      (await json(await send('GET', `/api/content-items/${item.id}`, 'adminA'))).status,
    ).not.toBe('published');
  });

  it('a post the engine still holds is pending, and reconciliation settles it when the engine answers', async () => {
    const item = await approved('Still queued in the engine.');
    fake.nextPostOutcome = { state: 'queued' };
    const publication = await publishNow(item.id);
    expect(publication.status).toBe('pending');
    expect(publication.completedAt).toBeNull();
    expect(
      (await json(await send('GET', `/api/content-items/${item.id}`, 'adminA'))).status,
    ).not.toBe('published');

    Object.assign(fake.posts.get(publication.engineOperationId)!, {
      state: 'published',
      releaseUrl: 'https://network.example/post/9',
    });
    expect(await json(await send('POST', '/api/publications/reconcile', 'outsider'))).toMatchObject(
      {
        published: 1,
      },
    );
    const all = await json(await send('GET', '/api/publications', 'outsider'));
    expect(all.find((p: { id: string }) => p.id === publication.id)).toMatchObject({
      status: 'published',
      externalPostUrl: 'https://network.example/post/9',
    });
  });
  it('the sweep settles a pending post by itself, with no person pressing anything', async () => {
    const sent = await approved('Goes out a little later.');
    const refused = await approved('Is refused later.');
    fake.nextPostOutcome = { state: 'queued' };
    const a = await publishNow(sent.id);
    fake.nextPostOutcome = { state: 'queued' };
    const b = await publishNow(refused.id);
    expect([a.status, b.status]).toEqual(['pending', 'pending']);

    // the engine now answers: one went out, one was refused by the network
    Object.assign(fake.posts.get(a.engineOperationId)!, {
      state: 'published',
      releaseUrl: 'https://network.example/post/42',
    });
    Object.assign(fake.posts.get(b.engineOperationId)!, {
      state: 'error',
      error: 'The network refused the picture.',
    });

    expect(await app.get(SweepService).runOnce()).toEqual([]);

    const all = await json(await send('GET', '/api/publications', 'outsider'));
    const byId = (id: string) => all.find((p: { id: string }) => p.id === id);
    expect(byId(a.id)).toMatchObject({
      status: 'published',
      externalPostUrl: 'https://network.example/post/42',
    });
    expect(byId(b.id)).toMatchObject({
      status: 'failed',
      error: 'The network refused the picture.',
    });
    expect((await json(await send('GET', `/api/content-items/${sent.id}`, 'adminA'))).status).toBe(
      'published',
    );
    // a second sweep changes nothing and tells nobody twice
    expect(await app.get(SweepService).runOnce()).toEqual([]);
  });

  it('when the engine does not answer at all, the post is never "published", the reason names no address, and the same request is not sent blindly again (premortem PM-19)', async () => {
    const item = await approved('The engine computer is off.');
    const postsBefore = fake.posts.size;
    vi.spyOn(fake, 'publish').mockRejectedValue(
      new EngineOutcomeUnknownError('Engine POST /posts failed before a response: TypeError'),
    );
    const publication = await publishNow(item.id);
    expect(publication.status).toBe('pending');
    expect(publication.completedAt).toBeNull();
    expect(JSON.stringify(publication)).not.toMatch(/\d+\.\d+\.\d+\.\d+|https?:/);
    expect(
      (await json(await send('GET', `/api/content-items/${item.id}`, 'adminA'))).status,
    ).not.toBe('published');
    // the engine is back, but the first attempt is unresolved: a second click must not post twice
    vi.restoreAllMocks();
    const again = await send('POST', `/api/content-items/${item.id}/publish`, 'outsider', {
      socialAccountId: f.accountA,
    });
    expect(again.status).toBe(409);
    expect((await again.json()).message).toContain('Reconcile it before retrying');
    expect(fake.posts.size).toBe(postsBefore);
  });
});
