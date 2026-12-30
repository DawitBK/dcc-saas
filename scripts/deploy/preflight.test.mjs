import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { checkConnections, checkEnvironment } from './preflight.mjs';

// A stand-in for the API's own check, so this test does not need the built backend: it refuses what the real one refuses in production.
const loadConfig = (env) => {
  const problems = [];
  if (!String(env.OIDC_ISSUER ?? '').startsWith('https://'))
    problems.push('OIDC_ISSUER must be https in production');
  if (env.DCC_REQUIRE_MFA === 'false')
    problems.push('DCC_REQUIRE_MFA=false is not allowed in production (D-07)');
  const networks = (env.DCC_ENGINE_PROVEN_NETWORKS ?? '').split(',').filter(Boolean);
  if (networks.length === 0)
    problems.push('ENGINE_PROVIDER=postiz needs DCC_ENGINE_PROVEN_NETWORKS');
  if (networks.includes('blusky'))
    problems.push('DCC_ENGINE_PROVEN_NETWORKS: "blusky" is not a network DCC knows');
  if (problems.length)
    throw new Error(`Refusing to start:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  return { DCC_ENGINE_PROVEN_NETWORKS: networks };
};

const good = {
  DCC_ENVIRONMENT: 'production',
  DCC_WEB_ORIGIN: 'https://portal.example.org',
  DCC_WEB_BASE_PATH: '/dcc',
  DCC_API_INTERNAL_URL: 'http://127.0.0.1:7716',
  DCC_DATABASE_URL: 'postgres://app@db/dcc',
  DCC_MIGRATE_DATABASE_URL: 'postgres://owner@db/dcc',
  OIDC_ISSUER: 'https://portal.example.org/sso',
  OIDC_CLIENT_ID: 'dcc',
  OIDC_CLIENT_SECRET: 'x'.repeat(40),
  OIDC_REDIRECT_URI: 'https://portal.example.org/dcc/api/auth/callback',
  OIDC_POST_LOGOUT_URI: 'https://portal.example.org/dcc/',
  DCC_KEY_FILE: '/srv/dcc/keys.json',
  SECRETS_PROVIDER: 'key-file',
  DCC_PLATFORM_OWNER_EMAILS: 'owner@example.org',
  DCC_MEDIA_DIR: '/srv/dcc/media',
  ENGINE_PROVIDER: 'postiz',
  POSTIZ_BASE_URL: 'https://engine.example.org/api/public/v1',
  POSTIZ_API_KEY: 'k'.repeat(20),
  DCC_ENGINE_POSTIZ_INBOX: 'true',
  DCC_ENGINE_PROVEN_NETWORKS: 'bluesky',
  METRICS_TOKEN: 't'.repeat(20),
  DCC_TEAMS_WEBHOOK_URL: 'https://hooks.example.org/x',
  DCC_SMS_GATEWAY_URL: 'https://sms.example.org',
  DCC_SMS_GATEWAY_TOKEN: 's'.repeat(10),
  DCC_SMTP_HOST: 'smtp.example.org',
  DCC_SMTP_PORT: '587',
  DCC_SMTP_FROM: 'dcc@example.org',
};
const run = (env, extra = {}) =>
  checkEnvironment(env, { loadConfig, fileExists: () => true, writable: () => true, ...extra });
const levels = (results) => results.map((r) => r.level);

test('a complete production file has no failure and no warning', () => {
  const results = run(good);
  assert.deepEqual(
    results.filter((r) => r.level !== 'PASS'),
    [],
  );
});

test('a missing name, a mirror file and the fake engine are failures; the mirror is allowed only on request', () => {
  const missing = run({ ...good, OIDC_CLIENT_SECRET: '' });
  assert.ok(missing.some((r) => r.level === 'FAIL' && r.title.startsWith('OIDC_CLIENT_SECRET')));
  assert.ok(run({ ...good, DCC_ENVIRONMENT: 'mirror' }).some((r) => r.level === 'FAIL'));
  assert.ok(
    !levels(
      run({ ...good, DCC_ENVIRONMENT: 'mirror', DCC_KEY_FILE: '' }, { allowMirror: true }),
    ).includes('FAIL'),
  );
  assert.ok(
    run({ ...good, ENGINE_PROVIDER: 'fake' }).some(
      (r) => r.level === 'FAIL' && /fake engine/.test(r.title),
    ),
  );
});

test('what the API itself refuses is reported as a failure, in its own words', () => {
  const results = run({
    ...good,
    OIDC_ISSUER: 'http://insecure.example.org',
    DCC_REQUIRE_MFA: 'false',
  });
  assert.ok(results.some((r) => r.level === 'FAIL' && /OIDC_ISSUER must be https/.test(r.title)));
  assert.ok(results.some((r) => r.level === 'FAIL' && /DCC_REQUIRE_MFA=false/.test(r.title)));
});

test('a missing key file or an unwritable media folder fails; unset alerts only warn; half-set alerts fail', () => {
  assert.ok(
    run(good, { fileExists: () => false }).some(
      (r) => r.level === 'FAIL' && /KEY_FILE/.test(r.title),
    ),
  );
  assert.ok(
    run(good, { writable: () => false }).some(
      (r) => r.level === 'FAIL' && /media folder|DCC_MEDIA_DIR/.test(r.title),
    ),
  );
  const none = run({
    ...good,
    DCC_TEAMS_WEBHOOK_URL: '',
    DCC_SMS_GATEWAY_URL: '',
    DCC_SMS_GATEWAY_TOKEN: '',
  });
  assert.equal(none.filter((r) => r.level === 'WARN').length, 2);
  assert.ok(
    run({ ...good, DCC_SMS_GATEWAY_TOKEN: '' }).some(
      (r) => r.level === 'FAIL' && /half configured/.test(r.title),
    ),
  );
});

test('no result ever contains a value from the file', () => {
  const secretish = {
    ...good,
    OIDC_CLIENT_SECRET: 'must-not-appear-in-output-0000',
    POSTIZ_API_KEY: 'api-key-must-not-appear-0000',
    OIDC_ISSUER: 'http://bad.example.org',
  };
  const text = JSON.stringify(run(secretish));
  assert.ok(!text.includes('must-not-appear'));
});

test('connections: a refused engine key, a different issuer and a superuser database account are failures', async () => {
  const fetchImpl = async (url) => {
    if (String(url).includes('openid-configuration'))
      return { status: 200, ok: true, json: async () => ({ issuer: 'https://other.example.org' }) };
    return { status: 401, ok: false, json: async () => ({}) };
  };
  const pg = {
    Client: class {
      async connect() {}
      async query() {
        return { rows: [{ u: 'postgres', su: true }] };
      }
      async end() {}
    },
  };
  const results = await checkConnections(good, fetchImpl, pg);
  assert.ok(results.some((r) => r.level === 'FAIL' && /different issuer/.test(r.title)));
  assert.ok(results.some((r) => r.level === 'FAIL' && /refuses the API key/.test(r.title)));
  assert.ok(results.some((r) => r.level === 'FAIL' && /superuser/.test(r.title)));
});

test('connections: when everything answers they all pass, and a database error never leaks the password', async () => {
  const ok = async (url) => ({
    status: 200,
    ok: true,
    json: async () => ({ issuer: String(url).includes('openid') ? good.OIDC_ISSUER : {} }),
  });
  const pgOk = {
    Client: class {
      async connect() {}
      async query() {
        return { rows: [{ u: 'dcc_app', su: false }] };
      }
      async end() {}
    },
  };
  assert.ok((await checkConnections(good, ok, pgOk)).every((r) => r.level === 'PASS'));
  const pw = randomBytes(9).toString('hex');
  const pgDown = {
    Client: class {
      async connect() {
        throw new Error(`connect ECONNREFUSED postgres://dcc_app:${pw}@db/dcc`);
      }
    },
  };
  const failed = await checkConnections(good, ok, pgDown);
  assert.ok(!JSON.stringify(failed).includes(pw));
  assert.ok(failed.some((r) => r.level === 'FAIL'));
});

