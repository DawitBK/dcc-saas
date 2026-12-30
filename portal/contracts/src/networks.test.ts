import { describe, expect, it } from 'vitest';
import {
  NETWORKS,
  SOCIAL_PLATFORMS,
  checkPostForAccounts,
  checkPostForNetwork,
  networkTextLength,
  accountLinkWarnings,
  defaultNetworkSettings,
  normalizeNetworkSettings,
  networkAcceptance,
  MEDIA_TYPES,
  MEDIA_EXTENSIONS,
  MEDIA_TYPE_LABELS,
  MAX_BYTES_BY_KIND,
  MEDIA_KINDS,
} from './index';

const image = { kind: 'image' as const };
const video = { kind: 'video' as const };

describe('the registry of networks', () => {
  it('has exactly one entry for every platform DCC knows, and each entry names its own platform', () => {
    expect(Object.keys(NETWORKS).sort()).toEqual([...SOCIAL_PLATFORMS].sort());
    for (const p of SOCIAL_PLATFORMS) expect(NETWORKS[p].platform).toBe(p);
  });

  it('never offers a feature whose parent is missing (a network that has no comments cannot hide, delete or block one)', () => {
    for (const p of SOCIAL_PLATFORMS) {
      const f = NETWORKS[p].features;
      if (!f.comments) expect([f.hideComment, f.deleteComment]).toEqual([false, false]);
    }
  });

  it('keeps required settings that have no default only where a person must choose (YouTube title, Pinterest board, Discord channel)', () => {
    for (const p of SOCIAL_PLATFORMS)
      for (const field of NETWORKS[p].settings)
        if (field.required && field.default === undefined)
          expect(['title', 'board', 'channel']).toContain(field.key);
  });
});

describe('checkPostForNetwork', () => {
  it('accepts 280 Latin letters on X and refuses 281; an emoji counts twice there, so 140 fit and 141 do not', () => {
    expect(checkPostForNetwork('x', 'a'.repeat(280), [])).toEqual([]);
    expect(checkPostForNetwork('x', 'a'.repeat(281), []).map((p) => p.code)).toEqual([
      'text_too_long',
    ]);
    expect(checkPostForNetwork('x', '😀'.repeat(140), [])).toEqual([]);
    const problems = checkPostForNetwork('x', '😀'.repeat(141), []);
    expect(problems.map((p) => p.code)).toEqual(['text_too_long']);
    expect(problems[0]!.message).toContain('2 characters too long');
  });

  it('asks Instagram for a picture or a video, YouTube for a video, and nothing of Facebook', () => {
    expect(checkPostForNetwork('instagram', 'hello', []).map((p) => p.code)).toEqual([
      'media_required',
    ]);
    expect(checkPostForNetwork('instagram', 'hello', [image])).toEqual([]);
    expect(checkPostForNetwork('youtube', 'hello', []).map((p) => p.code)).toEqual([
      'video_required',
    ]);
    expect(checkPostForNetwork('youtube', 'hello', [video])).toEqual([]);
    expect(checkPostForNetwork('facebook', 'hello', [])).toEqual([]);
  });

  it('refuses pictures on YouTube, more than four pictures on X, a second video, and a mix where the network takes none', () => {
    expect(checkPostForNetwork('youtube', 'x', [video, image]).map((p) => p.code)).toContain(
      'images_not_allowed',
    );
    expect(
      checkPostForNetwork('x', 'x', [image, image, image, image, image]).map((p) => p.code),
    ).toEqual(['too_many_images']);
    expect(checkPostForNetwork('x', 'x', [video, video]).map((p) => p.code)).toEqual([
      'too_many_videos',
    ]);
    expect(checkPostForNetwork('linkedin', 'x', [image, video]).map((p) => p.code)).toEqual([
      'mixed_media',
    ]);
    expect(checkPostForNetwork('instagram', 'x', [image, video])).toEqual([]);
  });

  it('counts hashtags where the network limits them', () => {
    const many = Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(' ');
    expect(checkPostForNetwork('instagram', many, [image]).map((p) => p.code)).toEqual([
      'too_many_hashtags',
    ]);
    expect(checkPostForNetwork('facebook', many, [])).toEqual([]);
  });
});

