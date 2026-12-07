import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PlanHarness } from './plan-harness';
import { startHarness, type Harness } from './replies-harness';

/**
 * The platform owner is omnipotent (owner decision 2026-12-03, final). Every rule below stops an ordinary person from being both sides of a check or from
 * acting alone; the owner is the one account that may be both and may act alone. For every rule: the owner passes, and an ordinary person is STILL refused
 * (a control in the same test), so the rule is proved to exist and proved to give way to the owner only.
 */
const OWNER_EMAIL = 'owner-1@example.test'; // the first person the plan harness makes is called owner, and is number 1
const REASON = 'The CEO is on air in ten minutes and the statement must go out now.';

describe('the platform owner passes the approval, emergency and freeze rules', () => {
  const h = new PlanHarness();
  const { send, json } = h;
  let groupId: string;
  let companyA: string;

  const postFor = async (author: string, text: string) => {
    const item = await json(
      await send('POST', '/api/content-items', author, {
        companyId: companyA,
        body: text,
        targetAccountIds: [h.f.accountA],
      }),
    );
    const request = await json(await send('POST', `/api/content-items/${item.id}/submit`, author));
    return { item, request };
  };

  beforeAll(async () => {
    process.env.DCC_PLATFORM_OWNER_EMAILS = OWNER_EMAIL;
    await h.start();
    groupId = h.f.groupId;
    companyA = h.f.companyA;
    await h.persona('owner', []); // first persona: owner-1@example.test, no stored role at all
    await h.persona('writer', [{ role: 'content_creator', companyId: companyA, groupId }]);
    await h.persona('mgr', [{ role: 'company_marketing_manager', companyId: companyA, groupId }]);
    await h.persona('exec', [{ role: 'company_executive', companyId: companyA, groupId }]);
    await h.persona('sec', [{ role: 'security_admin', companyId: null, groupId }]);
    await h.persona('both', [
      { role: 'security_admin', companyId: null, groupId },
      { role: 'company_executive', companyId: companyA, groupId },
    ]);
  });
  afterAll(async () => {
    delete process.env.DCC_PLATFORM_OWNER_EMAILS;
    await h.stop();
  });

  it('is the owner: no stored role, every role held', async () => {
    const me = await json(await send('GET', '/api/me', 'owner'));
    expect(me.roles).toHaveLength(11);
    expect(
      await h.query(`select count(*) as n from memberships where user_id = $1`, [
        h.userIds.get('owner'),
      ]),
    ).toEqual([{ n: '0' }]);
  });

  it('one approval from the owner settles a request that asks for two; an ordinary approver alone does not', async () => {
    const policy = await send('PUT', '/api/approval-policies', 'adminA', {
      companyId: companyA,
      categoryId: null,
      requiredApprovals: 2,
      approverRoles: [],
    });
    expect(policy.status).toBe(200);

    const ordinary = await postFor(
      'writer',
      'Two approvers asked; one ordinary approver gives one.',
    );
    const first = await json(
      await send('POST', `/api/approval-requests/${ordinary.request.id}/approve`, 'mgr', {}),
    );
    expect(first.status).toBe('pending');

    const byOwner = await postFor('writer', 'Two approvers asked; the owner approves alone.');
    const settled = await json(
      await send('POST', `/api/approval-requests/${byOwner.request.id}/approve`, 'owner', {}),
    );
    expect(settled.status).toBe('approved');
    const item = await json(await send('GET', `/api/content-items/${byOwner.item.id}`, 'writer'));
    expect(item.status).toBe('approved');
  });

  it('the owner confirms their own emergency approval; an ordinary approver is still refused', async () => {
    const control = await postFor('writer', 'Emergency, ordinary approver.');
    expect(
      (
        await send(
          'POST',
          `/api/approval-requests/${control.request.id}/emergency-approve`,
          'exec',
          { reason: REASON },
        )
      ).status,
    ).toBe(201);
    const refused = await send(
      'POST',
      `/api/approval-requests/${control.request.id}/confirm-emergency`,
      'exec',
      {},
    );
    expect(refused.status).toBe(403);
    expect((await json(refused)).message).toContain('cannot confirm it');

    const mine = await postFor('owner', 'Emergency, the owner alone.');
    expect(
      (
        await send('POST', `/api/approval-requests/${mine.request.id}/emergency-approve`, 'owner', {
          reason: REASON,
        })
      ).status,
    ).toBe(201);
    const confirmed = await send(
      'POST',
      `/api/approval-requests/${mine.request.id}/confirm-emergency`,
      'owner',
      {},
    );
    expect(confirmed.status).toBeLessThan(300);
    const row = (
      await h.query(`select emergency_confirmed_at from approval_requests where id = $1`, [
        mine.request.id,
      ])
    )[0];
    expect(row.emergency_confirmed_at).toBeTruthy();
  });

  it('the owner gives both confirmations that lift a SEV1 freeze; one ordinary person with both permissions is still stopped after one', async () => {
    const incident = async () =>
      (await json(
        await send('POST', '/api/incidents', 'exec', {
          companyId: companyA,
          title: 'Hacked page',
          severity: 'critical',
        }),
      )) as { id: string };
    const freeze = async () =>
      (await json(
        await send('POST', '/api/publishing-freezes', 'adminA', {
          companyId: companyA,
          incidentId: (await incident()).id,
          reason: 'Hacked page',
        }),
      )) as { id: string };
    const confirm = (who: string, id: string, side: 'security' | 'communications') =>
      send('POST', `/api/publishing-freezes/${id}/lift-confirmations/${side}`, who, {});

    const control = await freeze();
    expect((await confirm('both', control.id, 'security')).status).toBe(200);
    const stopped = await confirm('both', control.id, 'communications');
    expect(stopped.status).toBe(409);
    expect((await json(stopped)).message).toContain('different person');
    await h.query(`delete from publishing_freezes`);

    const mine = await freeze();
    expect((await confirm('owner', mine.id, 'security')).status).toBe(200);
    const second = await confirm('owner', mine.id, 'communications');
    expect(await json(second)).toMatchObject({
      lifted: true,
    });
    expect(await h.query(`select count(*) as n from publishing_freezes`)).toEqual([{ n: '0' }]);
  });
});

