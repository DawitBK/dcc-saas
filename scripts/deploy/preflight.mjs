#!/usr/bin/env node
/**
 * Preflight for a DCC server: is this environment file fit to start production, and is everything it points at reachable?
 *
 *   node scripts/deploy/preflight.mjs --env <file> [--connect] [--allow-mirror] [--go-live]
 *
 * It runs the API's OWN start-up validation (`loadConfig`, the same function that makes the API refuse to start) on the file, then adds what that
 * function cannot know: the key file exists and is readable, the media folder is writable, the alerts that will not send, and (with `--connect`)
 * that the database, the SSO and the engine answer. It never prints a value: only names, and PASS / WARN / FAIL (one exception: the
 * public names of the networks DCC may publish to, once the API's own check has accepted them). Exit 1 on any FAIL.
 * `--go-live` is the stricter reading for connecting the first REAL network (premortem PM-01, PM-02, PM-06; docs/devops/GO-LIVE-GATE.md): mail for
 * approvers, a metrics token, the list of proven networks and every migration applied are required, and `--allow-mirror` is refused.
 * Run it before every deployment and after every change to the environment file. Needs `npm run build` first (it reads the built config).
 */
import { accessSync, constants, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { parseEnv } from 'node:util';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..', '..');

/** Names that production needs and that `loadConfig` has defaults for, which a real server must not rely on. */
const MUST_BE_SET = [
  'DCC_WEB_ORIGIN',
  'DCC_WEB_BASE_PATH',
  'DCC_API_INTERNAL_URL',
  'DCC_DATABASE_URL',
  'DCC_MIGRATE_DATABASE_URL',
  'OIDC_ISSUER',
  'OIDC_CLIENT_ID',
  'OIDC_CLIENT_SECRET',
  'OIDC_REDIRECT_URI',
  'OIDC_POST_LOGOUT_URI',
  'DCC_KEY_FILE',
  'DCC_PLATFORM_OWNER_EMAILS',
];

/** Alert channels: empty means nothing is sent and the Incidents screen says so. Worth a warning, not a failure (D-29). */
const ALERT_GROUPS = [
  { name: 'Teams', names: ['DCC_TEAMS_WEBHOOK_URL'] },
  { name: 'SMS', names: ['DCC_SMS_GATEWAY_URL', 'DCC_SMS_GATEWAY_TOKEN'] },
  { name: 'e-mail', names: ['DCC_SMTP_HOST', 'DCC_SMTP_PORT', 'DCC_SMTP_FROM'] },
];

/** Every check returns `{ level: 'PASS' | 'WARN' | 'FAIL', title, detail? }`. A detail never contains a value from the file. */
export function checkEnvironment(
  env,
  { allowMirror = false, goLive = false, loadConfig, fileExists = existsSync, writable } = {},
) {
  const results = [];
  const add = (level, title, detail) =>
    results.push({ level, title, ...(detail ? { detail } : {}) });
  const has = (name) => (env[name] ?? '').trim() !== '';

  const environment =
    env.DCC_ENVIRONMENT ?? (env.NODE_ENV === 'production' ? 'production' : 'development');
  if (environment === 'production')
    add('PASS', 'This is a production environment file (DCC_ENVIRONMENT)');
  else if (environment === 'mirror' && allowMirror)
    add('WARN', 'This is the mirror rehearsal file, not a production one');
  else add('FAIL', `DCC_ENVIRONMENT is "${environment}": a server needs "production"`);

  for (const name of MUST_BE_SET.filter(
    (n) => n !== 'DCC_KEY_FILE' || environment === 'production',
  ))
    if (has(name)) add('PASS', `${name} is set`);
    else add('FAIL', `${name} is not set`, 'Production does not rely on a default for this.');

  // The API's own checks: placeholders, https, no localhost, MFA, no practice channels, key provider, the list of proven networks.
  let config = null;
  try {
    config = loadConfig({ ...env });
    add('PASS', 'The API accepts this configuration (its own start-up checks)');
  } catch (error) {
    const lines = String(error.message)
      .split('\n')
      .slice(1)
      .map((l) => l.replace(/^\s*-\s*/, '').trim())
      .filter(Boolean);
    for (const line of lines.length > 0 ? lines : [String(error.message)]) add('FAIL', line);
  }

  if (env.SECRETS_PROVIDER === 'key-file' && has('DCC_KEY_FILE')) {
    if (!isAbsolute(env.DCC_KEY_FILE)) add('FAIL', 'DCC_KEY_FILE is not an absolute path');
    else if (!fileExists(env.DCC_KEY_FILE))
      add('FAIL', 'DCC_KEY_FILE names a file that does not exist on this machine');
    else add('PASS', 'The key file exists');
  }
  if (has('DCC_MEDIA_DIR')) {
    if (!isAbsolute(env.DCC_MEDIA_DIR)) add('FAIL', 'DCC_MEDIA_DIR is not an absolute path');
    else if (writable && !writable(env.DCC_MEDIA_DIR))
      add('FAIL', 'DCC_MEDIA_DIR is not a folder this account can write to');
    else add('PASS', 'The media folder is writable');
  } else
    add(
      'WARN',
      'DCC_MEDIA_DIR is not set: uploads go under the folder the API starts in',
      'Set an absolute folder that is backed up.',
    );

  if (env.ENGINE_PROVIDER !== 'postiz')
    add('FAIL', 'ENGINE_PROVIDER is not postiz: the fake engine publishes nothing');
  else {
    if (!has('POSTIZ_BASE_URL') || !has('POSTIZ_API_KEY'))
      add('FAIL', 'POSTIZ_BASE_URL and POSTIZ_API_KEY are needed');
    if (env.DCC_ENGINE_POSTIZ_INBOX !== 'true')
      add(
        'WARN',
        'DCC_ENGINE_POSTIZ_INBOX is not true: the inbox, moderation and take-down need the engine',
        'Stock Postiz has none of them.',
      );
  }
  if (has('DCC_ENGINE_ALLOW_UNVERIFIED'))
    add(
      'WARN',
      'DCC_ENGINE_ALLOW_UNVERIFIED is no longer read: DCC_ENGINE_PROVEN_NETWORKS replaced it (decision D-40)',
      'Remove the line, and list the networks a real post is proven on, for example DCC_ENGINE_PROVEN_NETWORKS=bluesky.',
    );

  for (const group of ALERT_GROUPS) {
    const missing = group.names.filter((n) => !has(n));
    if (missing.length === 0) add('PASS', `${group.name} alerts are configured`);
    else if (missing.length === group.names.length)
      add('WARN', `${group.name} alerts are not configured: nothing will be sent that way`);
    else
      add(
        'FAIL',
        `${group.name} alerts are half configured`,
        `Still to set: ${missing.join(', ')}`,
      );
  }
  if (!has('METRICS_TOKEN'))
    add(
      'WARN',
      'METRICS_TOKEN is not set: /api/metrics is off and the monitor has nothing to read',
    );
  if (Number(env.DCC_TRUST_PROXY_HOPS ?? 1) > 1)
    add(
      goLive ? 'FAIL' : 'WARN',
      'DCC_TRUST_PROXY_HOPS is more than 1: a caller can choose the address that DCC records and limits',
      'Set it to 1: only Apache adds the caller’s address.',
    );
  if (env.DCC_ENABLE_API_DOCS === 'true')
    add('FAIL', 'DCC_ENABLE_API_DOCS=true: the API documentation must not be public in production');
  if (goLive) goLiveChecks(env, add, has, config);
  return results;
}

/**
 * What must be true before the first real network is connected (docs/devops/GO-LIVE-GATE.md). Each line names the premortem risk it closes.
 * These are WARN in an ordinary preflight and FAIL here, because with real logins behind DCC they are no longer matters of taste.
 */
function goLiveChecks(env, add, has, config) {
  const mailSet = ['DCC_SMTP_HOST', 'DCC_SMTP_PORT', 'DCC_SMTP_FROM'].every(has);
  const mailSwitchedOff = (env.DCC_NOTIFICATION_MAIL ?? 'true').trim().toLowerCase() === 'false';
  if (!mailSet)
    add(
      'FAIL',
      'Go-live (PM-01): e-mail is not configured, so an approver who has DCC closed is never told that something waits',
      'Set DCC_SMTP_HOST, DCC_SMTP_PORT and DCC_SMTP_FROM.',
    );
  else if (mailSwitchedOff)
    add('FAIL', 'Go-live (PM-01): DCC_NOTIFICATION_MAIL=false switches the approval mail off');
  else add('PASS', 'Go-live: approvers are told by e-mail');
  if (!has('METRICS_TOKEN'))
    add(
      'FAIL',
      'Go-live (PM-13): METRICS_TOKEN is not set, so nothing can watch whether DCC is up',
    );
  // A list with an unknown name is refused by the API's own check above, which names it.
  if (!has('DCC_ENGINE_PROVEN_NETWORKS'))
    add(
      'FAIL',
      'Go-live (PM-04): DCC_ENGINE_PROVEN_NETWORKS is empty: DCC may publish to no network',
      'List only networks whose real post, check and take-down are recorded in docs/testing/results.',
    );
  else if (config)
    add(
      'PASS',
      `Go-live: DCC may publish only to: ${(config.DCC_ENGINE_PROVEN_NETWORKS ?? []).join(', ')}`,
    );
  if ((env.DCC_REQUIRE_MFA ?? '').trim().toLowerCase() === 'false')
    add('FAIL', 'Go-live (PM-02): DCC_REQUIRE_MFA=false: two-factor sign-in must be required');
  if ((env.DCC_ENGINE_PRACTICE_CHANNELS ?? '').trim().toLowerCase() === 'true')
    add(
      'FAIL',
      'Go-live: DCC_ENGINE_PRACTICE_CHANNELS=true shows the practice network beside the real ones',
    );
}

/** With --connect: does each thing the API needs answer? Reads status codes only. */
export async function checkConnections(
  env,
  fetchImpl = fetch,
  pg,
  { goLive = false, migrationFiles = [] } = {},
) {
  const results = [];
  const add = (level, title, detail) =>
    results.push({ level, title, ...(detail ? { detail } : {}) });
  const probe = async (title, url, init) => {
    try {
      const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(8000) });
      if (response.status < 500) add('PASS', `${title} answers (${response.status})`);
      else add('FAIL', `${title} answers with an error (${response.status})`);
      return response;
    } catch (error) {
      add(
        'FAIL',
        `${title} does not answer`,
        error instanceof Error ? error.name : 'unknown error',
      );
      return null;
    }
  };
  const issuer = (env.OIDC_INTERNAL_URL || env.OIDC_ISSUER || '').replace(/\/+$/, '');
  if (issuer) {
    const response = await probe(
      'The SSO discovery document',
      `${issuer}/.well-known/openid-configuration`,
    );
    if (response?.ok) {
      const body = await response.json().catch(() => null);
      if (
        body?.issuer &&
        env.OIDC_ISSUER &&
        body.issuer.replace(/\/+$/, '') !== env.OIDC_ISSUER.replace(/\/+$/, '')
      )
        add(
          'FAIL',
          'The SSO names a different issuer than OIDC_ISSUER',
          'Sign-in would be refused.',
        );
    }
  }
  if (env.ENGINE_PROVIDER === 'postiz' && env.POSTIZ_BASE_URL && env.POSTIZ_API_KEY) {
    const response = await probe(
      'The engine',
      `${env.POSTIZ_BASE_URL.replace(/\/+$/, '')}/integrations`,
      {
        headers: { Authorization: env.POSTIZ_API_KEY },
      },
    );
    if (response && (response.status === 401 || response.status === 403))
      add('FAIL', 'The engine refuses the API key');
  }
  if (pg && env.DCC_DATABASE_URL) {
    try {
      const client = new pg.Client({
        connectionString: env.DCC_DATABASE_URL,
        connectionTimeoutMillis: 8000,
      });
      await client.connect();
      const who = await client.query(
        'select current_user as u, (select rolsuper from pg_roles where rolname = current_user) as su',
      );
      await client.end();
      if (who.rows[0]?.su)
        add('FAIL', 'The runtime database account is a superuser', 'It must be the dcc_app role.');
      else add('PASS', 'The database answers, as a role that is not a superuser');
    } catch (error) {
      add(
        'FAIL',
        'The database does not answer',
        error instanceof Error
          ? error.message.replace(/\/\/[^@\s]*@/g, '//…@').slice(0, 120)
          : 'unknown error',
      );
    }
  }
  if (goLive && pg && env.DCC_MIGRATE_DATABASE_URL && migrationFiles.length > 0) {
    // PM-06: the server runs code that is behind the repository when a migration is missing. Names only, never a value.
    try {
      const client = new pg.Client({
        connectionString: env.DCC_MIGRATE_DATABASE_URL,
        connectionTimeoutMillis: 8000,
      });
      await client.connect();
      const applied = new Set(
        (await client.query('select filename from schema_migrations')).rows.map((r) => r.filename),
      );
      await client.end();
      const missing = migrationFiles.filter((f) => !applied.has(f));
      if (missing.length === 0)
        add('PASS', `Go-live: all ${migrationFiles.length} migrations of this release are applied`);
      else
        add(
          'FAIL',
          `Go-live (PM-06): ${missing.length} migration(s) of this release are not applied to the database`,
          `First missing: ${missing[0]}`,
        );
    } catch {
      add('FAIL', 'Go-live (PM-06): the applied migrations could not be read from the database');
    }
  }
  return results;
}

