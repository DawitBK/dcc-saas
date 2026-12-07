#!/usr/bin/env node
/**
 * Proves, on a REAL connected channel, that DCC's engine adapter can send each kind of file and that the engine really sends it to the
 * network. It uses the same adapter code DCC's backend uses (`@dcc/engine-client`), a generated sample of each kind, and asks the engine
 * for the post's own state until it is final. It prints what the engine said; it does not trust "accepted".
 *
 *   POSTIZ_BASE_URL=http://localhost:4007/api/public/v1 POSTIZ_API_KEY=... POSTIZ_VERIFY_CHANNEL_ID=<channel id> \
 *     node scripts/verify/engine-real-media.mjs --yes-post-for-real [--kinds image,jpeg,gif,webp,video,mov,webm,audio,m4a,wav,ogg,flac,document,docx,xlsx,pptx] [--upload-only | --attach-only]
 *
 * WARNING: it publishes real posts to the channel (one per kind, each text starts with "DCC media test"). Use a test account. Nothing is
 * posted without --yes-post-for-real. A network that does not take a kind (see `@dcc/contracts` NETWORKS) is skipped, not failed.
 * Samples are generated with node (a picture) and ffmpeg (video and audio) into a temporary folder that is deleted afterwards.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { NETWORKS } from '@dcc/contracts';
import { PostizEngine } from '@dcc/engine-client';

const argv = process.argv.slice(2);
const flag = (name) => argv.includes(name);
const value = (name, fallback) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : fallback;
};
const kinds = value('--kinds', 'image').split(',');
const { POSTIZ_BASE_URL, POSTIZ_API_KEY, POSTIZ_VERIFY_CHANNEL_ID: channelId } = process.env;
if (!POSTIZ_BASE_URL || !POSTIZ_API_KEY || !channelId) {
  console.error('Set POSTIZ_BASE_URL, POSTIZ_API_KEY and POSTIZ_VERIFY_CHANNEL_ID.');
  process.exit(2);
}
if (!flag('--yes-post-for-real')) {
  console.error('This posts for real. Add --yes-post-for-real to go on.');
  process.exit(2);
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
};
/** A real, valid PNG: a 320x200 gradient. */
function png() {
  const w = 320;
  const h = 200;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y += 1) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x += 1) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = (x * 255) / w;
      raw[o + 1] = (y * 255) / h;
      raw[o + 2] = 160;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}
const ffmpeg = (args) => {
  const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`ffmpeg failed: ${r.stderr || r.error}`);
};