describe('normalizeNetworkSettings', () => {
  it('fills the defaults of X and refuses nothing', () => {
    const r = normalizeNetworkSettings('x', {});
    expect(r.problems).toEqual([]);
    expect(r.settings).toMatchObject({
      who_can_reply_post: 'everyone',
      made_with_ai: false,
      paid_partnership: false,
    });
  });

  it('demands a YouTube title of 2 to 100 characters and accepts tags as text, turning them into a list', () => {
    expect(normalizeNetworkSettings('youtube', {}).problems.map((p) => p.code)).toEqual([
      'setting_required',
    ]);
    expect(normalizeNetworkSettings('youtube', { title: 'a' }).problems.map((p) => p.code)).toEqual(
      ['setting_too_short'],
    );
    expect(
      normalizeNetworkSettings('youtube', { title: 'a'.repeat(101) }).problems.map((p) => p.code),
    ).toEqual(['setting_too_long']);
    const ok = normalizeNetworkSettings('youtube', {
      title: 'Harvest week',
      tags: 'coffee, harvest ,  ',
    });
    expect(ok.problems).toEqual([]);
    expect(ok.settings).toMatchObject({
      title: 'Harvest week',
      type: 'public',
      tags: ['coffee', 'harvest'],
    });
  });

  it('counts YouTube tags the way YouTube does: all together at most 500, two more for a tag with a space', () => {
    const tags = Array.from({ length: 60 }, () => 'a b cde').join(',');
    expect(
      normalizeNetworkSettings('youtube', { title: 'ok', tags }).problems.map((p) => p.code),
    ).toEqual(['setting_too_long']);
  });

  it('refuses a value outside a list, a wrong type, and a setting the network does not have', () => {
    const r = normalizeNetworkSettings('tiktok', {
      privacy_level: 'EVERYBODY',
      comment: 'yes',
      surprise: 1,
    });
    expect(r.problems.map((p) => [p.code, p.field])).toEqual(
      expect.arrayContaining([
        ['setting_unknown', 'surprise'],
        ['setting_invalid', 'comment'],
        ['setting_invalid', 'privacy_level'],
      ]),
    );
  });

  it('shows and keeps a field only while its condition holds (the LinkedIn document title)', () => {
    expect(
      normalizeNetworkSettings('linkedin', { carousel_name: 'x' }).settings,
    ).not.toHaveProperty('carousel_name');
    expect(
      normalizeNetworkSettings('linkedin', {
        post_as_images_carousel: true,
        carousel_name: 'Our year',
      }).settings,
    ).toMatchObject({
      post_as_images_carousel: true,
      carousel_name: 'Our year',
    });
  });

  it('is idempotent: what it returns is accepted again, unchanged', () => {
    for (const p of SOCIAL_PLATFORMS) {
      // The settings a person must choose (no default) are given; everything else is left to its default.
      const chosen: Record<string, Record<string, string>> = {
        youtube: { title: 'A title' },
        pinterest: { board: 'Our board' },
        discord: { channel: '123456' },
      };
      const first = normalizeNetworkSettings(p, chosen[p] ?? {});
      expect(first.problems).toEqual([]);
      expect(normalizeNetworkSettings(p, first.settings)).toEqual(first);
      expect(
        Object.keys(defaultNetworkSettings(p)).every(
          (k) => k in first.settings || NETWORKS[p].settings.find((f) => f.key === k)?.showWhen,
        ),
      ).toBe(true);
    }
  });
});

describe('normalizeNetworkSettings, for a draft', () => {
  it('lets a draft keep a missing or short required setting but still refuses a wrong one', () => {
    expect(normalizeNetworkSettings('youtube', {}, { partial: true }).problems).toEqual([]);
    expect(normalizeNetworkSettings('youtube', { title: 'a' }, { partial: true }).problems).toEqual(
      [],
    );
    expect(
      normalizeNetworkSettings(
        'youtube',
        { title: 'a'.repeat(101) },
        { partial: true },
      ).problems.map((p) => p.code),
    ).toEqual(['setting_too_long']);
    expect(
      normalizeNetworkSettings('youtube', { type: 'everybody' }, { partial: true }).problems.map(
        (p) => p.code,
      ),
    ).toEqual(['setting_invalid']);
  });
});

