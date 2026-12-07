import assert from 'node:assert/strict';
import { test } from 'node:test';
import { plan } from './deploy.mjs';
import { verify, waitFor } from './verify-release.mjs';

test('the plan is the runbook in order: look, back up, check the chain, build, migrate, restart, verify, seal, back up again', () => {
  const names = plan({ envFile: '/e', backupDir: '/b' }).map((s) => s.name);
  assert.deepEqual(names, [
    'preflight',
    'backup before',
    'audit chain verify',
    'install',
    'build',
    'migrations',
    'restart',
    'verify',
    'audit checkpoint',
    'audit verify again',
    'backup after',
  ]);
  assert.ok(
    !plan({ envFile: '/e', backupDir: '/b', skipInstall: true }).some((s) => s.name === 'install'),
  );
});

test('nothing that changes the database comes before the backup and the audit check, and only what comes after migrations is "migrated"', () => {
  const steps = plan({ envFile: '/e', backupDir: '/b' });
  const index = (n) => steps.findIndex((s) => s.name === n);
  assert.ok(index('backup before') < index('migrations'));
  assert.ok(index('audit chain verify') < index('migrations'));
  assert.ok(
    index('build') < index('migrations'),
    'a build that fails must not leave a half-migrated database',
  );
  assert.ok(
    steps.filter((s) => s.phase === 'before').every((s) => index(s.name) < index('migrations')),
  );
  assert.ok(
    steps.filter((s) => s.phase === 'migrated').every((s) => index(s.name) >= index('migrations')),
  );
});

test('waitFor tries again until it works, and gives up when the time is up', async () => {
  let n = 0;
  let clock = 0;
  const pause = async (ms) => {
    clock += ms;
  };
  assert.equal(
    await waitFor(
      async () => ++n >= 3,
      60,
      1000,
      () => clock,
      pause,
    ),
    true,
  );
  n = 0;
  assert.equal(
    await waitFor(
      async () => false,
      5,
      1000,
      () => clock,
      pause,
    ),
    false,
  );
});

test('verify looks at the answers: a ready API with the right page passes; a page with the wrong title fails', async () => {
  const env = { DCC_API_PORT: '7716', DCC_WEB_PORT: '7717', DCC_WEB_BASE_PATH: '/dcc' };
  const answer = (title) => async (url) => {
    const u = String(url);
    if (u.endsWith('/api/health/ready'))
      return {
        ok: true,
        status: 200,
        json: async () => ({ status: 'ok', checks: { database: 'up' } }),
        text: async () => '',
      };
    return {
      ok: true,
      status: 200,
      json: async () => ({}),
      text: async () => `<title>${title}</title>`,
    };
  };
  const good = await verify(env, {
    wait: 1,
    fetchImpl: answer('Digital Communications Control Center'),
  });
  assert.ok(good.every((r) => r.ok));
  const bad = await verify(env, { wait: 1, fetchImpl: answer('Welcome to nginx') });
  assert.ok(bad.some((r) => !r.ok && /sign-in page/.test(r.title)));
  const down = await verify(env, {
    wait: 1,
    fetchImpl: async () => {
      throw new Error('refused');
    },
    pause: async () => {},
  });
  assert.ok(down.every((r) => !r.ok));
});

test('on the mirror the web is built for the mirror, the preflight accepts the mirror file and the DCC ports are freed', () => {
  const steps = plan({
    envFile: '/e',
    backupDir: '/b',
    allowMirror: true,
    buildScript: 'build:mirror',
  });
  const byName = Object.fromEntries(steps.map((s) => [s.name, s]));
  assert.ok(byName.preflight.args.includes('--allow-mirror'));
  assert.deepEqual(byName.build.args, ['run', 'build:mirror']);
  assert.ok(byName.restart.args.includes('--free-ports'));
  const production = Object.fromEntries(
    plan({ envFile: '/e', backupDir: '/b' }).map((s) => [s.name, s]),
  );
  assert.ok(
    !production.preflight.args.includes('--allow-mirror'),
    'production never accepts a mirror file',
  );
  assert.ok(
    !production.restart.args.includes('--free-ports'),
    'production never ends processes by port',
  );
});

test('with a second place and a sealing key given, the audit steps are the wrapper the mirror task runs; without them, the checkpoint tool itself', () => {
  const direct = plan({ envFile: '/e', backupDir: '/b' }).map((s) => s.name);
  assert.ok(direct.includes('audit checkpoint') && direct.includes('audit verify again'));
  const steps = plan({
    envFile: '/e',
    backupDir: '/b',
    audit: { copyDir: '/copy', keyFile: 'wsl:~/seal.key' },
  });
  const names = steps.map((s) => s.name);
  assert.ok(names.includes('audit checkpoint and verify') && !names.includes('audit verify again'));
  const first = steps.find((s) => s.name === 'audit chain verify');
  assert.equal(first.cmd, 'powershell.exe');
  assert.ok(first.args.includes('/copy') && first.args.includes('wsl:~/seal.key'));
  assert.ok(
    steps.findIndex((s) => s.name === 'audit chain verify') <
      steps.findIndex((s) => s.name === 'migrations'),
  );
});