function printAndExit(results) {
  for (const r of results)
    console.log(`${r.level.padEnd(4)}  ${r.title}${r.detail ? `\n      ${r.detail}` : ''}`);
  const count = (level) => results.filter((r) => r.level === level).length;
  console.log(`\n${count('PASS')} passed, ${count('WARN')} warnings, ${count('FAIL')} failed.`);
  process.exitCode = count('FAIL') > 0 ? 1 : 0;
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (name) => args.includes(name);
  const file = args[args.indexOf('--env') + 1];
  if (!file || file.startsWith('--')) {
    console.error('Usage: preflight.mjs --env <file> [--connect] [--allow-mirror] [--go-live]');
    process.exitCode = 2;
    return;
  }
  if (flag('--go-live') && flag('--allow-mirror')) {
    console.error(
      '--go-live and --allow-mirror cannot be combined: go-live needs a production file.',
    );
    process.exitCode = 2;
    return;
  }
  const path = resolve(root, file);
  if (!existsSync(path)) {
    console.error(`No such environment file: ${path}`);
    process.exitCode = 2;
    return;
  }
  const configFile = resolve(root, 'portal/backend/dist/config/env.js');
  if (!existsSync(configFile)) {
    console.error(
      'The API is not built. Run `npm run build` first (preflight uses the built configuration check).',
    );
    process.exitCode = 2;
    return;
  }
  const { loadConfig } = await import(pathToFileURL(configFile).href);
  const env = parseEnv(readFileSync(path, 'utf8'));
  const writable = (dir) => {
    try {
      return statSync(dir).isDirectory() && (accessSync(dir, constants.W_OK), true);
    } catch {
      return false;
    }
  };
  const results = checkEnvironment(env, {
    allowMirror: flag('--allow-mirror'),
    goLive: flag('--go-live'),
    loadConfig,
    writable,
  });
  if (flag('--connect')) {
    let pg;
    try {
      pg = createRequire(resolve(root, 'portal/backend/package.json'))('pg');
    } catch {
      results.push({
        level: 'WARN',
        title: 'The database driver could not be loaded: the database was not tried',
      });
    }
    const migrationDir = resolve(root, 'portal/backend/migrations');
    const migrationFiles = existsSync(migrationDir)
      ? readdirSync(migrationDir)
          .filter((f) => f.endsWith('.sql'))
          .sort()
      : [];
    results.push(
      ...(await checkConnections(env, fetch, pg, { goLive: flag('--go-live'), migrationFiles })),
    );
  }
  printAndExit(results);
}

if (process.argv[1]?.endsWith('preflight.mjs')) await main();
