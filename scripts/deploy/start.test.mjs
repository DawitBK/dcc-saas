import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NAMES, superviseArgs } from './start.mjs';

test('the API runs under the supervisor with its own env file, production mode and a liveness probe', () => {
  const args = superviseArgs('backend', '/srv/dcc/.env.production', '/srv/dcc/logs');
  const text = args.join(' ');
  assert.ok(text.includes(`--name ${NAMES.backend}`));
  assert.ok(text.includes('--env-file /srv/dcc/.env.production'));
  assert.ok(text.includes('--env DCC_ENV_FILE=/srv/dcc/.env.production'));
  assert.ok(text.includes('--env NODE_ENV=production'));
  assert.ok(
    text.includes('--health http://{HOST}:{DCC_API_PORT}/api/health/live'),
    'liveness, not readiness',
  );
  // The process loads the env file itself (the supervisor only uses it for the probe).
  assert.deepEqual(args.slice(-4, -2), ['scripts/run-with-env.mjs', '/srv/dcc/.env.production']);
  assert.equal(args.at(-1), 'portal/backend/dist/main.js');
});

test('the web app runs under its own supervisor name, so one stop cannot be mistaken for the other', () => {
  const args = superviseArgs('web', '/srv/dcc/.env.production', '/srv/dcc/logs');
  assert.ok(args.includes(NAMES.web));
  assert.notEqual(NAMES.web, NAMES.backend);
  assert.deepEqual(args.slice(-2), ['portal/frontend/scripts/run-next.mjs', 'start']);
  assert.ok(args.includes('scripts/run-with-env.mjs'));
  assert.throws(() => superviseArgs('other', 'x', 'y'), /unknown process/);
});

import { listeningPids } from './restart.mjs';

test('the processes listening on the DCC ports are found in netstat text, and nothing on other ports', () => {
  const text = [
    '  TCP    127.0.0.1:9716         0.0.0.0:0              LISTENING       4412',
    '  TCP    0.0.0.0:9717           0.0.0.0:0              LISTENING       5520',
    '  TCP    0.0.0.0:9300           0.0.0.0:0              LISTENING       7000',
    '  TCP    127.0.0.1:9716         127.0.0.1:55001        ESTABLISHED     4412',
    'tcp        0      0 0.0.0.0:7716            0.0.0.0:*               LISTEN      812/node',
  ].join('\n');
  assert.deepEqual(listeningPids(text, [9716, 9717]).sort(), ['4412', '5520']);
  assert.deepEqual(listeningPids(text, [1234]), []);
});