test('go-live: the stricter reading fails what an ordinary run only warns about, and passes a complete file', () => {
  const complete = run(good, { goLive: true });
  assert.deepEqual(
    complete.filter((r) => r.level === 'FAIL'),
    [],
  );
  assert.ok(
    complete.some((r) => r.level === 'PASS' && /approvers are told by e-mail/.test(r.title)),
  );

  const noMail = run({ ...good, DCC_SMTP_HOST: '' }, { goLive: true });
  assert.ok(noMail.some((r) => r.level === 'FAIL' && /PM-01/.test(r.title)));
  // the same file is only a warning in an ordinary run
  assert.ok(!run({ ...good, DCC_SMTP_HOST: '' }).some((r) => /PM-01/.test(r.title)));

  const mailOff = run({ ...good, DCC_NOTIFICATION_MAIL: 'false' }, { goLive: true });
  assert.ok(mailOff.some((r) => r.level === 'FAIL' && /DCC_NOTIFICATION_MAIL=false/.test(r.title)));

  const noMetrics = run({ ...good, METRICS_TOKEN: '' }, { goLive: true });
  assert.ok(noMetrics.some((r) => r.level === 'FAIL' && /PM-13/.test(r.title)));

  assert.ok(complete.some((r) => r.level === 'PASS' && /only to: bluesky/.test(r.title)));
  const noList = run({ ...good, DCC_ENGINE_PROVEN_NETWORKS: '' }, { goLive: true });
  assert.ok(noList.some((r) => r.level === 'FAIL' && /PM-04/.test(r.title)));
  const misspelt = run({ ...good, DCC_ENGINE_PROVEN_NETWORKS: 'blusky' }, { goLive: true });
  assert.ok(misspelt.some((r) => r.level === 'FAIL' && /"blusky"/.test(r.title)));
  assert.ok(!misspelt.some((r) => r.level === 'PASS' && /may publish/.test(r.title)));

  const practice = run({ ...good, DCC_ENGINE_PRACTICE_CHANNELS: 'true' }, { goLive: true });
  assert.ok(practice.some((r) => r.level === 'FAIL' && /PRACTICE_CHANNELS/.test(r.title)));
});

