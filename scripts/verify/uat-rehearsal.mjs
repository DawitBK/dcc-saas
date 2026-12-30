/**
 * Rehearses docs/testing/UAT-SCRIPTS.md through the API, one sample person per role: every "must" has to work and every "must not" has to be
 * refused, then the nine-step scenario. It is a check BEFORE the acceptance test, never the acceptance test: people sign that (D-28).
 *
 *   node scripts/run-with-env.mjs .env node scripts/verify/uat-rehearsal.mjs [report.json]
 *
 * Practice copies only. Needs a running backend and the sample data (scripts/demo/seed-sample-data.mjs). It refuses to run when the engine is
 * not the fake one, so nothing it publishes can reach a network. It adds companies, posts, incidents and freezes named "UAT rehearsal".
 */
import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import pg from 'pg';

const base = `${process.env.DCC_API_INTERNAL_URL}/api`;
const origin = process.env.DCC_WEB_ORIGIN;
const url = process.env.DCC_MIGRATE_DATABASE_URL;
const environment = process.env.DCC_ENVIRONMENT ?? process.env.NODE_ENV ?? 'development';
if (environment !== 'development' || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname)) {
  console.error('Refused: this rehearsal runs on a local development copy only.');
  process.exit(1);
}
const db = new pg.Client({ connectionString: url });
await db.connect();

const A = 'examplecorp-coffee';
const B = 'examplecorp-equipment';
const PEOPLE = {
  group_admin: 'group.admin',
  group_cto: 'group.cto',
  security_admin: 'group.security',
  group_marketing: 'group.marketing',
  auditor: 'group.auditor',
  company_admin: `${A}.admin`,
  company_executive: `${A}.executive`,
  company_marketing_manager: `${A}.manager`,
  content_creator: `${A}.creator`,
  content_reviewer: `${A}.reviewer`,
  publisher: `${A}.publisher`,
  other_company_admin: `${B}.admin`,
};
const ROLES = Object.keys(PEOPLE).filter((role) => role !== 'other_company_admin');
const cookies = {};
const userIds = {};
for (const [role, local] of Object.entries(PEOPLE)) {
  const found = await db.query('select id from users where email = $1', [
    `${local}@sample.dcc.example`,
  ]);
  if (!found.rows[0]) {
    console.error(`No sample person ${local}. Load the sample data first.`);
    process.exit(1);
  }
  userIds[role] = found.rows[0].id;
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `insert into sessions (id_hash, user_id, expires_at) values ($1, $2, now() + interval '1 hour')`,
    [createHash('sha256').update(token).digest('hex'), userIds[role]],
  );
  cookies[role] = `dcc_sid=${token}`;
}

async function call(role, method, path, body) {
  for (;;) {
    const response = await fetch(base + path, {
      method,
      body: body === undefined ? undefined : JSON.stringify(body),
      headers: {
        cookie: cookies[role],
        origin,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
    });
    if (response.status === 429) {
      await new Promise((done) => setTimeout(done, 15_000)); // the API allows 300 calls a minute
      continue;
    }
    const text = await response.text();
    let data = text;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // the CSV export is not JSON
    }
    return { status: response.status, data, message: data?.message ?? '' };
  }
}
async function must(role, method, path, body) {
  const answer = await call(role, method, path, body);
  if (answer.status >= 300)
    throw new Error(`set-up: ${method} ${path} as ${role}: ${answer.status} ${answer.message}`);
  return answer.data;
}

const engine = await must('group_admin', 'GET', '/engine/status');
if (engine.provider !== 'fake') {
  console.error(`Refused: the engine is "${engine.provider}", not the fake one.`);
  process.exit(1);
}

const results = [];
/** `expected`: "allowed" (2xx), or the refusals that count: 403 = not this role, 404 = another company's record. */
function record(section, role, what, expected, answer) {
  const allowed = answer.status < 300;
  const pass = expected === 'allowed' ? allowed : expected.includes(answer.status);
  // "Cross-origin request refused" is answered before the rule is looked at, so it never proves one.
  const real = !/cross-origin/i.test(answer.message);
  results.push({
    section,
    role,
    what,
    expected: expected === 'allowed' ? 'allowed' : 'refused',
    status: answer.status,
    message: answer.message,
    pass: pass && real,
  });
}
async function eachRole(what, allowedRoles, action, section = 'roles') {
  for (const role of ROLES) {
    const answer = await action(role);
    record(section, role, what, allowedRoles.includes(role) ? 'allowed' : [403], answer);
  }
}

const stamp = Date.now().toString(36);
const companies = await must('group_admin', 'GET', '/companies');
const companyA = companies.find((c) => c.slug === A);
const companyB = companies.find((c) => c.slug === B);
const accounts = await must('group_admin', 'GET', '/social-accounts');
const accountA = accounts.find((a) => a.companyId === companyA.id && a.platform === 'facebook');
const accountB = accounts.find((a) => a.companyId === companyB.id);
const routine = (await must('group_admin', 'GET', '/content-categories')).find(
  (c) => c.key === 'routine',
);