describe('the platform owner passes the sensitive-reply and acknowledgement rules', () => {
  let r: Harness;
  let n = 0;
  // writerA is made the owner of this world: the replies harness gives every person a stored role, and the owner's stored roles are ignored,
  // so this is the owner with nothing but their email. execA is the ordinary control.

  beforeAll(async () => {
    process.env.DCC_PLATFORM_OWNER_EMAILS = 'writera@example.test'; // compared in lowercase
    r = await startHarness();
  });
  afterAll(async () => {
    delete process.env.DCC_PLATFORM_OWNER_EMAILS;
    await r.stop();
  });

  const ask = async (who: string) => {
    n += 1;
    const messageId = `msg-owner-${n}`;
    r.addMessage(messageId);
    const res = await r.send('POST', '/api/inbox/reply-approvals', who, {
      socialAccountId: r.f.accountA,
      engineMessageId: messageId,
      text: `We are looking into message ${n}.`,
      kind: 'media',
    });
    return { res, body: await r.json(res), messageId };
  };

  it('the owner approves the sensitive reply they wrote; an ordinary writer still cannot', async () => {
    const control = await ask('execA');
    expect(control.res.status).toBe(201);
    const refused = await r.send(
      'POST',
      `/api/inbox/reply-approvals/${control.body.id}/approve`,
      'execA',
      {},
    );
    expect(refused.status).toBe(403);
    expect((await r.json(refused)).message).toContain('cannot approve or reject it');

    const mine = await ask('writerA');
    expect(mine.res.status).toBe(201);
    const listed = await r.json(await r.send('GET', '/api/inbox/reply-approvals', 'writerA'));
    expect(listed.find((x: any) => x.id === mine.body.id)?.canDecide).toBe(true);
    const approved = await r.send(
      'POST',
      `/api/inbox/reply-approvals/${mine.body.id}/approve`,
      'writerA',
      {},
    );
    expect(approved.status).toBeLessThan(300);
  });

  it('the owner approves the acknowledgement text they wrote; an ordinary writer still cannot', async () => {
    const put = (who: string, text: string) =>
      r.send('PUT', '/api/inbox/acknowledgement', who, {
        companyId: r.f.companyA,
        textEn: text,
        textAm: 'አመሰግናለሁ። ቡድናችን በሥራ ሰዓት ይመልሳል።',
        enabled: true,
      });
    const approve = (who: string, version: number) =>
      r.send('POST', '/api/inbox/acknowledgement/approve', who, {
        companyId: r.f.companyA,
        version,
      });
    const state = async (who: string) =>
      r.json(await r.send('GET', `/api/inbox/acknowledgement?companyId=${r.f.companyA}`, who));

    // The ordinary control first: the person who wrote it cannot approve it.
    const p1 = await put('execA', 'Thank you. Our team answers during working hours.');
    expect(p1.status).toBeLessThan(300);
    const written = await state('execA');
    const a1 = await approve('execA', written.version);
    expect(a1.status).toBe(403);

    // The owner wrote the next text and approves it alone.
    const p2 = await put('writerA', 'Thank you. We answer Monday to Saturday.');
    expect(p2.status).toBeLessThan(300);
    const mine = await state('writerA');
    expect(mine.canApprove).toBe(true);
    const a2 = await approve('writerA', mine.version);
    expect(a2.status).toBeLessThan(300);
    expect((await state('writerA')).active).toBe(true);
  });

  it('the database itself still refuses the same person on both sides for everyone but the owner (the trigger that replaced the old check)', async () => {
    // No owner setting on this connection: exactly what any other person's request looks like to the database.
    await expect(
      r.query(
        `update inbox_ack_settings set approved_by = set_by, approved_at = now() where company_id = $1`,
        [r.f.companyA],
      ),
    ).rejects.toThrow(/cannot approve it/);
  });
});
