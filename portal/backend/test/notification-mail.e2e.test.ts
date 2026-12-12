import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NotificationMailService } from '../src/modules/alerts/notification-mail.service';
import { SweepService } from '../src/modules/working-hours/sweep.service';
import { startFakeSmtp, type FakeSmtp } from './fake-alert-servers';
import { PlanHarness } from './plan-harness';
import { fakeValue } from './fake-values';

const MINUTE = 60_000;
const SMTP_USER = 'dcc-mail';
const SMTP_PASSWORD = fakeValue('smtp-value-3b7d');
const POST_TEXT = 'Our new coffee season starts Monday: private launch wording 4f1c';

/**
 * Premortem PM-01: a person who does not have DCC open is still told, by e-mail, that something waits for them (or that their
 * post was decided). Every claim is checked end to end against a fake mail server, through the real API and the real sweep job.
 */
describe('notification e-mail (premortem PM-01)', () => {
  const h = new PlanHarness();
  const { send, json } = h;
  let groupId: string;
  let companyA: string;
  let companyB: string;
  let smtp: FakeSmtp;
  let sweep: SweepService;
  let mail: NotificationMailService;
  const id = (name: string) => h.userIds.get(name)!;

  const setEnv = (name: string, value: string | undefined) => {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  };
  const mailOn = (port = smtp.port) => {
    setEnv('DCC_SMTP_HOST', '127.0.0.1');
    setEnv('DCC_SMTP_PORT', String(port));
    setEnv('DCC_SMTP_FROM', 'dcc@example.test');
    setEnv('DCC_SMTP_SECURE', 'none');
    setEnv('DCC_SMTP_USER', SMTP_USER);
    setEnv('DCC_SMTP_PASSWORD', SMTP_PASSWORD);
    setEnv('DCC_WEB_ORIGIN', 'https://portal.example.test');
    setEnv('DCC_WEB_BASE_PATH', '/dcc');
  };
  const mailOff = () => {
    for (const name of [
      'DCC_SMTP_HOST',
      'DCC_SMTP_PORT',
      'DCC_SMTP_FROM',
      'DCC_SMTP_SECURE',
      'DCC_SMTP_USER',
      'DCC_SMTP_PASSWORD',
      'DCC_NOTIFICATION_MAIL',
    ])
      setEnv(name, undefined);
  };
  const runSweep = (at: Date = new Date(Date.now() + 1_000)) => sweep.runOnce(at);
  const emailOf = async (name: string) =>
    (await h.query(`select email from users where id = $1`, [id(name)]))[0].email as string;
  const outbox = (where = 'true') =>
    h.query(
      `select id, recipient_user_id, event_type, subject, body, status, attempts, last_error, notification_id
         from notification_mail where ${where} order by created_at, id`,
    );

  /** A creator writes a post and sends it for review; returns the approval request and the content item. */
  const submitPost = async (who = 'creator') => {
    const draft = await json(
      await send('POST', '/api/content-items', who, {
        companyId: companyA,
        body: POST_TEXT,
        targetAccountIds: [h.f.accountA],
      }),
    );
    const request = await json(await send('POST', `/api/content-items/${draft.id}/submit`, who));
    return { contentId: draft.id as string, requestId: request.id as string };
  };

  beforeAll(async () => {
    await h.start();
    ({ groupId, companyA, companyB } = {
      groupId: h.f.groupId,
      companyA: h.f.companyA,
      companyB: h.f.companyB,
    });
    smtp = await startFakeSmtp({
      auth: ['PLAIN', 'LOGIN'],
      credentials: { user: SMTP_USER, password: SMTP_PASSWORD },
    });
    sweep = h.app.get(SweepService);
    mail = h.app.get(NotificationMailService);
    await h.persona('creator', [{ role: 'content_creator', companyId: companyA, groupId }]);
    await h.persona('approver', [
      { role: 'company_marketing_manager', companyId: companyA, groupId },
    ]);
    await h.persona('approverB', [
      { role: 'company_marketing_manager', companyId: companyB, groupId },
    ]);
  });
  afterAll(async () => {
    mailOff();
    setEnv('DCC_WEB_ORIGIN', undefined);
    setEnv('DCC_WEB_BASE_PATH', undefined);
    await smtp.close();
    await h.stop();
  });
  beforeEach(async () => {
    // Nothing left over from an earlier test can be sent by this one.
    await h.query(`update notification_mail set status = 'failed' where status = 'pending'`);
    smtp.reset();
    mail.transportOptions = {};
    mailOn();
  });
  afterEach(() => mailOff());

  it('a post sent for review is mailed to the approver, not to the person who sent it, and not to another company', async () => {
    const { contentId } = await submitPost();
    const rows = await outbox(`event_type = 'content.submitted'`);
    expect(rows.map((r) => r.recipient_user_id)).toEqual([id('approver')]);
    expect(rows[0].status).toBe('pending');
    // A mail row exists only because its notification does: one to one.
    const bell = await h.query(`select id from notifications where target_id = $1`, [contentId]);
    expect(bell.map((n) => n.id)).toContain(rows[0].notification_id);

    expect(await runSweep()).toEqual([]);
    expect(smtp.messages).toHaveLength(1);
    const message = smtp.messages[0]!;
    expect(message.to).toEqual([await emailOf('approver')]);
    expect(message.raw).toContain('Subject: DCC: A post is waiting for your approval');
    // The link opens the approvals screen at the Group's public address, under the base path.
    expect(message.raw).toContain('https://portal.example.test/dcc/approvals');
    expect(await emailOf('creator')).not.toBe(message.to[0]);
    expect((await outbox(`id = '${rows[0].id}'`))[0].status).toBe('sent');
  });

  it('never carries the post text, an address, or a secret in the outbox or the message', async () => {
    await submitPost();
    await runSweep();
    expect(smtp.messages.length).toBeGreaterThan(0);
    const stored = JSON.stringify(await outbox());
    const wire = smtp.messages.map((m) => m.raw).join('\n');
    for (const text of [stored, wire]) {
      expect(text).not.toContain(POST_TEXT);
      expect(text).not.toContain(SMTP_PASSWORD);
    }
    // The outbox keeps no address: it is read from the account when the mail is sent.
    expect(stored).not.toContain(await emailOf('approver'));
  });

  it('running the sweep twice sends once', async () => {
    await submitPost();
    await runSweep();
    await runSweep(new Date(Date.now() + 5_000));
    expect(smtp.messages).toHaveLength(1);
  });

  it('the decision is mailed to the creator, with a link to the post', async () => {
    const { contentId, requestId } = await submitPost();
    await runSweep();
    smtp.reset();
    const decided = await send(
      'POST',
      `/api/approval-requests/${requestId}/approve`,
      'approver',
      {},
    );
    expect(decided.status).toBe(201);
    await runSweep(new Date(Date.now() + 10_000));
    expect(smtp.messages).toHaveLength(1);
    const message = smtp.messages[0]!;
    expect(message.to).toEqual([await emailOf('creator')]);
    expect(message.raw).toContain('Subject: DCC: Your post was approved');
    expect(message.raw).toContain(`https://portal.example.test/dcc/content/${contentId}`);
  });

  it('DCC_NOTIFICATION_MAIL=false queues nothing, and the bell still shows the notification', async () => {
    setEnv('DCC_NOTIFICATION_MAIL', 'false');
    const { contentId } = await submitPost();
    const before = (await outbox()).length;
    const { contentId: second } = await submitPost();
    expect((await outbox()).length).toBe(before);
    for (const target of [contentId, second])
      expect(
        (await h.query(`select 1 from notifications where target_id = $1`, [target])).length,
      ).toBeGreaterThan(0);
    await runSweep();
    expect(smtp.messages).toHaveLength(0);
  });

  it('with no mail server set up nothing is queued (the bell is all there is), and nothing waits for ever', async () => {
    mailOff();
    const before = (await outbox()).length;
    const { contentId } = await submitPost();
    expect((await outbox()).length).toBe(before);
    expect(
      (await h.query(`select 1 from notifications where target_id = $1`, [contentId])).length,
    ).toBeGreaterThan(0);
  });

  it('a mail server that is down is retried with back-off, then sends; the notification is untouched', async () => {
    const { contentId } = await submitPost();
    const [row] = await outbox(`event_type = 'content.submitted' and status = 'pending'`);
    mailOn(1); // nothing listens on port 1: connection refused
    mail.transportOptions = { smtp: { timeoutMs: 1_000 } };
    await runSweep();
    const first = (await outbox(`id = '${row.id}'`))[0];
    expect(first.status).toBe('pending');
    expect(first.attempts).toBe(1);
    expect(first.last_error).toBeTruthy();
    expect(first.last_error).not.toContain(SMTP_PASSWORD);
    // Not due again before the back-off passes.
    await runSweep(new Date(Date.now() + 30_000));
    expect((await outbox(`id = '${row.id}'`))[0].attempts).toBe(1);

    mailOn();
    await runSweep(new Date(Date.now() + 2 * MINUTE));
    const settled = (await outbox(`id = '${row.id}'`))[0];
    expect(settled.status).toBe('sent');
    expect(settled.attempts).toBe(2);
    expect(smtp.messages.filter((m) => m.raw.includes('waiting for your approval'))).toHaveLength(
      1,
    );
    expect(
      (await h.query(`select read_at from notifications where id = $1`, [row.notification_id]))[0]
        .read_at,
    ).toBeNull();
    expect(contentId).toBeTruthy();
  });

  it('after five failed attempts the mail is marked failed and is not tried again', async () => {
    await submitPost();
    const [row] = await outbox(`event_type = 'content.submitted' and status = 'pending'`);
    mailOn(1);
    mail.transportOptions = { smtp: { timeoutMs: 500 } };
    let at = Date.now();
    for (let i = 0; i < 6; i++) {
      at += 20 * MINUTE;
      await runSweep(new Date(at));
    }
    const final = (await outbox(`id = '${row.id}'`))[0];
    expect(final.status).toBe('failed');
    expect(final.attempts).toBe(5);
    mailOn();
    await runSweep(new Date(at + 60 * MINUTE));
    expect(smtp.messages).toHaveLength(0);
  });

  it('a person who left before the mail was sent gets nothing, and the row says why', async () => {
    await submitPost();
    const [row] = await outbox(`event_type = 'content.submitted' and status = 'pending'`);
    await h.query(`update users set status = 'disabled' where id = $1`, [row.recipient_user_id]);
    try {
      await runSweep();
    } finally {
      await h.query(`update users set status = 'active' where id = $1`, [row.recipient_user_id]);
    }
    expect(smtp.messages).toHaveLength(0);
    const settled = (await outbox(`id = '${row.id}'`))[0];
    expect(settled.status).toBe('failed');
    expect(settled.last_error).toContain('no longer an active member');
  });

  it('an incident is not mailed twice: it alerts through the alert channels, not through this outbox', async () => {
    await h.persona('exec', [{ role: 'company_executive', companyId: companyA, groupId }]);
    const before = await outbox(`event_type like 'incident.%'`);
    const opened = await send('POST', '/api/incidents', 'exec', {
      companyId: companyA,
      title: 'A page was hacked',
      severity: 'high',
    });
    expect(opened.status).toBe(201);
    expect(await outbox(`event_type like 'incident.%'`)).toHaveLength(before.length);
  });
});