// Who may decide depends on the kind of content: the rule of a category can name its roles. Each decider gets a category they may decide.
const policies = (await must('group_admin', 'GET', '/approval-policies')).filter(
  (p) => p.companyId === companyA.id && p.categoryId,
);
const categoryFor = (role) =>
  policies.find((p) => p.approverRoles.length > 0 && p.approverRoles.includes(role))?.categoryId ??
  routine.id;

let n = 0;
const draft = async (role = 'content_creator', categoryId = routine.id) =>
  must(role, 'POST', '/content-items', {
    companyId: companyA.id,
    body: `UAT rehearsal ${stamp} ${(n += 1)}`,
    targetAccountIds: [accountA.id],
    categoryId,
  });
const submitted = async (decider) => {
  const item = await draft('content_creator', decider ? categoryFor(decider) : routine.id);
  const request = await must('content_creator', 'POST', `/content-items/${item.id}/submit`);
  return { item, request };
};
const approved = async () => {
  const { item, request } = await submitted();
  await must('company_marketing_manager', 'POST', `/approval-requests/${request.id}/approve`, {});
  return item;
};
const publishBody = { socialAccountId: accountA.id };

const GROUP_READERS = ['group_admin', 'group_cto', 'security_admin', 'group_marketing'];
const PEOPLE_READERS = [
  ...GROUP_READERS,
  'company_admin',
  'company_executive',
  'company_marketing_manager',
];
const SECURITY = ['group_cto', 'security_admin'];

// Reading
await eachRole('See companies', ROLES, (r) => call(r, 'GET', '/companies'));
await eachRole('See social accounts', ROLES, (r) => call(r, 'GET', '/social-accounts'));
await eachRole(
  'See content',
  ROLES.filter((r) => r !== 'auditor'),
  (r) => call(r, 'GET', '/content-items'),
);
await eachRole('See people', PEOPLE_READERS, (r) => call(r, 'GET', '/users'));
await eachRole('Read reports', [...PEOPLE_READERS, 'auditor'], (r) =>
  call(r, 'GET', '/reports/overview'),
);
await eachRole('Read incidents', PEOPLE_READERS, (r) => call(r, 'GET', '/incidents'));
await eachRole('Read the audit trail', [...SECURITY, 'auditor'], (r) => call(r, 'GET', '/audit'));
await eachRole('Export the audit trail', [...SECURITY, 'auditor'], (r) =>
  call(r, 'GET', '/audit/export'),
);
await eachRole('Verify the audit chain', [...SECURITY, 'auditor'], (r) =>
  call(r, 'GET', '/audit/verify'),
);

// Changing the registry, people and roles
await eachRole('Create a company', ['group_admin'], (r) =>
  call(r, 'POST', '/companies', {
    name: `UAT rehearsal ${stamp}`,
    slug: `uat-${stamp}-${r.replaceAll('_', '-')}`.slice(0, 60),
  }),
);
await eachRole('Create a brand', ['group_admin', 'company_admin'], (r) =>
  call(r, 'POST', `/companies/${companyA.id}/brands`, {
    name: `UAT rehearsal ${stamp}`,
    slug: `uat-${stamp}-${r.replaceAll('_', '-')}`.slice(0, 60),
  }),
);
await eachRole('Register a social account', ['group_admin', 'company_admin'], (r) =>
  call(r, 'POST', '/social-accounts', {
    companyId: companyA.id,
    platform: 'telegram',
    displayName: `UAT rehearsal ${stamp}`,
    handle: `@uat_${stamp}_${ROLES.indexOf(r)}`,
    ownerUserId: userIds.company_marketing_manager,
  }),
);
await eachRole('Give a company role', ['group_admin', 'company_admin'], async (r) => {
  const answer = await call(r, 'POST', '/memberships', {
    userId: userIds.content_reviewer,
    role: 'publisher',
    companyId: companyA.id,
  });
  if (answer.status < 300) await call(r, 'DELETE', `/memberships/${answer.data.id}`);
  return answer;
});
await eachRole('Give a group role', ['group_admin'], async (r) => {
  const answer = await call(r, 'POST', '/memberships', {
    userId: userIds.content_reviewer,
    role: 'auditor',
  });
  if (answer.status < 300) await call(r, 'DELETE', `/memberships/${answer.data.id}`);
  return answer;
});
await eachRole('Give yourself a role', [], (r) =>
  call(r, 'POST', '/memberships', {
    userId: userIds[r],
    role: 'publisher',
    companyId: companyA.id,
  }),
);
await eachRole('Sign a person out everywhere', SECURITY, (r) =>
  call(r, 'POST', `/users/${userIds.other_company_admin}/end-sessions`, {}),
);

