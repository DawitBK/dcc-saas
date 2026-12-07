// Usage: ENGINE_ORG_ID=<org id> POSTIZ_VERIFY_CHANNEL_ID=<practice channel id> node scripts/verify/engine-ai-tools-live-write.mjs   (development engine and the practice channel only: makes one draft and deletes it)
// Second live check of the engine's AI-agent tools (heavier schemas, a real draft made and deleted) on the zod 4 image.
import { execFileSync } from 'node:child_process';

const key = execFileSync(
  'docker',
  [
    'exec',
    'dcc-engine-postiz-postgres-1',
    'sh',
    '-c',
    `psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select \\"apiKey\\" from \\"Organization\\" where id='${process.env.ENGINE_ORG_ID}'"`,
  ],
  { encoding: 'utf8' },
).trim();
const CH = process.env.POSTIZ_VERIFY_CHANNEL_ID;
let id = 0;

async function call(name, args) {
  const res = await fetch(process.env.ENGINE_MCP_URL ?? 'http://localhost:4007/api/mcp', {
    method: 'POST',
    signal: AbortSignal.timeout(30000),
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: ++id,
      method: 'tools/call',
      params: { name, arguments: args },
    }),
  });
  const t = await res.text();
  const d = t.split('\n').find((l) => l.startsWith('data:'));
  const j = JSON.parse(d ? d.slice(5) : t);
  return {
    j,
    text: (j.result?.content ?? []).map((c) => c.text).join(''),
    err: j.result?.isError === true || !!j.error,
  };
}

let pass = 0,
  fail = 0;
// Prints the check's own name and PASS or FAIL only: never anything that came back from the engine.
const check = (ok, n) => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}`);
};
const short = (s) => String(s).slice(0, 110).replace(/\s+/g, ' ');

let r = await call('integrationSchema', { isPremium: false, platform: 'practice' });
check(!r.err && r.text.length > 2, 'integrationSchema (practice) answers', short(r.text));
r = await call('integrationSchema', { isPremium: false, platform: 'x' });
check(
  !r.err && /rules|maxLength|properties|settings|functions|output/i.test(r.text),
  'integrationSchema (x) answers with rules or settings',
  short(r.text),
);
r = await call('integrationSchema', { isPremium: 'yes', platform: 'x' });
check(r.err, 'integrationSchema refuses a wrong type', short(r.text));

r = await call('integrationSchedulePostTool', {
  socialPost: [
    {
      integrationId: CH,
      type: 'bogus',
      date: '2026-12-20T10:00:00Z',
      postsAndComments: [{ content: '<p>x</p>', attachments: [] }],
      settings: [],
    },
  ],
});
check(r.err, 'integrationSchedulePostTool refuses a bad post type (nested schema)', short(r.text));

r = await call('integrationSchedulePostTool', {
  socialPost: [
    {
      integrationId: CH,
      isPremium: false,
      type: 'draft',
      date: '2026-12-20T10:00:00Z',
      shortLink: false,
      postsAndComments: [{ content: '<p>tool check, draft, deleted at once</p>', attachments: [] }],
      settings: [],
    },
  ],
});
check(!r.err, 'integrationSchedulePostTool makes a draft through the nested schema');

const win = { startDate: '2026-12-19T00:00:00Z', endDate: '2026-12-21T00:00:00Z' };
let p = await call('postsListTool', win);
let posts = [];
try {
  posts = JSON.parse(p.text).output.posts;
} catch {
  /* reported below */
}
const mine = posts.find((x) => /tool check, draft/.test(x.content ?? ''));
check(!!mine, 'postsListTool finds the draft', mine?.id);
if (mine) {
  const s = await call('postSettingsTool', {
    id: mine.id,
    settings: [{ key: 'who_can_reply_post', value: 'everyone' }],
  });
  check(!s.err, 'postSettingsTool changes a setting on it', short(s.text));
  const s2 = await call('postSettingsTool', { id: mine.id, settings: [{ value: 'x' }] });
  check(s2.err, 'postSettingsTool refuses a setting without a key', short(s2.text));
  const d = await call('deletePostTool', { id: mine.id });
  check(!d.err, 'deletePostTool removes it', short(d.text));
  p = await call('postsListTool', win);
  check(!/tool check, draft/.test(p.text), 'the draft is gone');
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