describe('the networks beyond the first six (DCC is not tied to six)', () => {
  it('knows Threads, Bluesky, Mastodon, Telegram, Pinterest and Discord, each with its own limit', () => {
    expect(NETWORKS.bluesky.textLimit).toBe(300);
    expect(NETWORKS.threads.textLimit).toBe(500);
    expect(NETWORKS.discord.textLimit).toBe(2000);
    expect(checkPostForNetwork('bluesky', 'a'.repeat(301), []).map((p) => p.code)).toEqual([
      'text_too_long',
    ]);
  });

  it('Pinterest needs a picture or a video and a board; Discord needs a channel', () => {
    expect(checkPostForNetwork('pinterest', 'A pin', []).map((p) => p.code)).toContain(
      'media_required',
    );
    expect(normalizeNetworkSettings('pinterest', {}).problems.map((p) => p.field)).toEqual([
      'board',
    ]);
    expect(normalizeNetworkSettings('discord', {}).problems.map((p) => p.field)).toEqual([
      'channel',
    ]);
    expect(normalizeNetworkSettings('discord', { channel: '42' }).problems).toEqual([]);
  });

  it('does not promise what the engine cannot do: no comments, hiding, deleting or take-down yet', () => {
    for (const p of ['threads', 'mastodon', 'telegram', 'pinterest', 'discord'] as const) {
      const f = NETWORKS[p].features;
      expect([f.comments, f.directMessages, f.hideComment, f.deleteComment, f.removePost]).toEqual([
        false,
        false,
        false,
        false,
        false,
      ]);
      expect(f.schedule).toBe(true);
    }
  });

  it('offers on Bluesky exactly what the engine does there: replies, hiding, blocking and take-down, but not deleting other people’s replies or messages', () => {
    const f = NETWORKS.bluesky.features;
    expect([f.comments, f.hideComment, f.blockPerson, f.removePost]).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect([f.directMessages, f.deleteComment]).toEqual([false, false]);
  });
});

describe('audio files and documents (only the networks that take them)', () => {
  const audio = { kind: 'audio' as const, mimeType: 'audio/mpeg' };
  const pdf = { kind: 'document' as const, mimeType: 'application/pdf' };
  const word = {
    kind: 'document' as const,
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };
  type Media = Parameters<typeof checkPostForNetwork>[2];
  type Platform = Parameters<typeof checkPostForNetwork>[0];
  const codes = (platform: Platform, media: Media) =>
    checkPostForNetwork(platform, 'hello', media).map((p) => p.code);

  it('refuses audio and documents on the networks that take only pictures and videos, saying who does take documents', () => {
    const only: Platform[] = [
      'facebook',
      'instagram',
      'x',
      'youtube',
      'tiktok',
      'bluesky',
      'threads',
      'pinterest',
    ];
    for (const platform of only) {
      const found = codes(platform, [audio, pdf]);
      expect(found, platform).toContain('audio_not_allowed');
      expect(found, platform).toContain('documents_not_allowed');
    }
    const message = checkPostForNetwork('bluesky', 'hello', [pdf])[0]!.message;
    expect(message).toContain('LinkedIn');
    expect(message).toContain('Telegram');
    expect(message).toContain('Discord');
  });

  it('LinkedIn takes one PDF, on its own, and no other document type', () => {
    expect(codes('linkedin', [pdf])).toEqual([]);
    expect(codes('linkedin', [pdf, pdf])).toContain('too_many_documents');
    expect(codes('linkedin', [word])).toContain('document_type_not_allowed');
    expect(codes('linkedin', [pdf, image])).toContain('mixed_files');
    expect(codes('linkedin', [audio])).toContain('audio_not_allowed');
  });

  it('Telegram and Discord take audio and every document type with pictures and videos; Mastodon takes one audio file on its own', () => {
    for (const platform of ['telegram', 'discord'] as const) {
      expect(codes(platform, [audio, pdf, word, image, video]), platform).toEqual([]);
      expect(
        codes(
          platform,
          Array.from({ length: 11 }, () => pdf),
        ),
        platform,
      ).toContain('too_many_documents');
    }
    expect(codes('mastodon', [audio])).toEqual([]);
    expect(codes('mastodon', [audio, audio])).toContain('too_many_audios');
    expect(codes('mastodon', [audio, image])).toContain('mixed_files');
    expect(codes('mastodon', [pdf])).toContain('documents_not_allowed');
  });

  it('what a network accepts is readable for a person choosing where a file can go', () => {
    expect(networkAcceptance('linkedin')).toMatchObject({ documents: 1, audios: 0 });
    expect(networkAcceptance('telegram')).toMatchObject({ documents: 10, audios: 10 });
    expect(networkAcceptance('x')).toMatchObject({ documents: 0, audios: 0 });
  });

  it('every file type, kind, name ending, size limit and label agree with each other (three layers read these)', () => {
    for (const [mime, kind] of Object.entries(MEDIA_TYPES)) {
      expect(MEDIA_KINDS).toContain(kind);
      expect(MEDIA_TYPE_LABELS[mime], mime).toBeTruthy();
    }
    for (const kind of MEDIA_KINDS) {
      expect(Object.values(MEDIA_TYPES), kind).toContain(kind);
      expect(Object.values(MEDIA_EXTENSIONS), kind).toContain(kind);
      expect(MAX_BYTES_BY_KIND[kind], kind).toBeGreaterThan(0);
    }
  });
});