// Content and approval
await eachRole('Create content', ['company_marketing_manager', 'content_creator'], (r) =>
  call(r, 'POST', '/content-items', {
    companyId: companyA.id,
    body: `UAT rehearsal ${stamp} by ${r}`,
    targetAccountIds: [accountA.id],
    categoryId: routine.id,
  }),
);
await eachRole('Submit content', ['company_marketing_manager', 'content_creator'], async (r) => {
  const item = await draft(r === 'company_marketing_manager' ? r : 'content_creator');
  return call(r, 'POST', `/content-items/${item.id}/submit`);
});
const DECIDERS = ['group_marketing', 'company_executive', 'company_marketing_manager'];
await eachRole('Comment on a submitted item', [...DECIDERS, 'content_reviewer'], async (r) =>
  call(r, 'POST', `/approval-requests/${(await submitted()).request.id}/review`, {
    comment: 'Please change the date.',
  }),
);
await eachRole('Approve', DECIDERS, async (r) =>
  call(r, 'POST', `/approval-requests/${(await submitted(r)).request.id}/approve`, {}),
);
await eachRole('Reject', DECIDERS, async (r) =>
  call(r, 'POST', `/approval-requests/${(await submitted(r)).request.id}/reject`, {
    comment: 'Not this time.',
  }),
);
const PUBLISHERS = ['company_executive', 'company_marketing_manager', 'publisher'];
await eachRole('Publish an approved item', PUBLISHERS, async (r) =>
  call(r, 'POST', `/content-items/${(await approved()).id}/publish`, publishBody),
);
await eachRole('Publish a draft', [], async (r) =>
  call(r, 'POST', `/content-items/${(await draft()).id}/publish`, publishBody),
);
{
  const item = await draft('company_marketing_manager');
  const request = await must(
    'company_marketing_manager',
    'POST',
    `/content-items/${item.id}/submit`,
  );
  const own = await call(
    'company_marketing_manager',
    'POST',
    `/approval-requests/${request.id}/approve`,
    {},
  );
  record('roles', 'company_marketing_manager', 'Approve an item they wrote', [403], own);
}

// Freezes and incidents
const FREEZERS = ['group_admin', ...SECURITY, 'company_admin', 'company_executive'];
await eachRole('Freeze the company and lift it', FREEZERS, async (r) => {
  const answer = await call(r, 'POST', '/publishing-freezes', {
    companyId: companyA.id,
    reason: `UAT rehearsal ${stamp}`,
  });
  if (answer.status >= 300) return answer;
  return call(r, 'DELETE', `/publishing-freezes/${answer.data.id}`);
});
const RESPONDERS = [...SECURITY, 'company_executive'];
await eachRole('Open and resolve an incident', RESPONDERS, async (r) => {
  const answer = await call(r, 'POST', '/incidents', {
    companyId: companyA.id,
    title: `UAT rehearsal ${stamp}`,
    severity: 'low',
  });
  if (answer.status >= 300) return answer;
  return call(r, 'PATCH', `/incidents/${answer.data.id}`, { status: 'resolved' });
});

// Walls: a person of company A tries the same on company B
const itemsB = (await must('group_admin', 'GET', '/content-items')).filter(
  (i) => i.companyId === companyB.id,
);
const walls = 'walls';
for (const role of ROLES.filter((r) => PEOPLE[r].startsWith(A))) {
  const see = await call(role, 'GET', `/content-items/${itemsB[0].id}`);
  record(walls, role, 'Open a post of company B', [404], see);
  for (const list of ['/companies', '/social-accounts', '/content-items', '/publications']) {
    const rows = await call(role, 'GET', list);
    const foreign = (rows.data ?? []).filter(
      (row) => (list === '/companies' ? row.id : row.companyId) !== companyA.id,
    );
    record(walls, role, `No row of another company in ${list}`, 'allowed', {
      status: foreign.length ? 599 : rows.status,
      message: foreign.length ? `${foreign.length} foreign rows` : '',
    });
  }
}
record(
  walls,
  'company_admin',
  'Freeze company B',
  [404],
  await call('company_admin', 'POST', '/publishing-freezes', { companyId: companyB.id }),
);
record(
  walls,
  'company_admin',
  'Give a role in company B',
  [404],
  await call('company_admin', 'POST', '/memberships', {
    userId: userIds.content_reviewer,
    role: 'publisher',
    companyId: companyB.id,
  }),
);
record(
  walls,
  'content_creator',
  'Write for an account of company B',
  [400, 403, 404],
  await call('content_creator', 'POST', '/content-items', {
    companyId: companyA.id,
    body: `UAT rehearsal ${stamp}`,
    targetAccountIds: [accountB.id],
    categoryId: routine.id,
  }),
);
record(
  walls,
  'company_executive',
  'Open an incident in company B',
  [404],
  await call('company_executive', 'POST', '/incidents', {
    companyId: companyB.id,
    title: `UAT rehearsal ${stamp}`,
  }),
);

