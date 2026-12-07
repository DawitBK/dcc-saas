import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { NETWORKS, parseEnv, readiness, withValue } from './engine-apps.mjs';

const script = fileURLToPath(new URL('./engine-apps.mjs', import.meta.url));

test('readiness names what is missing and a network that needs no app is always ready', () => {
  const values = parseEnv(
    'X_API_KEY=abc\nX_API_SECRET=\nFACEBOOK_APP_ID="id"\nFACEBOOK_APP_SECRET=sec\n# LINKEDIN_CLIENT_ID=nope\n',
  );
  const byId = Object.fromEntries(readiness(values).map((n) => [n.id, n]));
  assert.deepEqual(byId.x.missing, ['X_API_SECRET']);
  assert.equal(byId.facebook.ready, true);
  assert.equal(byId.instagram.ready, true, 'Instagram through a page shares the Meta app');
  assert.equal(byId.linkedin.ready, false, 'a commented line is not a value');
  assert.equal(byId.bluesky.ready, true);
  assert.equal(new Set(NETWORKS.map((n) => n.id)).size, NETWORKS.length);
});

test('withValue replaces one line, appends a new one, and keeps everything else as it was', () => {
  assert.equal(
    withValue('A=1\nX_API_KEY=old\nB=2\n', 'X_API_KEY', 'new'),
    'A=1\nX_API_KEY=new\nB=2\n',
  );
  assert.equal(withValue('A=1\n', 'X_API_KEY', 'new'), 'A=1\nX_API_KEY=new\n');
  assert.equal(withValue('A=1\r\nB=2\r\n', 'C', '3'), 'A=1\r\nB=2\r\nC=3\r\n');
  assert.equal(withValue('', 'C', '3'), 'C=3\n');
});

test('set writes the value from standard input, never prints it, and refuses a name that is not a developer-app value', () => {
  const dir = mkdtempSync(join(tmpdir(), 'engine-apps-'));
  const file = join(dir, 'postiz.env');
  writeFileSync(file, 'FRONTEND_URL=https://engine.example\n');
  const env = { ...process.env, ENGINE_ENV_FILE: file };
  const secret = randomBytes(18).toString('base64url');
  const ok = spawnSync(process.execPath, [script, 'set', 'X_API_KEY'], {
    input: `${secret}\n`,
    env,
    encoding: 'utf8',
  });
  assert.equal(ok.status, 0);
  assert.ok(!ok.stdout.includes(secret) && !ok.stderr.includes(secret));
  assert.match(readFileSync(file, 'utf8'), new RegExp('X_API_KEY=' + secret));
  const bad = spawnSync(process.execPath, [script, 'set', 'JWT_SECRET'], {
    input: 'x\n',
    env,
    encoding: 'utf8',
  });
  assert.equal(bad.status, 2);
  assert.ok(!readFileSync(file, 'utf8').includes('JWT_SECRET'));
  const status = spawnSync(process.execPath, [script, 'status'], { env, encoding: 'utf8' });
  assert.ok(!status.stdout.includes(secret), 'status never prints a value');
  assert.match(status.stdout, /MISSING\s+X\b/);
  assert.match(status.stdout, /https:\/\/engine\.example\/integrations\/social\/x/);
});
