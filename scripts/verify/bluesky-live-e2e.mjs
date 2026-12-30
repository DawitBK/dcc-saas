/**
 * Live-network proof of the publishing path against a REAL Postiz and a REAL Bluesky account (development only).
 *
 * It sends ONE short, clearly labelled test post to the connected Bluesky account through the whole governed
 * path (creator drafts, a different person approves, the publisher publishes), presses "Check with the engine",
 * reads the account's own public feed to see that the post is really there, and then takes the post down again through DCC
 * (the engine deletes it from the account) and checks that it is gone. It posts publicly, so it refuses to run without an explicit opt-in:
 *
 *   I_UNDERSTAND_THIS_POSTS_PUBLICLY=bluesky BLUESKY_HANDLE=<account>.bsky.social \
 *   POSTIZ_VERIFY_CHANNEL_ID=<the Bluesky channel id in the engine> node scripts/verify/bluesky-live-e2e.mjs
 *   (optional: POSTIZ_API_KEY and POSTIZ_BASE_URL also check that the engine reads the post's replies without a problem)
 *
 * Needs (all on this computer): the dev database container with the practice people (`qa.<role>@example.test`),
 * the DCC backend running with ENGINE_PROVIDER=postiz against the engine, and that Bluesky channel connected
 * in the engine. Optional: API (default http://localhost:7716), WEB_ORIGIN (default http://localhost:7717),
 * COMPANY_SLUG (default demo-company-a), DCC_DEV_DB_CONTAINER.
 * It never prints a session value or a key. It writes records into the development database only.
 */
import { execSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';

if (process.env.I_UNDERSTAND_THIS_POSTS_PUBLICLY !== 'bluesky') {
  console.error(
    'Refused: this sends a real post to a real Bluesky account. Set I_UNDERSTAND_THIS_POSTS_PUBLICLY=bluesky to run it.',
  );
  process.exit(2);
}
const API = process.env.API || 'http://localhost:7716';
const ORIGIN = process.env.WEB_ORIGIN || 'http://localhost:7717';
const CONTAINER = process.env.DCC_DEV_DB_CONTAINER || 'dcc-dev-postgres-1';
const SLUG = process.env.COMPANY_SLUG || 'demo-company-a';
const CHANNEL = process.env.POSTIZ_VERIFY_CHANNEL_ID;
const HANDLE = process.env.BLUESKY_HANDLE;
if (!CHANNEL || !HANDLE) {
  console.error('Set POSTIZ_VERIFY_CHANNEL_ID and BLUESKY_HANDLE (see the header of this file).');
  process.exit(2);
}

const sql = (query) =>
  execSync(
    `docker exec ${CONTAINER} psql -U postgres -d dcc_dev -At -c "${query.replaceAll('"', '\\"')}"`,
    { encoding: 'utf8' },
  ).trim();
const userId = (role) => sql(`select id from users where email='qa.${role}@example.test'`);
const session = (role) => {
  const token = randomBytes(32).toString('base64url');
  const hash = createHash('sha256').update(token).digest('hex');
  sql(
    `insert into sessions (id_hash, user_id, expires_at, authenticated_at) select '${hash}', id, now() + interval '2 hours', now() from users where email='qa.${role}@example.test'`,
  );
  return token;
};
const cookies = {};
const as = (role) => (cookies[role] ??= `dcc_sid=${session(role)}`);

const call = async (role, method, path, body) => {
  const response = await fetch(API + '/api' + path, {
    method,
    headers: {
      cookie: as(role),
      origin: ORIGIN,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { raw: text.slice(0, 200) };
  }
  return { status: response.status, json };
};

const results = [];
const step = async (name, run) => {
  try {
    const detail = await run();
    results.push({ name, ok: true });
    console.log(`PASS  ${name}${detail ? `: ${detail}` : ''}`);
    return true;
  } catch (error) {
    results.push({ name, ok: false });
    console.log(`FAIL  ${name}: ${error.message}`);
    return false;
  }
};
const expect = (cond, message) => {
  if (!cond) throw new Error(message);
};
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (find, seconds) => {
  const end = Date.now() + seconds * 1000;
  for (;;) {
    const found = await find();
    if (found) return found;
    if (Date.now() > end) return null;
    await wait(3000);
  }
};
/** The account's own public feed, read from Bluesky itself (no login, read-only). */
const feed = async () => {
  const url = `https://public.api.bsky.app/xrpc/app.bsky.feed.getAuthorFeed?actor=${encodeURIComponent(HANDLE)}&limit=15`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Bluesky answered ${response.status}`);
  return (await response.json()).feed ?? [];
};
const onBluesky = async (text) => (await feed()).find((item) => item.post?.record?.text === text);

const text = `DCC live-network check ${new Date().toISOString().slice(0, 16)}Z ${randomBytes(3).toString('hex')}. A test of the publishing path; this post is removed again within minutes.`;
let companyId;
let accountId;
let publication;
let removed = false;

await step('Bluesky answers and the account feed can be read', async () => {
  return `${(await feed()).length} post(s) in the feed`;
});

await step('DCC sees the Bluesky channel as a governed channel', async () => {
  companyId = sql(`select id from companies where slug='${SLUG}'`);
  expect(companyId, `no company with slug ${SLUG}`);
  const channels = await call('company_admin', 'GET', '/engine/channels');
  expect(channels.status === 200, `channels answered ${channels.status}`);
  const channel = channels.json.find((c) => c.engineChannelId === CHANNEL);
  expect(channel, 'the channel is not in the engine list');
  expect(channel.platform === 'bluesky', `the channel counts as ${channel.platform}, not bluesky`);
  return `${channel.name} counts as ${channel.platform}`;
});

await step('a company administrator has an account linked to the channel', async () => {
  const existing = await call('company_admin', 'GET', '/social-accounts');
  expect(existing.status === 200, `account list answered ${existing.status}`);
  const held = existing.json.find(
    (a) => a.engineChannelId === CHANNEL && a.companyId === companyId,
  );
  if (held) {
    accountId = held.id;
    return `reusing ${held.displayName}`;
  }
  const created = await call('company_admin', 'POST', '/social-accounts', {
    companyId,
    platform: 'bluesky',
    displayName: `Bluesky ${HANDLE}`,
    handle: `@${HANDLE}`,
    ownerUserId: userId('publisher'),
  });
  expect(
    created.status === 201 || created.status === 200,
    `register refused (${created.status}): ${JSON.stringify(created.json)}`,
  );
  accountId = created.json.id;
  const linked = await call(
    'company_admin',
    'PATCH',
    `/social-accounts/${accountId}/engine-channel`,
    { engineChannelId: CHANNEL },
  );
  expect(linked.status < 300, `link refused (${linked.status}): ${JSON.stringify(linked.json)}`);
  return `registered ${created.json.displayName}`;
});

await step('creator drafts, a different person approves, the publisher publishes now', async () => {
  const draft = await call('content_creator', 'POST', '/content-items', {
    companyId,
    body: text,
    targetAccountIds: [accountId],
  });
  expect(
    draft.status === 201 || draft.status === 200,
    `draft refused (${draft.status}): ${JSON.stringify(draft.json)}`,
  );
  const submitted = await call('content_creator', 'POST', `/content-items/${draft.json.id}/submit`);
  expect(
    submitted.status < 300,
    `submit refused (${submitted.status}): ${JSON.stringify(submitted.json)}`,
  );
  const approved = await call(
    'company_marketing_manager',
    'POST',
    `/approval-requests/${submitted.json.id}/approve`,
    {},
  );
  expect(
    approved.status < 300,
    `approve refused (${approved.status}): ${JSON.stringify(approved.json)}`,
  );
  const published = await call('publisher', 'POST', `/content-items/${draft.json.id}/publish`, {
    socialAccountId: accountId,
  });
  expect(
    published.status < 300,
    `publish refused (${published.status}): ${JSON.stringify(published.json)}`,
  );
  publication = published.json;
  return `publication ${publication.status}, engine reference ${publication.engineOperationId}`;
});

await step('Check with the engine: the publisher presses it right after publishing', async () => {
  const answer = await call('publisher', 'POST', '/publications/reconcile');
  expect(
    answer.status < 300,
    `reconcile answered ${answer.status}: ${JSON.stringify(answer.json)}`,
  );
  const r = answer.json;
  return `checked ${r.checked}, published ${r.published}, failed ${r.failed}, still waiting ${r.stillWaiting}`;
});

await step(
  'the publication record says published, from the engine, not a practice post',
  async () => {
    const done = await until(async () => {
      const list = await call('publisher', 'GET', `/publications?companyId=${companyId}`);
      const rows = Array.isArray(list.json) ? list.json : (list.json?.items ?? []);
      const row = rows.find((p) => p.id === publication.id);
      return row && (row.status === 'published' || row.status === 'failed') ? row : null;
    }, 180);
    expect(done, 'the publication did not settle within 180 seconds');
    expect(done.status === 'published', `the publication is ${done.status}: ${done.error ?? ''}`);
    expect(done.practice === false, 'the record is flagged as a practice post');
    return `${done.status}, engine reference ${done.engineOperationId}`;
  },
);

await step('the post is really on Bluesky (read from the account feed)', async () => {
  const item = await until(() => onBluesky(text), 90);
  expect(item, 'the post is not in the account feed after 90 seconds');
  return item.post.uri;
});

if (process.env.POSTIZ_API_KEY) {
  await step(
    'the engine reads the replies under the live post on Bluesky without a problem',
    async () => {
      const base = process.env.POSTIZ_BASE_URL || 'http://localhost:4007';
      const from = new Date(Date.now() - 2 * 24 * 3600 * 1000).toISOString();
      const to = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
      const response = await fetch(
        `${base}/api/public/v1/inbox?from=${from}&to=${to}&integration=${CHANNEL}`,
        { headers: { Authorization: process.env.POSTIZ_API_KEY } },
      );
      expect(response.status === 200, `the engine inbox answered ${response.status}`);
      const body = await response.json();
      expect(
        Array.isArray(body.problems) && body.problems.length === 0,
        `the engine reported problems: ${JSON.stringify(body.problems)}`,
      );
      return `${body.messages.length} replies from other people; no problem reported (the post's thread was read as the signed-in account)`;
    },
  );
}

await step(
  'taking the post down through DCC deletes it on Bluesky, and the record stays',
  async () => {
    const response = await call(
      'company_marketing_manager',
      'POST',
      `/publications/${publication.id}/remove`,
      { reason: 'The live-network test post is removed again.' },
    );
    expect(
      response.status === 200,
      `remove answered ${response.status}: ${JSON.stringify(response.json)}`,
    );
    expect(response.json.status === 'removed', `status is ${response.json.status}`);
    removed = true;
    const gone = await until(async () => ((await onBluesky(text)) ? null : true), 90);
    expect(gone, 'the post is still in the account feed after 90 seconds');
    return 'removed on Bluesky, recorded as removed in DCC';
  },
);

if (!removed && publication) {
  const item = await onBluesky(text).catch(() => null);
  console.log(
    `\nThe test post may still be on Bluesky. Delete it in the Bluesky app${item ? `: https://bsky.app/profile/${HANDLE}/post/${item.post.uri.split('/').pop()}` : ''} (DCC publication ${publication.id}).`,
  );
}
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
process.exitCode = failed ? 1 : 0;