test('the retired switch is named with its replacement, whatever its value, and decides nothing', () => {
  for (const value of ['true', 'false']) {
    const results = run({ ...good, DCC_ENGINE_ALLOW_UNVERIFIED: value }, { goLive: true });
    const line = results.find((r) => /DCC_ENGINE_ALLOW_UNVERIFIED/.test(r.title));
    assert.equal(line.level, 'WARN');
    assert.match(line.title, /DCC_ENGINE_PROVEN_NETWORKS/);
    assert.ok(!results.some((r) => r.level === 'FAIL'));
  }
  // It does not stand in for the list.
  const old = { ...good, DCC_ENGINE_PROVEN_NETWORKS: '', DCC_ENGINE_ALLOW_UNVERIFIED: 'true' };
  assert.ok(run(old).some((r) => r.level === 'FAIL' && /PROVEN_NETWORKS/.test(r.title)));
});

test('go-live: a migration of this release that is not applied is a failure, and the message names no value', async () => {
  const ok = async (url) => ({
    status: 200,
    ok: true,
    json: async () => ({ issuer: String(url).includes('openid') ? good.OIDC_ISSUER : {} }),
  });
  const pgWith = (applied) => ({
    Client: class {
      async connect() {}
      async query(sql) {
        if (/schema_migrations/.test(sql))
          return { rows: applied.map((filename) => ({ filename })) };
        return { rows: [{ u: 'dcc_app', su: false }] };
      }
      async end() {}
    },
  });
  const files = ['202612010000__a.sql', '202612091000__notification_mail.sql'];
  const complete = await checkConnections(good, ok, pgWith(files), {
    goLive: true,
    migrationFiles: files,
  });
  assert.ok(complete.every((r) => r.level === 'PASS'));
  const behind = await checkConnections(good, ok, pgWith([files[0]]), {
    goLive: true,
    migrationFiles: files,
  });
  assert.ok(behind.some((r) => r.level === 'FAIL' && /PM-06/.test(r.title)));
  // an ordinary run does not read the migration table at all
  const plain = await checkConnections(good, ok, pgWith([files[0]]), { migrationFiles: files });
  assert.ok(plain.every((r) => r.level === 'PASS'));
});

test('more than one trusted proxy lets a caller choose their address: a warning, and a failure for go-live', () => {
  const at = (hops, extra) =>
    run({ ...good, DCC_TRUST_PROXY_HOPS: hops }, extra).filter((r) =>
      r.title.startsWith('DCC_TRUST_PROXY_HOPS'),
    );
  assert.deepEqual(levels(at('2')), ['WARN']);
  assert.deepEqual(levels(at('2', { goLive: true })), ['FAIL']);
  assert.deepEqual(at('1', { goLive: true }), []);
});