const dir = mkdtempSync(join(tmpdir(), 'dcc-media-verify-'));
/** A minimal valid Office file (a zip with its content types and main part), made with python's zipfile: node has no zip writer. */
function office(ext, part, mimeType) {
  const path = join(dir, `sample.${ext}`);
  // A real Office file declares its main part in [Content_Types].xml; the engine's file sniffer (and any reader) relies on that.
  const main = `${mimeType}.main+xml`;
  const types =
    '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    `<Override PartName="/${part}" ContentType="${main}"/></Types>`;
  const code = [
    'import sys, zipfile',
    'z = zipfile.ZipFile(sys.argv[1], "w", zipfile.ZIP_DEFLATED)',
    'z.writestr("[Content_Types].xml", sys.argv[3])',
    'z.writestr(sys.argv[2], "<x/>")',
    'z.close()',
  ].join(String.fromCharCode(10));
  const r = spawnSync('python', ['-c', code, path, part, types], { encoding: 'utf8' });
  if (r.status !== 0)
    throw new Error(`python could not make the ${ext} sample: ${r.stderr || r.error}`);
  return { path, fileName: `sample.${ext}`, mimeType, kind: 'document' };
}
const samples = {
  image: () => {
    const path = join(dir, 'sample.png');
    writeFileSync(path, png());
    return { path, fileName: 'sample.png', mimeType: 'image/png', kind: 'image' };
  },
  video: () => {
    const path = join(dir, 'sample.mp4');
    ffmpeg([
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x240:rate=15',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440',
      '-t',
      '3',
      '-pix_fmt',
      'yuv420p',
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      '-shortest',
      path,
    ]);
    return { path, fileName: 'sample.mp4', mimeType: 'video/mp4', kind: 'video' };
  },
  jpeg: () => {
    const path = join(dir, 'sample.jpg');
    ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=320x200:rate=1', '-frames:v', '1', path]);
    return { path, fileName: 'sample.jpg', mimeType: 'image/jpeg', kind: 'image' };
  },
  gif: () => {
    const path = join(dir, 'sample.gif');
    ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=200x120:rate=5', '-t', '1', path]);
    return { path, fileName: 'sample.gif', mimeType: 'image/gif', kind: 'image' };
  },
  webp: () => {
    const path = join(dir, 'sample.webp');
    ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=320x200:rate=1', '-frames:v', '1', path]);
    return { path, fileName: 'sample.webp', mimeType: 'image/webp', kind: 'image' };
  },
  mov: () => {
    const path = join(dir, 'sample.mov');
    ffmpeg([
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x240:rate=15',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440',
      '-t',
      '3',
      '-pix_fmt',
      'yuv420p',
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      '-shortest',
      path,
    ]);
    return { path, fileName: 'sample.mov', mimeType: 'video/quicktime', kind: 'video' };
  },
  webm: () => {
    const path = join(dir, 'sample.webm');
    ffmpeg([
      '-f',
      'lavfi',
      '-i',
      'testsrc=size=320x240:rate=15',
      '-t',
      '3',
      '-c:v',
      'libvpx',
      '-b:v',
      '300k',
      path,
    ]);
    return { path, fileName: 'sample.webm', mimeType: 'video/webm', kind: 'video' };
  },
  audio: () => {
    const path = join(dir, 'sample.mp3');
    ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '3', path]);
    return { path, fileName: 'sample.mp3', mimeType: 'audio/mpeg', kind: 'audio' };
  },
  m4a: () => {
    const path = join(dir, 'sample.m4a');
    ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '2', '-c:a', 'aac', path]);
    return { path, fileName: 'sample.m4a', mimeType: 'audio/mp4', kind: 'audio' };
  },
  wav: () => {
    const path = join(dir, 'sample.wav');
    ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '2', path]);
    return { path, fileName: 'sample.wav', mimeType: 'audio/wav', kind: 'audio' };
  },
  ogg: () => {
    const path = join(dir, 'sample.ogg');
    ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '2', '-c:a', 'libvorbis', path]);
    return { path, fileName: 'sample.ogg', mimeType: 'audio/ogg', kind: 'audio' };
  },
  flac: () => {
    const path = join(dir, 'sample.flac');
    ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '2', path]);
    return { path, fileName: 'sample.flac', mimeType: 'audio/flac', kind: 'audio' };
  },
  docx: () =>
    office(
      'docx',
      'word/document.xml',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ),
  xlsx: () =>
    office(
      'xlsx',
      'xl/workbook.xml',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ),
  pptx: () =>
    office(
      'pptx',
      'ppt/presentation.xml',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ),
  document: () => {
    const path = join(dir, 'sample.pdf');
    writeFileSync(
      path,
      '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
    );
    return { path, fileName: 'sample.pdf', mimeType: 'application/pdf', kind: 'document' };
  },
};