describe('video types per network (the engine recognises a video by its .mp4 ending)', () => {
  const mov = { kind: 'video' as const, mimeType: 'video/quicktime' };
  const webm = { kind: 'video' as const, mimeType: 'video/webm' };
  const mp4 = { kind: 'video' as const, mimeType: 'video/mp4' };
  type Platform = Parameters<typeof checkPostForNetwork>[0];
  const codes = (platform: Platform, media: Parameters<typeof checkPostForNetwork>[2]) =>
    checkPostForNetwork(platform, 'hello', media).map((p) => p.code);

  it('MP4 goes to every network that takes video', () => {
    for (const platform of Object.keys(NETWORKS) as Platform[]) {
      if (NETWORKS[platform].media.maxVideos > 0)
        expect(codes(platform, [mp4]), platform).not.toContain('video_type_not_allowed');
    }
  });

  it('MOV and WebM are refused with a plain reason where the engine cannot send them', () => {
    for (const platform of [
      'facebook',
      'instagram',
      'linkedin',
      'youtube',
      'tiktok',
      'x',
      'bluesky',
    ] as const) {
      expect(codes(platform, [mov]), platform).toContain('video_type_not_allowed');
      expect(codes(platform, [webm]), platform).toContain('video_type_not_allowed');
    }
    expect(checkPostForNetwork('bluesky', 'hello', [mov])[0]!.message).toContain('MP4');
  });

  it('Telegram, Discord and Mastodon take MOV and WebM', () => {
    for (const platform of ['telegram', 'discord', 'mastodon'] as const)
      expect(codes(platform, [mov]), platform).not.toContain('video_type_not_allowed');
  });
});

