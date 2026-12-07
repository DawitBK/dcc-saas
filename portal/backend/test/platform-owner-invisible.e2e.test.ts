import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { listenForTests, ownerUrl, resetTestDatabase, seedFixture, type Fixture } from './helpers';

const ORIGIN = 'http://localhost:7717';
const OWNER_EMAIL = 'the-owner@example.test';

/**
 * The platform owner is invisible to everyone else (owner requirement, restated 2026-12-03). Owner-roles-media.e2e.test.ts proves the owner is in no people list;
 * this proves the rest: the audit trail (list, export, integrity check, security overview), the contact list and the way a role is granted. The owner still sees
 * everything, and the stored events are untouched (the hash chain still verifies).
 */
describe('the platform owner is invisible to everyone else', () => {
  let app: INestApplication;
  let base: string;
  let f: Fixture;
  let ownerId = '';
  const cookies = new Map<string, string>();

  beforeAll(async () => {
    process.env.DCC_PLATFORM_OWNER_EMAILS = OWNER_EMAIL;
    const { AppModule } = await import('../src/app.module');
    const { configureApp } = await import('../src/bootstrap');
    const { SessionService } = await import('../src/platform/auth/session.service');

    await resetTestDatabase();
    f = await seedFixture();
    const owner = new pg.Client({ connectionString: ownerUrl() });
    await owner.connect();
    const row = await owner.query(
      `insert into users (idp_subject, email, display_name) values ('sub-owner', $1, 'The Owner') returning id`,
      [OWNER_EMAIL],
    );
    ownerId = row.rows[0].id as string;
    // A company administrator who also writes posts (the same extra role the other content tests give this person).
    await owner.query(
      `insert into memberships (user_id, group_id, company_id, role) values ($1, $2, $3, 'content_creator')`,
      [f.users.adminA, f.groupId, f.companyA],
    );
    // The Group's administrator also reads the security overview and the audit trail in this file.
    await owner.query(
      `insert into memberships (user_id, group_id, company_id, role) values ($1, $2, null, 'security_admin')`,
      [f.users.groupAdmin, f.groupId],
    );
    await owner.end();

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    base = await listenForTests(app);
    const sessions = app.get(SessionService);
    const people = { ...f.users, owner: ownerId };
    for (const [name, id] of Object.entries(people)) {
      // Signed in just now, so the audit export (a sensitive action) is allowed.
      cookies.set(
        name,
        `dcc_sid=${(await sessions.create({ userId: id, authenticatedAt: new Date() })).id}`,
      );
    }
  });
  afterAll(async () => {
    delete process.env.DCC_PLATFORM_OWNER_EMAILS;
    await app.close();
  });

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
  const events = async (who: string) => json(await send('GET', '/api/audit?limit=200', who));

  it('sets the scene: the owner and an ordinary person both act in company A', async () => {
    for (const who of ['owner', 'adminA']) {
      const item = await json(
        await send('POST', '/api/content-items', who, {
          companyId: f.companyA,
          body: `Written by ${who}.`,
          targetAccountIds: [f.accountA],
        }),
      );
      expect((await send('POST', `/api/content-items/${item.id}/submit`, who)).status).toBe(201);
    }
    const seenByOwner = await events('owner');
    expect(seenByOwner.some((e: any) => e.actor_user_id === ownerId)).toBe(true);
    expect(seenByOwner.some((e: any) => e.actor_user_id === f.users.adminA)).toBe(true);
  });

  it('an auditor is shown no event the owner did, and still sees what everybody else did', async () => {
    const seen = await events('auditorA');
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.some((e: any) => e.actor_user_id === ownerId)).toBe(false);
    expect(seen.some((e: any) => e.actor_user_id === f.users.adminA)).toBe(true);
    expect(JSON.stringify(seen)).not.toContain(ownerId);
    expect(JSON.stringify(seen)).not.toMatch(/platformOwner|OwnerExemption/i);
    // Asking for the owner by id gives nothing, not an error that says there is such a person.
    const asked = await send('GET', `/api/audit?actorUserId=${ownerId}`, 'auditorA');
    expect(asked.status).toBe(200);
    expect(await json(asked)).toEqual([]);
    const aboutOwner = await send('GET', `/api/audit?targetId=${ownerId}`, 'auditorA');
    expect(await json(aboutOwner)).toEqual([]);
  });

  it('the export never carries the owner either', async () => {
    const res = await send('GET', '/api/audit/export', 'auditorA');
    expect(res.status).toBe(200);
    const csv = await res.text();
    expect(csv).not.toContain(ownerId);
    expect(csv).toContain(f.users.adminA);
    const asOwner = await (await send('GET', '/api/audit/export', 'owner')).text();
    expect(asOwner).toContain(ownerId);
  });

  it('the integrity check tells an ordinary viewer whether the log holds and how many events THEY can see: no hidden total, no hidden row id', async () => {
    const own = await events('auditorA');
    const viewer = await json(await send('GET', '/api/audit/verify', 'auditorA'));
    expect(viewer).toEqual({ ok: true, checked: own.length, firstBrokenId: null });
    const owner = await json(await send('GET', '/api/audit/verify', 'owner'));
    expect(owner.ok).toBe(true);
    // The owner's own view counts everything, so the two totals differ by exactly what is hidden from the viewer.
    expect(owner.checked).toBeGreaterThan(viewer.checked);
  });

  it('the security overview counts only what the viewer can see, and still says whether the chain holds', async () => {
    const own = await events('groupAdmin');
    const posture = await json(await send('GET', '/api/security/posture', 'groupAdmin'));
    expect(posture.auditTrail).toEqual({ chainOk: true, events: own.length, firstBrokenId: null });
    const ownerPosture = await json(await send('GET', '/api/security/posture', 'owner'));
    expect(ownerPosture.auditTrail.events).toBeGreaterThan(posture.auditTrail.events);
  });

  it('the contact list shows an ordinary viewer everyone but the owner, and the owner their own row', async () => {
    const put = (who: string, mobile: string, userId?: string) =>
      send('PUT', '/api/alerts/contacts', who, {
        groupId: f.groupId,
        mobile,
        ...(userId ? { userId } : {}),
      });
    expect((await put('owner', '+353911000001')).status).toBe(200);
    expect((await put('groupAdmin', '+353911000002')).status).toBe(200);
    const viewer = await json(
      await send('GET', `/api/alerts/contacts?groupId=${f.groupId}`, 'groupAdmin'),
    );
    expect(viewer.contacts.map((c: any) => c.userId)).toEqual([f.users.groupAdmin]);
    expect(JSON.stringify(viewer)).not.toContain(ownerId);
    const own = await json(await send('GET', `/api/alerts/contacts?groupId=${f.groupId}`, 'owner'));
    expect(own.contacts.map((c: any) => c.userId)).toContain(ownerId);
  });

  it('a role cannot be granted to the owner, and the refusal reads exactly like one for a person who has not signed in', async () => {
    const grant = (email: string) =>
      send('POST', '/api/memberships', 'adminA', {
        email,
        role: 'content_reviewer',
        companyId: f.companyA,
      });
    const unknown = await grant('nobody-at-all@example.test');
    const owner = await grant(OWNER_EMAIL);
    expect(owner.status).toBe(unknown.status);
    expect(owner.status).toBe(400);
    const a = await json(unknown);
    const b = await json(owner);
    expect(b.message).toBe(a.message);
    // By id, too (an id the viewer should not know, but the answer must not give it away).
    const byId = await send('POST', '/api/memberships', 'adminA', {
      userId: ownerId,
      role: 'content_reviewer',
      companyId: f.companyA,
    });
    expect(byId.status).toBe(400);
    expect((await json(byId)).message).toBe(a.message);
    const c = new pg.Client({ connectionString: ownerUrl() });
    await c.connect();
    const stored = await c.query('select count(*) as n from memberships where user_id = $1', [
      ownerId,
    ]);
    await c.end();
    expect(stored.rows[0].n).toBe('0');
  });
});
