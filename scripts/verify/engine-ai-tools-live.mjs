// Usage: ENGINE_ORG_ID=<the engine organization id> node scripts/verify/engine-ai-tools-live.mjs   (development engine only; reads the organization's API key from the engine database, never prints it; read-only calls)
// Live check of the engine's AI-agent tools through its own MCP endpoint (the same tool objects the chat agent uses), on the zod 4 image.
// Reads the dev organization's API key from the engine database; never prints it.
import { execFileSync } from 'node:child_process';

const URL_ = process.env.ENGINE_MCP_URL ?? 'http://localhost:4007/api/mcp';
const ORG = process.env.ENGINE_ORG_ID;
const key = execFileSync(
  'docker',
  [
    'exec',
    'dcc-engine-postiz-postgres-1',
    'sh',
    '-c',
    `psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Atc "select \\"apiKey\\" from \\"Organization\\" where id='${ORG}'"`,
  ],
  { encoding: 'utf8' },
).trim();
if (!key) throw new Error('no api key');

let id = 0;
async function rpc(method, params, token = key) {
  const res = await fetch(URL_, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
  });
  const text = await res.text();
  const dataLine = text.split('\n').find((l) => l.startsWith('data:'));
  const body = dataLine ? dataLine.slice(5).trim() : text;
  try {
    return { status: res.status, json: JSON.parse(body) };
  } catch {
    return { status: res.status, raw: text.slice(0, 200) };
  }
}

let pass = 0,
  fail = 0;
// Prints the check's own name and PASS or FAIL only: never anything that came back from the engine.
const check = (ok, name) => {
  ok ? pass++ : fail++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
};
const toolText = (r) => (r.json?.result?.content ?? []).map((c) => c.text).join('');

// 0 authorization
const noauth = await rpc('tools/list', {}, 'not-a-key');
check(noauth.status === 401, 'a wrong key is refused', String(noauth.status));

// 1 the tool list and every schema converted to JSON schema
await rpc('initialize', {
  protocolVersion: '2025-03-26',
  capabilities: {},
  clientInfo: { name: 'tools-check', version: '1' },
});
const list = await rpc('tools/list', {});
const tools = list.json?.result?.tools ?? [];
check(tools.length >= 18, 'the tool list is served', `${tools.length} tools`);
const bad = tools.filter(
  (t) => t.inputSchema?.type !== 'object' || typeof t.inputSchema?.properties !== 'object',
);
check(bad.length === 0, 'every tool has an object input schema', bad.map((t) => t.name).join(', '));
const noDesc = tools.filter((t) => !t.description);
check(
  noDesc.length === 0,
  'every tool keeps its description',
  noDesc.map((t) => t.name).join(', '),
);
const names = tools.map((t) => t.name);
console.log(`      ${names.length} tools in the list`);

const call = (name, args) => rpc('tools/call', { name, arguments: args });
const has = (n) => names.includes(n);

// 2 tools that read, run against the real database
for (const [n, args] of [
  ['integrationList', {}],
  ['groupList', {}],
  ['mediaListTool', { page: 1 }],
  ['mediaListTool', { search: 'x', page: 1 }],
]) {
  if (!has(n)) {
    check(false, `${n} exists`);
    continue;
  }
  const r = await call(n, args);
  const ok = r.status === 200 && r.json?.result && !r.json.result.isError;
  check(
    ok,
    `${n} ${JSON.stringify(args)} answers`,
    ok
      ? toolText(r).slice(0, 70).replace(/\s+/g, ' ')
      : JSON.stringify(r.json ?? r.raw).slice(0, 160),
  );
}
if (has('postsListTool')) {
  const r = await call('postsListTool', {
    startDate: '2026-11-01T00:00:00Z',
    endDate: '2026-12-31T00:00:00Z',
  });
  check(
    r.status === 200 && !r.json?.result?.isError,
    'postsListTool lists a date window',
    toolText(r).slice(0, 70).replace(/\s+/g, ' '),
  );
} else check(false, 'postsListTool exists');

// 3 input validation (zod through mastra): wrong input is refused with a message, the server stays up
const invalid = [
  ['mediaListTool', { page: 0 }],
  ['mediaListTool', { page: 'a' }],
  ['mediaListTool', { search: 5 }],
  ['postsListTool', { startDate: 'nope' }],
  ['deletePostTool', {}],
  ['postSettingsTool', {}],
];
for (const [n, args] of invalid) {
  if (!has(n)) {
    console.log(`      (skip ${n}: not in the list)`);
    continue;
  }
  const r = await call(n, args);
  const refused = r.json?.result?.isError === true || !!r.json?.error;
  check(
    refused,
    `${n} ${JSON.stringify(args)} is refused`,
    (toolText(r) || JSON.stringify(r.json?.error ?? '')).slice(0, 90).replace(/\s+/g, ' '),
  );
}

// 4 tools that need things that do not exist: a clean error, not a crash
if (has('deletePostTool')) {
  const r = await call('deletePostTool', { id: 'does-not-exist' });
  check(
    r.status === 200 && !!r.json,
    'deletePostTool with an unknown id answers without a crash',
    (toolText(r) || '').slice(0, 80).replace(/\s+/g, ' '),
  );
}
const after = await rpc('tools/list', {});
check(
  (after.json?.result?.tools ?? []).length === tools.length,
  'the server is still up and serves the same list after the bad calls',
);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
