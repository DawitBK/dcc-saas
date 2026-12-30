import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config/env';
import {
  networkBlocker,
  provenBody,
  provenLine,
  provenShort,
} from '../../frontend/src/lib/engine-proof';
import { accountPublishState } from '../../frontend/src/lib/work';

type Result = { level: 'PASS' | 'WARN' | 'FAIL'; title: string };
let checkEnvironment: (env: Record<string, string>, options: object) => Result[];

/**
 * The go-live gate and the API used to contradict each other (readiness page of 2026-12-24): the one setting that let DCC start with
 * the real engine was the one the gate failed. The gate's own tests use a stand-in for the API's check and could not see it, so here
 * the gate runs with the API's real one.
 */
describe('one environment file satisfies both the API and the go-live gate', () => {
  const file = {
    NODE_ENV: 'production',
    DCC_ENVIRONMENT: 'production',
    DCC_WEB_ORIGIN: 'https://portal.example.org',
    DCC_WEB_BASE_PATH: '/dcc',
    DCC_API_INTERNAL_URL: 'http://127.0.0.1:7716',
    DCC_DATABASE_URL: 'postgres://app@db.example.org/dcc',
    DCC_MIGRATE_DATABASE_URL: 'postgres://owner@db.example.org/dcc',
    OIDC_ISSUER: 'https://portal.example.org/sso',
    OIDC_CLIENT_ID: 'dcc',
    OIDC_CLIENT_SECRET: randomBytes(24).toString('hex'),
    OIDC_REDIRECT_URI: 'https://portal.example.org/dcc/api/auth/callback',
    OIDC_POST_LOGOUT_URI: 'https://portal.example.org/dcc/',
    SECRETS_PROVIDER: 'key-file',
    DCC_KEY_FILE: resolve('keys.json'),
    DCC_MEDIA_DIR: resolve('media'),
    DCC_PLATFORM_OWNER_EMAILS: 'owner@example.org',
    ENGINE_PROVIDER: 'postiz',
    POSTIZ_BASE_URL: 'https://engine.example.org/api/public/v1',
    POSTIZ_API_KEY: randomBytes(12).toString('hex'),
    DCC_ENGINE_POSTIZ_INBOX: 'true',
    DCC_ENGINE_PROVEN_NETWORKS: 'bluesky',
    METRICS_TOKEN: randomBytes(12).toString('hex'),
    DCC_SMTP_HOST: 'smtp.example.org',
    DCC_SMTP_PORT: '587',
    DCC_SMTP_FROM: 'dcc@example.org',
  };
  const failures = (env: Record<string, string>) =>
    checkEnvironment(env, {
      goLive: true,
      loadConfig,
      fileExists: () => true,
      writable: () => true,
    })
      .filter((r) => r.level === 'FAIL')
      .map((r) => r.title);

  beforeAll(async () => {
    const script = resolve(__dirname, '../../../scripts/deploy/preflight.mjs');
    ({ checkEnvironment } = await import(pathToFileURL(script).href));
  });

  it('with the list set to Bluesky, DCC starts and the gate has nothing to fail', () => {
    expect(loadConfig(file).DCC_ENGINE_PROVEN_NETWORKS).toEqual(['bluesky']);
    expect(failures(file)).toEqual([]);
  });

  it('an empty list, an unknown name and a network without a recorded proof fail both', () => {
    for (const list of ['', 'blusky', 'linkedin', 'bluesky,linkedin']) {
      const env = { ...file, DCC_ENGINE_PROVEN_NETWORKS: list };
      expect(() => loadConfig(env)).toThrow(/DCC_ENGINE_PROVEN_NETWORKS/);
      expect(failures(env).join('\n')).toMatch(/DCC_ENGINE_PROVEN_NETWORKS/);
    }
  });
});

describe('what the screens say comes from the server’s list', () => {
  const engine = { provider: 'postiz', verification: 'unverified' as const };

  it('names exactly the networks on the list', () => {
    expect(provenLine({ ...engine, provenNetworks: ['bluesky'] })).toBe(
      'Tested on the live engine: Bluesky only',
    );
    expect(provenShort({ ...engine, provenNetworks: ['bluesky', 'facebook', 'linkedin'] })).toBe(
      'Bluesky, Facebook and LinkedIn only',
    );
    expect(provenBody({ ...engine, provenNetworks: ['facebook'] })).not.toContain('Bluesky');
  });

  it('claims nothing for the practice engine or a fully verified one', () => {
    expect(provenLine({ provider: 'fake', verification: 'unverified', provenNetworks: null })).toBe(
      null,
    );
    expect(
      provenLine({ provider: 'postiz', verification: 'verified', provenNetworks: ['bluesky'] }),
    ).toBe(null);
  });
});

describe('the publish screens say the refusal before the button is pressed', () => {
  const engine = { provenNetworks: ['bluesky' as const], practiceAllowed: false };
  const state = (platform: 'bluesky' | 'linkedin', from: typeof engine | null) =>
    accountPublishState({
      item: { id: 'item', companyId: 'company', status: 'approved', currentVersionId: 'v1' },
      versionTargetIds: ['account'],
      account: { id: 'account', platform, engineChannelId: 'channel', status: 'active' } as never,
      company: undefined,
      publications: [],
      freezes: [],
      engine: from,
    });

  it('a network that is not on the list is not ready, and the reason names the ones that are', () => {
    expect(state('bluesky', engine)).toMatchObject({ ready: true, blockers: [] });
    expect(state('linkedin', engine).ready).toBe(false);
    expect(state('linkedin', engine).blockers.join()).toMatch(
      /does not publish to LinkedIn yet: no real post has been proven there\. .*today: Bluesky\./,
    );
  });

  it('a proven network that this server does not list is not called unproven', () => {
    expect(networkBlocker({ ...engine, provenNetworks: ['facebook'] }, 'bluesky')).toMatch(
      /Bluesky yet: it is not switched on for this server/,
    );
  });

  it('leaves it to the server when it cannot know: practice engine, practice accounts, state not read', () => {
    expect(networkBlocker({ provenNetworks: null, practiceAllowed: false }, 'linkedin')).toBeNull();
    expect(networkBlocker({ ...engine, practiceAllowed: true }, 'linkedin')).toBeNull();
    expect(state('linkedin', null).ready).toBe(true);
  });
});