describe('checkPostForAccounts (the list that keeps "Submit for review" shut)', () => {
  const x = { id: 'a1', displayName: 'Group on X', platform: 'x' as const };
  const insta = { id: 'a2', displayName: 'Coffee on Instagram', platform: 'instagram' as const };
  const facebook = { id: 'a3', displayName: 'Coffee on Facebook', platform: 'facebook' as const };

  it('is empty when every chosen account is fine', () => {
    expect(checkPostForAccounts([x, facebook], 'hello', [])).toEqual([]);
    expect(checkPostForAccounts([insta], 'hello', [image])).toEqual([]);
  });

  it('names the account and the problem: over-long text for X, no picture for Instagram', () => {
    const found = checkPostForAccounts([x, insta, facebook], 'a'.repeat(281), []);
    expect(found.map((f) => f.accountName)).toEqual(['Group on X', 'Coffee on Instagram']);
    expect(found[0]!.problems.map((p) => p.code)).toEqual(['text_too_long']);
    expect(found[1]!.problems.map((p) => p.code)).toContain('media_required');
  });

  it('judges the own text of an account, not the post text, where there is one', () => {
    const long = 'a'.repeat(281);
    expect(checkPostForAccounts([x], long, [], {}, { a1: 'short own text' })).toEqual([]);
    expect(
      checkPostForAccounts([x], 'short', [], {}, { a1: long }).map((f) => f.accountId),
    ).toEqual(['a1']);
  });

  it('gives exactly what the server checks (the same two functions, in the same order)', () => {
    const [found] = checkPostForAccounts([x], 'a'.repeat(300), []);
    expect(found!.problems).toEqual([
      ...checkPostForNetwork('x', 'a'.repeat(300), []),
      ...normalizeNetworkSettings('x', defaultNetworkSettings('x')).problems,
    ]);
  });
});

describe('how each network counts a post (premortem PM-16)', () => {
  // 140 Amharic letters is 280 on X: its limit. One more is refused there, while Bluesky (counted one by one) takes it.
  const amharic = (n: number) => 'ሰላም'.repeat(Math.ceil(n / 3)).slice(0, n);

  it('X counts every Ethiopic letter twice, so an Amharic post over 140 letters is refused there only', () => {
    expect(networkTextLength('x', amharic(140))).toBe(280);
    expect(checkPostForNetwork('x', amharic(140), [])).toEqual([]);
    expect(checkPostForNetwork('x', amharic(141), []).map((p) => p.code)).toEqual([
      'text_too_long',
    ]);
    expect(checkPostForNetwork('bluesky', amharic(141), [])).toEqual([]);
    expect(networkTextLength('bluesky', amharic(141))).toBe(141);
  });

  it('X counts Latin letters once, an emoji twice and every link as 23, however long the link is', () => {
    expect(networkTextLength('x', 'a'.repeat(280))).toBe(280);
    expect(checkPostForNetwork('x', 'a'.repeat(281), []).map((p) => p.code)).toEqual([
      'text_too_long',
    ]);
    expect(networkTextLength('x', 'Hi 😀')).toBe(3 + 2);
    expect(networkTextLength('x', 'https://example.org/a/very/long/path?with=query&and=more')).toBe(
      23,
    );
    expect(networkTextLength('x', 'See https://a.co/x')).toBe(4 + 23);
  });

  it('every other network still counts one letter, one emoji as one', () => {
    for (const p of SOCIAL_PLATFORMS.filter((n) => n !== 'x'))
      expect(networkTextLength(p, 'ሰላም 😀')).toBe(5);
  });
});

describe('the public link of an account (premortem PM-08)', () => {
  it('names a Facebook personal profile or unnamed page link, and accepts a named Page', () => {
    expect(
      accountLinkWarnings('facebook', 'https://www.facebook.com/profile.php?id=100012345'),
    ).toHaveLength(1);
    expect(
      accountLinkWarnings('facebook', 'https://m.facebook.com/people/Some-One/100012345/'),
    ).toHaveLength(1);
    expect(accountLinkWarnings('facebook', 'https://www.facebook.com/ExampleCorpGroup')).toEqual(
      [],
    );
  });

  it('warns when the link is on another network, says nothing when empty, and never judges a Mastodon server', () => {
    expect(accountLinkWarnings('x', 'https://www.facebook.com/ExampleCorpGroup')[0]).toContain(
      'not on X',
    );
    expect(accountLinkWarnings('x', 'https://twitter.com/examplecorp')).toEqual([]);
    expect(accountLinkWarnings('instagram', '')).toEqual([]);
    expect(accountLinkWarnings('instagram', null)).toEqual([]);
    expect(accountLinkWarnings('facebook', 'not a link')).toEqual([]);
    expect(accountLinkWarnings('mastodon', 'https://mastodon.social/@examplecorp')).toEqual([]);
  });
});