// The scenario for everyone together
const S = 'scenario';
const step = (role, what, expected, answer) => record(S, role, what, expected, answer);
const story = await call('content_creator', 'POST', '/content-items', {
  companyId: companyA.id,
  body: `UAT rehearsal scenario ${stamp}: open day on 4 January.`,
  targetAccountIds: [accountA.id],
  categoryId: routine.id,
});
const first = await call('content_creator', 'POST', `/content-items/${story.data.id}/submit`);
step('content_creator', '1. Drafts a post and submits it', 'allowed', first);
step(
  'content_reviewer',
  '2. Comments "change the date"',
  'allowed',
  await call('content_reviewer', 'POST', `/approval-requests/${first.data.id}/review`, {
    comment: 'Change the date.',
  }),
);
await must('content_creator', 'PATCH', `/content-items/${story.data.id}`, {
  body: `UAT rehearsal scenario ${stamp}: open day on 5 January.`,
});
const second = await call('content_creator', 'POST', `/content-items/${story.data.id}/submit`);
step('content_creator', '3. Edits (a new version) and submits again', 'allowed', second);
step(
  'content_creator',
  '4a. Tries to approve their own post',
  [403],
  await call('content_creator', 'POST', `/approval-requests/${second.data.id}/approve`, {}),
);
step(
  'company_marketing_manager',
  '4b. Approves',
  'allowed',
  await call(
    'company_marketing_manager',
    'POST',
    `/approval-requests/${second.data.id}/approve`,
    {},
  ),
);
const sent = await call(
  'publisher',
  'POST',
  `/content-items/${story.data.id}/publish`,
  publishBody,
);
step('publisher', '5. Publishes (practice)', 'allowed', sent);
const next = await approved();
const freeze = await call('company_admin', 'POST', '/publishing-freezes', {
  companyId: companyA.id,
  reason: `UAT rehearsal scenario ${stamp}`,
});
step('company_admin', '6a. Freezes the company', 'allowed', freeze);
step(
  'publisher',
  '6b. Tries a second approved post while frozen',
  [403, 409],
  await call('publisher', 'POST', `/content-items/${next.id}/publish`, publishBody),
);
step(
  'company_admin',
  '7a. Lifts the freeze',
  'allowed',
  await call('company_admin', 'DELETE', `/publishing-freezes/${freeze.data.id}`),
);
step(
  'publisher',
  '7b. The post goes out',
  'allowed',
  await call('publisher', 'POST', `/content-items/${next.id}/publish`, publishBody),
);
const trail = await must(
  'group_cto',
  'GET',
  `/audit?targetType=content_item&targetId=${story.data.id}&limit=100`,
);
const seen = new Set((Array.isArray(trail) ? trail : (trail.items ?? [])).map((e) => e.action));
const wanted = ['content.drafted', 'content.submitted', 'content.approved'];
const missing = wanted.filter((action) => !seen.has(action));
step('group_cto', '8a. Finds the steps in the audit trail', 'allowed', {
  status: missing.length ? 599 : 200,
  message: missing.length ? `missing ${missing.join(', ')}; seen ${[...seen].join(', ')}` : '',
});
step(
  'group_cto',
  '8b. The audit chain verifies',
  'allowed',
  await call('group_cto', 'GET', '/audit/verify'),
);
{
  // End-sessions above signed this person out on purpose, so they get a new ticket here.
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `insert into sessions (id_hash, user_id, expires_at) values ($1, $2, now() + interval '1 hour')`,
    [createHash('sha256').update(token).digest('hex'), userIds.other_company_admin],
  );
  cookies.other_company_admin = `dcc_sid=${token}`;
  step(
    'other_company_admin',
    '9. Looks for the post by its address',
    [404],
    await call('other_company_admin', 'GET', `/content-items/${story.data.id}`),
  );
}

await db.query(`delete from sessions where id_hash = any($1)`, [
  Object.values(cookies).map((c) => createHash('sha256').update(c.slice(8)).digest('hex')),
]);
await db.end();
const failed = results.filter((r) => !r.pass);
for (const section of ['roles', walls, S]) {
  const rows = results.filter((r) => r.section === section);
  console.log(`${section}: ${rows.filter((r) => r.pass).length} of ${rows.length} as expected`);
}
for (const f of failed)
  console.log(
    `FAIL [${f.section}] ${f.role}: ${f.what}; expected ${f.expected}, got ${f.status} ${f.message}`,
  );
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(results, null, 2));
process.exitCode = failed.length ? 1 : 0;
