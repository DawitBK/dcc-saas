import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  NETWORKS,
  checkPostForNetwork,
  normalizeNetworkSettings,
  type MediaLike,
  type SocialPlatform,
} from '@dcc/contracts';
import { sniffMediaType } from '../src/modules/content/media.service';

/**
 * `scripts/demo/seed-sample-data.mjs` is the first thing a tester runs. On 2026-12-24 it stopped half-way on an empty copy: it sent an
 * Instagram post with no picture for approval, which DCC refuses since the network checks exist. What it attaches now comes from each
 * network's own entry, so a network whose rules change shows up here and not on a tester's laptop.
 */
const load = () =>
  import(pathToFileURL(resolve(__dirname, '../../../scripts/demo/sample-media.mjs')).href);

describe('the sample data attaches what each network needs', () => {
  it.each(Object.keys(NETWORKS) as SocialPlatform[])('%s accepts the sample post', async (key) => {
    const { neededFor } = await load();
    const { file, settings } = neededFor(NETWORKS[key], 'Sample company');
    const media: MediaLike[] = file
      ? [{ kind: file.type.startsWith('video') ? 'video' : 'image', mimeType: file.type }]
      : [];
    expect(checkPostForNetwork(key, 'A short sample post.', media)).toEqual([]);
    expect(normalizeNetworkSettings(key, settings).problems).toEqual([]);
  });

  it('uses real files, not renamed ones', async () => {
    const { SAMPLE_PICTURE, SAMPLE_VIDEO } = await load();
    expect(sniffMediaType(SAMPLE_PICTURE.bytes.subarray(0, 64))).toBe('image/png');
    expect(sniffMediaType(SAMPLE_VIDEO.bytes.subarray(0, 64))).toBe('video/mp4');
  });
});