const engine = new PostizEngine({
  baseUrl: POSTIZ_BASE_URL,
  apiKey: POSTIZ_API_KEY,
  timeoutMs: 60_000,
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;

try {
  const channel = (await engine.listChannels()).find((c) => c.engineChannelId === channelId);
  if (!channel) throw new Error(`Channel ${channelId} is not in the engine.`);
  const platform = channel.platform;
  console.log(
    `Channel: ${channel.name} (${channel.providerIdentifier}, DCC network: ${platform ?? 'none'})`,
  );
  const spec = platform ? NETWORKS[platform] : null;
  const takes = {
    image: (spec?.media.maxImages ?? 1) > 0,
    video: (spec?.media.maxVideos ?? 1) > 0,
    audio: (spec?.media.maxAudios ?? 0) > 0,
    document: (spec?.media.maxDocuments ?? 0) > 0,
  };
  for (const kind of kinds) {
    if (!samples[kind]) throw new Error(`Unknown kind "${kind}".`);
    const media = samples[kind]();
    if (flag('--attach-only')) {
      // The engine's own checks, with nothing sent to any network: upload the file, attach it to a DRAFT post for the channel, delete the draft.
      try {
        const stored = await engine.uploadMedia(media);
        const base = POSTIZ_BASE_URL.replace(/\/+$/, '');
        const made = await fetch(`${base}/posts`, {
          method: 'POST',
          headers: { Authorization: POSTIZ_API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'draft',
            date: new Date().toISOString(),
            shortLink: false,
            tags: [],
            posts: [
              {
                integration: { id: channelId },
                value: [
                  {
                    content: 'DCC media attach check (draft, deleted)',
                    image: [{ id: stored.id, path: stored.path }],
                  },
                ],
                settings: { __type: channel.providerIdentifier },
              },
            ],
          }),
        });
        const body = await made.text();
        if (!made.ok) {
          failures += 1;
          console.log(`${kind.padEnd(9)} ATTACH FAIL  ${media.mimeType}: ${body.slice(0, 200)}`);
        } else {
          console.log(`${kind.padEnd(9)} ATTACH OK  ${media.mimeType} (draft created and removed)`);
          const id = JSON.parse(body)?.[0]?.postId;
          if (id)
            await fetch(`${base}/posts/${id}`, {
              method: 'DELETE',
              headers: { Authorization: POSTIZ_API_KEY },
            });
        }
      } catch (error) {
        failures += 1;
        console.log(
          `${kind.padEnd(9)} ATTACH FAIL  ${error instanceof Error ? error.message : error}`,
        );
      }
      continue;
    }
    if (flag('--upload-only')) {
      // Only the engine's own upload (no network is touched, nothing is posted): proves the engine takes this file type.
      try {
        const stored = await engine.uploadMedia(media);
        console.log(`${kind.padEnd(9)} UPLOAD OK  ${media.mimeType} -> ${stored.path}`);
      } catch (error) {
        failures += 1;
        console.log(
          `${kind.padEnd(9)} UPLOAD FAIL  ${media.mimeType}: ${error instanceof Error ? error.message : error}`,
        );
      }
      continue;
    }
    if (!takes[media.kind]) {
      console.log(
        `${kind.padEnd(9)} SKIP  ${spec?.label} does not take ${media.kind} files (see the registry).`,
      );
      continue;
    }
    const started = Date.now();
    const result = await engine.publish({
      idempotencyKey: `media-verify-${kind}-${started}`,
      dccContentId: `media-verify-${kind}`,
      approvalVersion: 1,
      approverUserId: 'media-verify',
      companyId: 'media-verify',
      channelId,
      text: `DCC media test (${kind}) ${new Date().toISOString().slice(0, 16).replace('T', ' ')}`,
      media: [media],
      scheduledAt: null,
    });
    console.log(
      `${kind.padEnd(9)} accepted by the engine as ${result.engineOperationId}; waiting for its own answer ...`,
    );
    let post;
    for (let i = 0; i < 60; i += 1) {
      await sleep(5000);
      const posts = await engine.listPosts({
        from: new Date(started - 3_600_000),
        to: new Date(Date.now() + 3_600_000),
      });
      post = posts.find((p) => p.engineOperationId === result.engineOperationId);
      if (post && (post.state === 'published' || post.state === 'error')) break;
    }
    if (post?.state === 'published') {
      console.log(
        `${kind.padEnd(9)} PASS  published after ${Math.round((Date.now() - started) / 1000)} s ${post.releaseUrl ?? ''}`,
      );
    } else {
      failures += 1;
      console.log(
        `${kind.padEnd(9)} FAIL  state=${post?.state ?? 'not found'} ${String(post?.error ?? '').slice(0, 300)}`,
      );
    }
  }
} catch (error) {
  failures += 1;
  console.error(`ERROR ${error instanceof Error ? error.message : error}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exit(failures ? 1 : 0);
