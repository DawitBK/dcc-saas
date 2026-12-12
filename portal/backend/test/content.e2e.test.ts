import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { ContentService } from '../src/modules/content/content.service';
import { SessionService } from '../src/platform/auth/session.service';
import { listenForTests, ownerUrl, resetTestDatabase, seedFixture, type Fixture } from './helpers';

const ORIGIN = 'http://localhost:7717';
const UNKNOWN_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

/**
 * H-04, part 1: drafts and versions. The shared fixture's adminA/creatorB do not hold content.create
 * (only content_creator and company_marketing_manager do), so this file grants adminA an EXTRA
 * content_creator membership in company A via a direct owner connection - scoped to this file only,
 * never touching test/helpers.ts (other test files assert exact user/email lists against it).
 */
describe('content drafting and versions (H-04 part 1)', () => {
  let app: INestApplication;
  let base: string;
  let f: Fixture;
  const cookies = new Map<string, string>();

  beforeAll(async () => {
    await resetTestDatabase();
    f = await seedFixture();

    const owner = new pg.Client({ connectionString: ownerUrl() });
    await owner.connect();
    await owner.query(
      `insert into memberships (user_id, group_id, company_id, role) values ($1, $2, $3, 'content_creator')`,
      [f.users.adminA, f.groupId, f.companyA],
    );
    await owner.end();

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    base = await listenForTests(app);
    const sessions = app.get(SessionService);
    for (const [name, id] of Object.entries(f.users)) {
      cookies.set(name, `dcc_sid=${(await sessions.create({ userId: id })).id}`);
    }
  });
  afterAll(async () => {
    await app.close();
  });

  const call = (
    path: string,
    who?: string,
    init: RequestInit & { origin?: string | null } = {},
  ) => {
    const { origin = ORIGIN, headers, ...rest } = init;
    return fetch(`${base}${path}`, {
      redirect: 'manual',
      ...rest,
      headers: {
        ...(who ? { cookie: cookies.get(who)! } : {}),
        ...(origin ? { origin } : {}),
        ...(rest.body ? { 'content-type': 'application/json' } : {}),
        ...(headers as Record<string, string>),
      },
    });
  };
  const json = async (r: Response) => r.json() as Promise<any>;
  const send = (method: string, path: string, who: string, body?: unknown) =>
    call(path, who, { method, body: body === undefined ? undefined : JSON.stringify(body) });

  it('content.create can draft an item with a body and targets, and it is audited', async () => {
    const res = await send('POST', '/api/content-items', 'adminA', {
      companyId: f.companyA,
      body: 'Hello, Company A.',
      targetAccountIds: [f.accountA],
    });
    expect(res.status).toBe(201);
    const draft = await json(res);
    expect(draft).toMatchObject({
      companyId: f.companyA,
      status: 'draft',
      currentVersion: {
        versionNumber: 1,
        body: 'Hello, Company A.',
        targetAccountIds: [f.accountA],
      },
    });
    expect(draft.currentVersionId).toBe(draft.currentVersion.id);

    const owner = new pg.Client({ connectionString: ownerUrl() });
    await owner.connect();
    const events = (
      await owner.query(`select action from audit_events where target_id = $1`, [draft.id])
    ).rows;
    await owner.end();
    expect(events.map((e) => e.action)).toContain('content.drafted');
  });

  it('a role without content.create cannot draft', async () => {
    const res = await send('POST', '/api/content-items', 'auditorA', {
      companyId: f.companyA,
      body: 'Should not work.',
      targetAccountIds: [f.accountA],
    });
    expect(res.status).toBe(403);
  });

  it('creating under a company the caller cannot see 404s instead of writing', async () => {
    const res = await send('POST', '/api/content-items', 'creatorB', {
      companyId: f.companyA,
      body: 'Sneaky.',
      targetAccountIds: [f.accountA],
    });
    expect(res.status).toBe(404);
  });

  it('a target account from another company is refused (the FK is composite on account + company)', async () => {
    const res = await send('POST', '/api/content-items', 'adminA', {
      companyId: f.companyA,
      body: 'Wrong target.',
      targetAccountIds: [f.accountB],
    });
    expect(res.status).toBe(400);
  });

  it('an unknown target account is a 400, not a 500', async () => {
    const res = await send('POST', '/api/content-items', 'adminA', {
      companyId: f.companyA,
      body: 'Ghost target.',
      targetAccountIds: [UNKNOWN_ID],
    });
    expect(res.status).toBe(400);
  });

  it('two people editing the same post: the second save is refused, never stacked on the first (round 1, T15 item 17)', async () => {
    const created = await json(
      await send('POST', '/api/content-items', 'creatorB', {
        companyId: f.companyB,
        body: 'Version one.',
        targetAccountIds: [f.accountB],
      }),
    );
    const first = await send('PATCH', `/api/content-items/${created.id}`, 'creatorB', {
      body: 'First editor.',
      expectedVersionId: created.currentVersionId,
    });
    expect(first.status).toBe(200);
    const firstBody = await json(first);

    // The second editor started from version 1, which is no longer the newest.
    const second = await send('PATCH', `/api/content-items/${created.id}`, 'creatorB', {
      body: 'Second editor, started from version 1.',
      expectedVersionId: created.currentVersionId,
    });
    expect(second.status).toBe(409);
    expect((await json(second)).message).toMatch(/newer version/);
    const versions = await json(
      await call(`/api/content-items/${created.id}/versions`, 'creatorB'),
    );
    expect(versions.map((v: any) => v.versionNumber).sort()).toEqual([1, 2]);
    expect(versions.some((v: any) => v.body.startsWith('Second editor'))).toBe(false);

    // Starting from the newest version works, and so does a script that names no version at all.
    const third = await send('PATCH', `/api/content-items/${created.id}`, 'creatorB', {
      body: 'Third.',
      expectedVersionId: firstBody.currentVersionId,
    });
    expect(third.status).toBe(200);
    const unchecked = await send('PATCH', `/api/content-items/${created.id}`, 'creatorB', {
      body: 'Fourth, no check asked for.',
    });
    expect(unchecked.status).toBe(200);

    // Two saves in the same instant from the same version: exactly one is kept, the other is told to look again.
    const newest = (await json(unchecked)).currentVersionId;
    const results = await Promise.all(
      ['Racer A.', 'Racer B.'].map((body) =>
        send('PATCH', `/api/content-items/${created.id}`, 'creatorB', {
          body,
          expectedVersionId: newest,
        }),
      ),
    );
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it("two saves that overlap: the second is refused even when the first finishes between the second's stale check and its version number", async () => {
    // The race above hits a window of a few milliseconds and passes on a quiet machine (it failed in CI with [200, 200]): both saves read the
    // post's current version before either committed, so both passed the stale-edit check, and the second then numbered its version after the
    // first's and stacked on it. Here the window is held open: the first save is paused, inside its transaction, right after it has read
    // the post, and the second runs to the end meanwhile.
    const created = await json(
      await send('POST', '/api/content-items', 'creatorB', {
        companyId: f.companyB,
        body: 'Version one.',
        targetAccountIds: [f.accountB],
      }),
    );
    const service = app.get(ContentService) as unknown as {
      groupIdOf: (...args: unknown[]) => Promise<unknown>;
    };
    const original = service.groupIdOf;
    let paused = false;
    service.groupIdOf = async function (this: unknown, ...args: unknown[]) {
      if (!paused) {
        paused = true;
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      return original.apply(this, args);
    };
    try {
      const slow = send('PATCH', `/api/content-items/${created.id}`, 'creatorB', {
        body: 'Slow save.',
        expectedVersionId: created.currentVersionId,
      });
      await new Promise((resolve) => setTimeout(resolve, 150));
      const fast = send('PATCH', `/api/content-items/${created.id}`, 'creatorB', {
        body: 'Fast save.',
        expectedVersionId: created.currentVersionId,
      });
      const results = await Promise.all([slow, fast]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const versions = await json(
        await call(`/api/content-items/${created.id}/versions`, 'creatorB'),
      );
      expect(versions.map((v: any) => v.versionNumber).sort()).toEqual([1, 2]);
    } finally {
      service.groupIdOf = original;
    }
  });

  it('a draft needs at least one target account', async () => {
    const res = await send('POST', '/api/content-items', 'adminA', {
      companyId: f.companyA,
      body: 'No targets.',
      targetAccountIds: [],
    });
    expect(res.status).toBe(400);
  });

  it('editing makes a new, immutable version; omitting targets keeps the previous ones; it is audited', async () => {
    const created = await json(
      await send('POST', '/api/content-items', 'creatorB', {
        companyId: f.companyB,
        body: 'First draft.',
        targetAccountIds: [f.accountB],
      }),
    );
    expect(created.currentVersion.versionNumber).toBe(1);

    const edited = await json(
      await send('PATCH', `/api/content-items/${created.id}`, 'creatorB', {
        body: 'Second draft.',
      }),
    );
    expect(edited.currentVersion).toMatchObject({
      versionNumber: 2,
      body: 'Second draft.',
      targetAccountIds: [f.accountB],
    });
    expect(edited.currentVersionId).not.toBe(created.currentVersionId);

    const history = await json(await call(`/api/content-items/${created.id}/versions`, 'creatorB'));
    expect(history.map((v: any) => v.versionNumber)).toEqual([2, 1]);
    expect(history.find((v: any) => v.versionNumber === 1).body).toBe('First draft.');

    const owner = new pg.Client({ connectionString: ownerUrl() });
    await owner.connect();
    const actions = (
      await owner.query(
        `select action from audit_events where target_id = $1 order by occurred_at`,
        [created.id],
      )
    ).rows.map((r) => r.action);
    await owner.end();
    expect(actions).toEqual(['content.drafted', 'content.version_created']);
  });

  it("another company's content item looks like it does not exist: 404, and nothing changes", async () => {
    const created = await json(
      await send('POST', '/api/content-items', 'adminA', {
        companyId: f.companyA,
        body: 'Company A only.',
        targetAccountIds: [f.accountA],
      }),
    );
    expect((await call(`/api/content-items/${created.id}`, 'creatorB')).status).toBe(404);
    expect(
      (await send('PATCH', `/api/content-items/${created.id}`, 'creatorB', { body: 'Hijacked' }))
        .status,
    ).toBe(404);
    expect((await call(`/api/content-items/${created.id}/versions`, 'creatorB')).status).toBe(404);

    const owner = new pg.Client({ connectionString: ownerUrl() });
    await owner.connect();
    const row = (
      await owner.query(`select version_number from content_versions where content_item_id = $1`, [
        created.id,
      ])
    ).rows;
    await owner.end();
    expect(row).toHaveLength(1);
  });

  it('the list carries a preview of the current version, so a library needs no request per item', async () => {
    const body = `Preview text ${'x'.repeat(300)}`;
    const created = await json(
      await send('POST', '/api/content-items', 'adminA', {
        companyId: f.companyA,
        body,
        targetAccountIds: [f.accountA],
      }),
    );
    const list = await json(await call('/api/content-items', 'adminA'));
    const row = list.find((i: any) => i.id === created.id);
    expect(row.preview).toMatchObject({
      versionNumber: 1,
      targetAccountIds: [f.accountA],
      mediaCount: 0,
    });
    // The preview is an excerpt (240 characters at most); the whole text stays on the version.
    expect(row.preview.excerpt.length).toBeLessThanOrEqual(240);
    expect(row.preview.excerpt.endsWith('…')).toBe(true);
    expect(row.preview.excerpt.startsWith('Preview text')).toBe(true);
    // A single item answers without a preview (it has its versions endpoint).
    expect(
      (await json(await call(`/api/content-items/${created.id}`, 'adminA'))).preview,
    ).toBeUndefined();
  });

  it('list is scoped to the caller and get/history on an unknown id is a 404', async () => {
    const asCreatorB = await json(await call('/api/content-items', 'creatorB'));
    expect(asCreatorB.every((i: any) => i.companyId === f.companyB)).toBe(true);

    expect((await call(`/api/content-items/${UNKNOWN_ID}`, 'adminA')).status).toBe(404);
    expect((await call(`/api/content-items/${UNKNOWN_ID}/versions`, 'adminA')).status).toBe(404);
  });
});
