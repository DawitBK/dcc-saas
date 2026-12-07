#!/usr/bin/env node
/**
 * Plug in the developer apps of the social networks (the engine's environment values), without ever printing a secret.
 *
 *   node scripts/engine/engine-apps.mjs status           which networks are ready, what is missing, what redirect address to give each network
 *   node scripts/engine/engine-apps.mjs set NAME         reads the value for NAME from standard input (never from the command line, so it is not
 *                                                        left in a shell history) and writes it into the engine's env file
 *
 * The env file is operational-engine/postiz.env (git-ignored), or the file named by ENGINE_ENV_FILE (on a server: the engine's own file).
 * The names are the engine's own (read from the engine's providers); `set` refuses any other name. After `set`, restart the engine
 * (docker compose -f compose.postiz.yml --env-file postiz.env up -d) and open DCC > Publishing engine: the network shows "Ready to connect".
 * Same list as the engine's libraries/nestjs-libraries/src/integrations/provider-apps.ts: change both together.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const envFile = process.env.ENGINE_ENV_FILE ?? join(root, 'operational-engine', 'postiz.env');

export const NETWORKS = [
  {
    id: 'facebook',
    label: 'Facebook pages',
    names: ['FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET'],
    path: '/integrations/social/facebook',
  },
  {
    id: 'instagram',
    label: 'Instagram (through a Facebook page)',
    names: ['FACEBOOK_APP_ID', 'FACEBOOK_APP_SECRET'],
    path: '/integrations/social/instagram',
  },
  {
    id: 'instagram-standalone',
    label: 'Instagram (standalone login)',
    names: ['INSTAGRAM_APP_ID', 'INSTAGRAM_APP_SECRET'],
    path: '/integrations/social/instagram-standalone',
  },
  {
    id: 'linkedin',
    label: 'LinkedIn profile',
    names: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
    path: '/integrations/social/linkedin',
  },
  {
    id: 'linkedin-page',
    label: 'LinkedIn company page',
    names: ['LINKEDIN_CLIENT_ID', 'LINKEDIN_CLIENT_SECRET'],
    path: '/integrations/social/linkedin-page',
  },
  {
    id: 'youtube',
    label: 'YouTube',
    names: ['YOUTUBE_CLIENT_ID', 'YOUTUBE_CLIENT_SECRET'],
    path: '/integrations/social/youtube',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    names: ['TIKTOK_CLIENT_ID', 'TIKTOK_CLIENT_SECRET'],
    path: '/integrations/social/tiktok',
  },
  { id: 'x', label: 'X', names: ['X_API_KEY', 'X_API_SECRET'], path: '/integrations/social/x' },
  {
    id: 'threads',
    label: 'Threads',
    names: ['THREADS_APP_ID', 'THREADS_APP_SECRET'],
    path: '/integrations/social/threads',
  },
  {
    id: 'pinterest',
    label: 'Pinterest',
    names: ['PINTEREST_CLIENT_ID', 'PINTEREST_CLIENT_SECRET'],
    path: '/integrations/social/pinterest',
  },
  {
    id: 'discord',
    label: 'Discord',
    names: ['DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'DISCORD_BOT_TOKEN_ID'],
    path: '/integrations/social/discord',
  },
  {
    id: 'mastodon',
    label: 'Mastodon',
    names: ['MASTODON_CLIENT_ID', 'MASTODON_CLIENT_SECRET'],
    path: '/integrations/social/mastodon',
  },
  {
    id: 'telegram',
    label: 'Telegram',
    names: ['TELEGRAM_TOKEN'],
    path: '/integrations/social/telegram',
  },
  {
    id: 'bluesky',
    label: 'Bluesky (no developer app)',
    names: [],
    path: '/integrations/social/bluesky',
  },
];

/** Only the names the engine reads for a developer app, plus the one address that is not secret. */
const ALLOWED = new Set(NETWORKS.flatMap((n) => n.names).concat(['MASTODON_URL']));

/** KEY=VALUE lines to a map. Comment and blank lines are ignored; a quoted value loses its quotes. */
export function parseEnv(text) {
  const out = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    let value = match[2].trim();
    if (/^(['"]).*\1$/.test(value)) value = value.slice(1, -1);
    out.set(match[1], value);
  }
  return out;
}

/** Where each network stands. Names only: no value ever leaves this function. */
export function readiness(values) {
  return NETWORKS.map((n) => {
    const missing = n.names.filter((name) => !(values.get(name) ?? '').trim());
    return { ...n, missing, ready: missing.length === 0 };
  });
}

/** Sets or replaces one line, keeping every other line (and its order) exactly as it was. */
export function withValue(text, name, value) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const lines = text.length > 0 ? text.split(/\r?\n/) : [];
  const pattern = new RegExp(`^\\s*${name}\\s*=`);
  const index = lines.findIndex((line) => pattern.test(line));
  if (index >= 0) lines[index] = `${name}=${value}`;
  else {
    while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
    lines.push(`${name}=${value}`, '');
  }
  return lines.join(eol);
}

function status() {
  if (!existsSync(envFile)) {
    console.log(
      `No engine env file at ${envFile}. Copy operational-engine/postiz.env.example to postiz.env first.`,
    );
    process.exitCode = 1;
    return;
  }
  const values = parseEnv(readFileSync(envFile, 'utf8'));
  const given = (values.get('FRONTEND_URL') ?? '').replace(/\/+$/, '');
  const address = given || 'http://localhost:4007';
  console.log(`Engine env file: ${envFile}`);
  console.log(
    `Engine public address (FRONTEND_URL): ${address}${given ? '' : ' (not set: the developer default)'}\n`,
  );
  for (const n of readiness(values)) {
    console.log(`${n.ready ? 'READY  ' : 'MISSING'}  ${n.label}`);
    if (!n.ready) console.log(`         still to set: ${n.missing.join(', ')}`);
    console.log(`         give the network this redirect address: ${address}${n.path}`);
  }
  const ready = readiness(values).filter((n) => n.ready).length;
  console.log(
    `\n${ready} of ${NETWORKS.length} networks ready. Restart the engine after a change, then open DCC > Publishing engine.`,
  );
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks)
    .toString('utf8')
    .replace(/\r?\n$/, '');
}

async function set(name) {
  if (!name || !ALLOWED.has(name)) {
    console.error(
      `"${name ?? ''}" is not a developer-app value of the engine. Allowed: ${[...ALLOWED].sort().join(', ')}`,
    );
    process.exitCode = 2;
    return;
  }
  if (process.stdin.isTTY) {
    console.error(
      'Give the value on standard input, in PowerShell, after copying the value:  Get-Clipboard | node scripts/engine/engine-apps.mjs set X_API_KEY',
    );
    process.exitCode = 2;
    return;
  }
  const value = await readStdin();
  if (!value || /[\r\n]/.test(value)) {
    console.error('The value is empty or has more than one line. Nothing was written.');
    process.exitCode = 2;
    return;
  }
  const before = existsSync(envFile) ? readFileSync(envFile, 'utf8') : '';
  writeFileSync(envFile, withValue(before, name, value));
  console.log(
    `${name} written to ${envFile} (${value.length} characters). Restart the engine to use it.`,
  );
}

const [command, argument] = process.argv.slice(2);
if (process.argv[1]?.endsWith('engine-apps.mjs')) {
  if (command === 'status') status();
  else if (command === 'set') await set(argument);
  else {
    console.error('Usage: engine-apps.mjs status | set NAME   (value on standard input)');
    process.exitCode = 2;
  }
}
