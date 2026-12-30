import type { MediaKind } from './api';
import { MEDIA_TYPE_LABELS } from './api';
import type { SocialPlatform } from './platforms';

/**
 * The one registry of the networks DCC knows (the six planned ones and the others the engine can post to). Everything that depends on WHICH network a post goes to is read from here: the limits, the media a
 * network requires, what it lets DCC do afterwards, and the settings its API asks for. The back end checks a post against it (submit and
 * publish), the front end uses the same functions for the preview and the composer, and the engine page shows the "what can it do" table.
 * Adding a network = one entry here, one value in `SOCIAL_PLATFORMS`, one provider mapping in the engine client, one label in the front end and one migration for the database check.
 *
 * The values are the networks' own published limits and API rules (checked against their developer documentation in November 2026). They
 * are guidance that DCC enforces so that a post is never approved and then refused by the network; the network itself stays the final judge.
 */

export type NetworkMediaRule = 'none' | 'any' | 'video';

export type NetworkSettingValue = string | boolean | string[];

export interface NetworkSettingOption {
  value: string;
  label: string;
}

/** One setting the network's API asks for, described so a screen can draw the field and the back end can check it. */
export interface NetworkSettingField {
  key: string;
  label: string;
  kind: 'select' | 'toggle' | 'text' | 'tags';
  options?: NetworkSettingOption[];
  required?: boolean;
  /** Used when the person leaves the field alone. A required field without a default must be chosen. */
  default?: NetworkSettingValue;
  minLength?: number;
  maxLength?: number;
  /** For `tags`: the most characters all tags may add up to. */
  maxTotalLength?: number;
  help?: string;
  /** Shown and checked only while another setting has this value. */
  showWhen?: { key: string; equals: string | boolean };
}

/** What a network lets DCC do once a post exists or a message arrives. `false` is honest: the network offers no way, so DCC says so. */
export interface NetworkFeatures {
  /** Comments under our posts can be read and answered. */
  comments: boolean;
  /** Direct messages can be read and answered. */
  directMessages: boolean;
  /** A comment can be hidden from the public. */
  hideComment: boolean;
  /** A comment can be deleted. */
  deleteComment: boolean;
  /** A person can be blocked from the account. */
  blockPerson: boolean;
  /** A published post can be removed through the network's API. When false, a person removes it in the network and DCC records it. */
  removePost: boolean;
  /** The engine can hold the post and send it at a planned time. */
  schedule: boolean;
  /** Account and post figures can be read. */
  analytics: boolean;
}

export interface NetworkSpec {
  platform: SocialPlatform;
  label: string;
  /** What the account is called on that network, for plain sentences ("page", "channel"). */
  accountNoun: string;
  /** The longest text, in characters. */
  textLimit: number;
  /** Roughly where the network cuts the text and shows "see more". null = it shows all of it. */
  textCutoff: number | null;
  /** Most hashtags the network accepts in one post. null = no stated limit. */
  maxHashtags: number | null;
  media: {
    rule: NetworkMediaRule;
    maxImages: number;
    maxVideos: number;
    /** Pictures and videos in one post. */
    mixed: boolean;
    /** Audio files and documents: only the few networks that take them as attachments say so (0 or absent = not accepted). */
    maxAudios?: number;
    maxDocuments?: number;
    /** When the network takes only some document types (LinkedIn: PDF), which. Absent = every document type DCC accepts. */
    documentTypes?: readonly string[];
    /**
     * Which video types the engine can send to this network. Absent = MP4 only: the engine's providers recognise a video by its ".mp4" ending
     * (read from their code, 2026-12-01), so a .mov or .webm would be treated as a picture and fail. Telegram, Discord and Mastodon take the
     * other types (Telegram sends by the detected type, Discord sends attachments, Mastodon uploads any media file).
     */
    videoTypes?: readonly string[];
  };
  features: NetworkFeatures;
  settings: NetworkSettingField[];
  /** Facts a person should know that no field can say. */
  notes: string[];
}

const VISIBILITY: NetworkSettingOption[] = [
  { value: 'post', label: 'A normal post' },
  { value: 'story', label: 'A story (disappears after a day)' },
];

/**
 * What DCC offers for a network the engine can post to but whose comments, messages and take-downs the engine does not read yet. Nothing here
 * is promised that the engine cannot do: a person answers, hides or removes on the network itself and DCC records it. When the engine gains a
 * reader or actions for a network, change that network's entry to say so.
 */
const NO_INBOX_FEATURES: NetworkFeatures = {
  comments: false,
  directMessages: false,
  hideComment: false,
  deleteComment: false,
  blockPerson: false,
  removePost: false,
  schedule: true,
  analytics: false,
};

const MP4_ONLY: readonly string[] = ['video/mp4'];
const ANY_VIDEO: readonly string[] = ['video/mp4', 'video/quicktime', 'video/webm'];

export const NETWORKS: Record<SocialPlatform, NetworkSpec> = {
  facebook: {
    platform: 'facebook',
    label: 'Facebook',
    accountNoun: 'page',
    textLimit: 63206,
    textCutoff: 480,
    maxHashtags: null,
    media: { rule: 'none', maxImages: 10, maxVideos: 1, mixed: false },
    features: {
      comments: true,
      directMessages: true,
      hideComment: true,
      deleteComment: true,
      blockPerson: true,
      removePost: true,
      schedule: true,
      analytics: true,
    },
    settings: [
      {
        key: 'post_type',
        label: 'Kind of post',
        kind: 'select',
        options: VISIBILITY,
        default: 'post',
      },
      {
        key: 'title',
        label: 'Video title',
        kind: 'text',
        maxLength: 100,
        help: 'Only used when the post carries a video.',
      },
      {
        key: 'url',
        label: 'Link to show with the post',
        kind: 'text',
        maxLength: 2000,
        help: 'Optional. A full address starting with https://.',
      },
    ],
    notes: [
      'Direct messages need a separate Meta review of the app.',
      'A page needs an owner and an administrator with full control.',
    ],
  },
  instagram: {
    platform: 'instagram',
    label: 'Instagram',
    accountNoun: 'account',
    textLimit: 2200,
    textCutoff: 125,
    maxHashtags: 30,
    media: { rule: 'any', maxImages: 10, maxVideos: 10, mixed: true },
    features: {
      comments: true,
      directMessages: true,
      hideComment: true,
      deleteComment: true,
      blockPerson: false,
      removePost: false,
      schedule: true,
      analytics: true,
    },
    settings: [
      {
        key: 'post_type',
        label: 'Kind of post',
        kind: 'select',
        options: VISIBILITY,
        default: 'post',
        required: true,
      },
    ],
    notes: [
      'Every post needs a picture or a video.',
      'The account must be a business or creator account linked to a Facebook page.',
      'Instagram offers no way to delete a post through its API: a person removes it in the app.',
    ],
  },
  linkedin: {
    platform: 'linkedin',
    label: 'LinkedIn',
    accountNoun: 'page',
    textLimit: 3000,
    textCutoff: 210,
    maxHashtags: null,
    media: {
      rule: 'none',
      maxImages: 9,
      maxVideos: 1,
      mixed: false,
      maxDocuments: 1,
      documentTypes: ['application/pdf'],
    },
    features: {
      comments: true,
      directMessages: false,
      hideComment: false,
      deleteComment: true,
      blockPerson: false,
      removePost: true,
      schedule: true,
      analytics: true,
    },
    settings: [
      {
        key: 'post_as_images_carousel',
        label: 'Show the pictures as a swipeable document',
        kind: 'toggle',
        default: false,
      },
      {
        key: 'carousel_name',
        label: 'Title of the document',
        kind: 'text',
        maxLength: 100,
        showWhen: { key: 'post_as_images_carousel', equals: true },
      },
    ],
    notes: [
      'A document post takes one PDF (no pictures or video with it). Posting as a Company Page needs LinkedIn’s Community Management API.',
      'Company pages need LinkedIn’s Community Management access.',
      'LinkedIn does not offer direct messages for pages.',
    ],
  },
  youtube: {
    platform: 'youtube',
    label: 'YouTube',
    accountNoun: 'channel',
    textLimit: 5000,
    textCutoff: 160,
    maxHashtags: 15,
    media: { rule: 'video', maxImages: 0, maxVideos: 1, mixed: false },
    features: {
      comments: true,
      directMessages: false,
      hideComment: true,
      deleteComment: true,
      blockPerson: true,
      removePost: true,
      schedule: true,
      analytics: true,
    },
    settings: [
      {
        key: 'title',
        label: 'Video title',
        kind: 'text',
        required: true,
        minLength: 2,
        maxLength: 100,
      },
      {
        key: 'type',
        label: 'Who can see it',
        kind: 'select',
        required: true,
        default: 'public',
        options: [
          { value: 'public', label: 'Everyone' },
          { value: 'unlisted', label: 'Only people with the link' },
          { value: 'private', label: 'Only the channel (private)' },
        ],
      },
      {
        key: 'tags',
        label: 'Tags',
        kind: 'tags',
        maxTotalLength: 500,
        help: 'Separate with commas. All tags together may not pass 500 characters.',
      },
    ],
    notes: [
      'The text of the post is the video description.',
      'A Google project in “testing” mode loses its connection after seven days.',
    ],
  },
  tiktok: {
    platform: 'tiktok',
    label: 'TikTok',
    accountNoun: 'account',
    textLimit: 2200,
    textCutoff: 100,
    maxHashtags: null,
    media: { rule: 'any', maxImages: 10, maxVideos: 1, mixed: false },
    features: {
      comments: false,
      directMessages: false,
      hideComment: false,
      deleteComment: false,
      blockPerson: false,
      removePost: false,
      schedule: true,
      analytics: true,
    },
    settings: [
      { key: 'title', label: 'Title', kind: 'text', maxLength: 90 },
      {
        key: 'privacy_level',
        label: 'Who can see it',
        kind: 'select',
        required: true,
        default: 'PUBLIC_TO_EVERYONE',
        options: [
          { value: 'PUBLIC_TO_EVERYONE', label: 'Everyone' },
          { value: 'MUTUAL_FOLLOW_FRIENDS', label: 'Friends (people who follow each other)' },
          { value: 'FOLLOWER_OF_CREATOR', label: 'Followers' },
          { value: 'SELF_ONLY', label: 'Only the account' },
        ],
      },
      {
        key: 'content_posting_method',
        label: 'How to send it',
        kind: 'select',
        required: true,
        default: 'DIRECT_POST',
        options: [
          { value: 'DIRECT_POST', label: 'Publish now' },
          { value: 'UPLOAD', label: 'Send to the account’s drafts' },
        ],
      },
      { key: 'comment', label: 'Allow comments', kind: 'toggle', default: true },
      { key: 'duet', label: 'Allow duets (videos)', kind: 'toggle', default: true },
      { key: 'stitch', label: 'Allow stitches (videos)', kind: 'toggle', default: true },
      {
        key: 'autoAddMusic',
        label: 'Let TikTok add music (picture posts)',
        kind: 'select',
        default: 'no',
        options: [
          { value: 'no', label: 'No' },
          { value: 'yes', label: 'Yes' },
        ],
      },
      {
        key: 'video_made_with_ai',
        label: 'Label as made with AI (videos)',
        kind: 'toggle',
        default: false,
      },
      {
        key: 'brand_content_toggle',
        label: 'Paid partnership: promotes another brand',
        kind: 'toggle',
        default: false,
      },
      {
        key: 'brand_organic_toggle',
        label: 'Promotes the account’s own business',
        kind: 'toggle',
        default: false,
      },
    ],
    notes: [
      'TikTok’s posting API offers no comments and no messages: an inbox there is not possible.',
      'TikTok offers no way to delete a post through its API: a person removes it in the app.',
      'TikTok reviews the app before posting is allowed, and the page that serves the pictures must be public HTTPS.',
    ],
  },
  x: {
    platform: 'x',
    label: 'X',
    accountNoun: 'account',
    textLimit: 280,
    textCutoff: null,
    maxHashtags: null,
    media: { rule: 'none', maxImages: 4, maxVideos: 1, mixed: false },
    features: {
      comments: true,
      directMessages: true,
      hideComment: true,
      deleteComment: false,
      blockPerson: true,
      removePost: true,
      schedule: true,
      analytics: true,
    },
    settings: [
      {
        key: 'who_can_reply_post',
        label: 'Who can reply',
        kind: 'select',
        required: true,
        default: 'everyone',
        options: [
          { value: 'everyone', label: 'Everyone' },
          { value: 'following', label: 'People the account follows' },
          { value: 'mentionedUsers', label: 'Only people mentioned' },
          { value: 'verified', label: 'Verified accounts' },
          { value: 'subscribers', label: 'Subscribers' },
        ],
      },
      { key: 'made_with_ai', label: 'Label as made with AI', kind: 'toggle', default: false },
      {
        key: 'paid_partnership',
        label: 'Label as a paid partnership',
        kind: 'toggle',
        default: false,
      },
      {
        key: 'community',
        label: 'Community address',
        kind: 'text',
        maxLength: 200,
        help: 'Optional, for example https://x.com/i/communities/1493446837214187523.',
      },
    ],
    notes: [
      'Reading and answering replies costs money on X: every read is billed by X.',
      'The standard limit is 280 characters.',
    ],
  },
  threads: {
    platform: 'threads',
    label: 'Threads',
    accountNoun: 'account',
    textLimit: 500,
    textCutoff: null,
    maxHashtags: null,
    media: { rule: 'none', maxImages: 20, maxVideos: 1, mixed: true },
    features: NO_INBOX_FEATURES,
    settings: [],
    notes: [
      'Threads allows one topic tag per post.',
      'DCC cannot read or moderate replies on Threads yet: the engine has no inbox for it.',
    ],
  },
  bluesky: {
    platform: 'bluesky',
    label: 'Bluesky',
    accountNoun: 'account',
    textLimit: 300,
    textCutoff: null,
    maxHashtags: null,
    media: { rule: 'none', maxImages: 4, maxVideos: 1, mixed: false },
    // What the engine does on Bluesky: reads and answers replies, hides a reply, blocks a person, deletes the account's own post
    // (engine pull requests 6 and 8). Not offered: deleting other people's replies (Bluesky has no such call) and direct messages.
    features: {
      comments: true,
      directMessages: false,
      hideComment: true,
      deleteComment: false,
      blockPerson: true,
      removePost: true,
      schedule: true,
      analytics: false,
    },
    settings: [],
    notes: [
      'The limit is 300 characters, counted as Bluesky counts them.',
      'DCC reads and answers replies on Bluesky, can hide a reply and block a person, and can take a post down. Bluesky does not let an account delete other people’s replies, and the engine does not read Bluesky direct messages.',
    ],
  },
  mastodon: {
    platform: 'mastodon',
    label: 'Mastodon',
    accountNoun: 'account',
    textLimit: 500,
    textCutoff: null,
    maxHashtags: null,
    media: {
      rule: 'none',
      maxImages: 4,
      maxVideos: 1,
      mixed: false,
      maxAudios: 1,
      videoTypes: ANY_VIDEO,
    },
    features: NO_INBOX_FEATURES,
    settings: [],
    notes: [
      'One audio file can go in a post, on its own. The server it is posted to sets the file size limit.',
      'The limit is the server’s own: 500 characters is the usual one, some servers allow more.',
      'DCC cannot read or moderate replies on Mastodon yet: the engine has no inbox for it.',
    ],
  },
  telegram: {
    platform: 'telegram',
    label: 'Telegram',
    accountNoun: 'channel',
    textLimit: 4096,
    textCutoff: null,
    maxHashtags: null,
    media: {
      rule: 'none',
      maxImages: 10,
      maxVideos: 10,
      mixed: true,
      maxAudios: 10,
      maxDocuments: 10,
      videoTypes: ANY_VIDEO,
    },
    features: NO_INBOX_FEATURES,
    settings: [],
    notes: [
      'Audio files and documents (PDF, Word, Excel, PowerPoint) are sent as files. Telegram’s bot upload limit is 50 MB.',
      'Telegram cuts a text that has a picture or a video attached at 1024 characters: keep it short when you attach media.',
      'DCC cannot read or moderate replies on Telegram yet: the engine has no inbox for it.',
    ],
  },
  pinterest: {
    platform: 'pinterest',
    label: 'Pinterest',
    accountNoun: 'profile',
    textLimit: 500,
    textCutoff: null,
    maxHashtags: 20,
    media: { rule: 'any', maxImages: 1, maxVideos: 1, mixed: false },
    features: NO_INBOX_FEATURES,
    settings: [
      {
        key: 'board',
        label: 'Board',
        kind: 'text',
        required: true,
        maxLength: 100,
        help: 'The name or id of the board the pin is saved to. Pinterest refuses a pin without one.',
      },
      { key: 'title', label: 'Pin title', kind: 'text', maxLength: 100 },
      { key: 'link', label: 'Link the pin opens', kind: 'text', maxLength: 500 },
    ],
    notes: [
      'Every pin needs a picture or a video.',
      'DCC cannot read or moderate replies on Pinterest yet: the engine has no inbox for it.',
    ],
  },
  discord: {
    platform: 'discord',
    label: 'Discord',
    accountNoun: 'server channel',
    textLimit: 2000,
    textCutoff: null,
    maxHashtags: null,
    media: {
      rule: 'none',
      maxImages: 10,
      maxVideos: 10,
      mixed: true,
      maxAudios: 10,
      maxDocuments: 10,
      videoTypes: ANY_VIDEO,
    },
    features: NO_INBOX_FEATURES,
    settings: [
      {
        key: 'channel',
        label: 'Channel',
        kind: 'text',
        required: true,
        maxLength: 100,
        help: 'The id of the channel the message is posted in.',
      },
    ],
    notes: [
      'Audio files and documents are sent as attachments. The server decides the size limit (often 25 MB).',
      'The text limit is 2000 characters.',
      'DCC cannot read or moderate replies on Discord yet: the engine has no inbox for it.',
    ],
  },
};

export function networkSpec(platform: SocialPlatform): NetworkSpec {
  return NETWORKS[platform];
}

export interface NetworkProblem {
  /** A stable code a screen or a test can match on. */
  code:
    | 'text_too_long'
    | 'media_required'
    | 'video_required'
    | 'too_many_images'
    | 'too_many_videos'
    | 'mixed_media'
    | 'audio_not_allowed'
    | 'too_many_audios'
    | 'documents_not_allowed'
    | 'too_many_documents'
    | 'document_type_not_allowed'
    | 'mixed_files'
    | 'video_type_not_allowed'
    | 'images_not_allowed'
    | 'too_many_hashtags'
    | 'setting_required'
    | 'setting_invalid'
    | 'setting_too_long'
    | 'setting_too_short'
    | 'setting_unknown';
  /** The setting concerned, when there is one. */
  field?: string;
  /** Plain words for the person who has to fix it. */
  message: string;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const NETWORK_MESSAGES = {
  textTooLong: (label: string, over: number) =>
    `The text is ${over} ${plural(over, 'character', 'characters')} too long for ${label}.`,
  mediaRequired: (label: string) => `${label} needs a picture or a video. None is attached.`,
  videoRequired: (label: string) => `${label} needs a video. None is attached.`,
  tooManyImages: (label: string, max: number) =>
    `${label} takes at most ${max} ${plural(max, 'picture', 'pictures')} in one post.`,
  tooManyVideos: (label: string, max: number) =>
    max === 1
      ? `${label} takes only one video in a post.`
      : `${label} takes at most ${max} videos in a post.`,
  mixedMedia: (label: string) => `${label} does not take pictures and a video in the same post.`,
  imagesNotAllowed: (label: string) => `${label} takes a video only, not pictures.`,
  audioNotAllowed: (label: string) => `${label} does not take audio files. Use a video instead.`,
  tooManyAudios: (label: string, max: number) =>
    max === 1
      ? `${label} takes only one audio file in a post.`
      : `${label} takes at most ${max} audio files in a post.`,
  documentsNotAllowed: (label: string, takers: string) =>
    `${label} does not take documents (PDF, Word, Excel, PowerPoint). ${takers}`,
  tooManyDocuments: (label: string, max: number) =>
    max === 1
      ? `${label} takes only one document in a post.`
      : `${label} takes at most ${max} documents in a post.`,
  documentTypeNotAllowed: (label: string, allowed: string) =>
    `${label} takes only ${allowed} as a document.`,
  videoTypeNotAllowed: (label: string, allowed: string) =>
    `${label} takes ${allowed} only. Convert the video to MP4 first.`,
  mixedFiles: (label: string) =>
    `${label} does not take audio files or documents together with pictures or videos in the same post.`,
  tooManyHashtags: (label: string, max: number) =>
    `${label} takes at most ${max} hashtags in one post.`,
  settingRequired: (field: string) => `Choose or fill in “${field}”.`,
  settingInvalid: (field: string) => `“${field}” has a value this network does not accept.`,
  settingTooLong: (field: string, max: number) => `“${field}” may have at most ${max} characters.`,
  settingTooShort: (field: string, min: number) => `“${field}” needs at least ${min} characters.`,
  settingUnknown: (key: string) => `“${key}” is not a setting of this network.`,
};

const HASHTAG = /(^|\s)#[\p{L}\p{N}_]+/gu;

export interface MediaLike {
  kind: MediaKind;
  /** What the file really is. Needed only for the networks that take some document types and not others. */
  mimeType?: string;
}

/** The networks that take documents, in words, for the message to someone who tried one elsewhere. */
export function documentTakers(): string {
  const takers = Object.values(NETWORKS)
    .filter((n) => (n.media.maxDocuments ?? 0) > 0)
    .map((n) => n.label);
  return takers.length ? `Documents can go to ${takers.join(', ')}.` : '';
}

/** What a network takes besides text, for a person choosing where a file can go: counts of 0 mean "not accepted". */
export function networkAcceptance(platform: SocialPlatform): {
  images: number;
  videos: number;
  audios: number;
  documents: number;
} {
  const m = NETWORKS[platform].media;
  return {
    images: m.maxImages,
    videos: m.maxVideos,
    audios: m.maxAudios ?? 0,
    documents: m.maxDocuments ?? 0,
  };
}

/** How long the text is, the way a person counts it (one letter or emoji = one). */
export function textLength(text: string): number {
  return [...text.trim()].length;
}

/** X (twitter-text, config v3): a letter counts 1 or 2, and a link always counts 23 however long it is. */
const X_LINK = /https?:\/\/[^\s]+/g;
const X_LINK_WEIGHT = 23;
const xWeight = (codePoint: number): number =>
  codePoint <= 4351 ||
  (codePoint >= 8192 && codePoint <= 8205) ||
  (codePoint >= 8208 && codePoint <= 8223) ||
  (codePoint >= 8242 && codePoint <= 8247)
    ? 1
    : 2;

/**
 * How long the text is the way THIS network counts it against its limit (premortem PM-16). Most networks count one letter as one; X gives
 * two to every letter outside the Latin range (Ethiopic, Arabic, Chinese, emoji) and 23 to every link, so an Amharic post of 200 letters
 * is 400 on X and is refused there. Counting the plain way would let DCC approve a post the network then rejects.
 */
export function networkTextLength(platform: SocialPlatform, text: string): number {
  if (platform !== 'x') return textLength(text);
  let total = 0;
  const rest = text.trim().replace(X_LINK, () => {
    total += X_LINK_WEIGHT;
    return '';
  });
  for (const letter of rest) total += xWeight(letter.codePointAt(0)!);
  return total;
}

/**
 * The problems this post has on this network: the text, the pictures and videos, and the hashtags. Empty = none found.
 * The back end refuses a post with problems at submit and again at publish; the composer shows the same list while the person writes.
 */
export function checkPostForNetwork(
  platform: SocialPlatform,
  text: string,
  media: readonly MediaLike[],
): NetworkProblem[] {
  const spec = NETWORKS[platform];
  const problems: NetworkProblem[] = [];
  const length = networkTextLength(platform, text);
  if (length > spec.textLimit)
    problems.push({
      code: 'text_too_long',
      message: NETWORK_MESSAGES.textTooLong(spec.label, length - spec.textLimit),
    });
  if (spec.maxHashtags !== null && (text.match(HASHTAG) ?? []).length > spec.maxHashtags)
    problems.push({
      code: 'too_many_hashtags',
      message: NETWORK_MESSAGES.tooManyHashtags(spec.label, spec.maxHashtags),
    });

  const images = media.filter((m) => m.kind === 'image').length;
  const videos = media.filter((m) => m.kind === 'video').length;
  if (spec.media.rule === 'video' && videos === 0)
    problems.push({ code: 'video_required', message: NETWORK_MESSAGES.videoRequired(spec.label) });
  else if (spec.media.rule === 'any' && images + videos === 0)
    problems.push({ code: 'media_required', message: NETWORK_MESSAGES.mediaRequired(spec.label) });
  if (spec.media.maxImages === 0 && images > 0)
    problems.push({
      code: 'images_not_allowed',
      message: NETWORK_MESSAGES.imagesNotAllowed(spec.label),
    });
  else if (images > spec.media.maxImages)
    problems.push({
      code: 'too_many_images',
      message: NETWORK_MESSAGES.tooManyImages(spec.label, spec.media.maxImages),
    });
  if (videos > spec.media.maxVideos)
    problems.push({
      code: 'too_many_videos',
      message: NETWORK_MESSAGES.tooManyVideos(spec.label, spec.media.maxVideos),
    });
  if (!spec.media.mixed && images > 0 && videos > 0)
    problems.push({ code: 'mixed_media', message: NETWORK_MESSAGES.mixedMedia(spec.label) });

  const allowedVideo = spec.media.videoTypes ?? MP4_ONLY;
  if (
    videos > 0 &&
    media.some(
      (m) => m.kind === 'video' && m.mimeType !== undefined && !allowedVideo.includes(m.mimeType),
    )
  )
    problems.push({
      code: 'video_type_not_allowed',
      message: NETWORK_MESSAGES.videoTypeNotAllowed(
        spec.label,
        allowedVideo.map((t) => MEDIA_TYPE_LABELS[t] ?? t).join(' or '),
      ),
    });

  const audios = media.filter((m) => m.kind === 'audio');
  const documents = media.filter((m) => m.kind === 'document');
  const maxAudios = spec.media.maxAudios ?? 0;
  const maxDocuments = spec.media.maxDocuments ?? 0;
  if (audios.length > 0 && maxAudios === 0)
    problems.push({
      code: 'audio_not_allowed',
      message: NETWORK_MESSAGES.audioNotAllowed(spec.label),
    });
  else if (audios.length > maxAudios)
    problems.push({
      code: 'too_many_audios',
      message: NETWORK_MESSAGES.tooManyAudios(spec.label, maxAudios),
    });
  if (documents.length > 0 && maxDocuments === 0)
    problems.push({
      code: 'documents_not_allowed',
      message: NETWORK_MESSAGES.documentsNotAllowed(spec.label, documentTakers()),
    });
  else if (documents.length > maxDocuments)
    problems.push({
      code: 'too_many_documents',
      message: NETWORK_MESSAGES.tooManyDocuments(spec.label, maxDocuments),
    });
  if (maxDocuments > 0 && spec.media.documentTypes) {
    const allowed = spec.media.documentTypes;
    if (documents.some((d) => d.mimeType !== undefined && !allowed.includes(d.mimeType)))
      problems.push({
        code: 'document_type_not_allowed',
        message: NETWORK_MESSAGES.documentTypeNotAllowed(
          spec.label,
          allowed.map((t) => MEDIA_TYPE_LABELS[t] ?? t).join(' or '),
        ),
      });
  }
  // A network that is not built for mixing takes a document or an audio file on its own, or with the same kind only.
  if (
    !spec.media.mixed &&
    (audios.length > 0 || documents.length > 0) &&
    (images > 0 || videos > 0 || (audios.length > 0 && documents.length > 0)) &&
    maxAudios + maxDocuments > 0
  )
    problems.push({ code: 'mixed_files', message: NETWORK_MESSAGES.mixedFiles(spec.label) });
  return problems;
}

/** The value a field has when the person leaves it alone, for every field that has one. */
export function defaultNetworkSettings(
  platform: SocialPlatform,
): Record<string, NetworkSettingValue> {
  const out: Record<string, NetworkSettingValue> = {};
  for (const field of NETWORKS[platform].settings)
    if (field.default !== undefined) out[field.key] = field.default;
  return out;
}

const visible = (field: NetworkSettingField, values: Record<string, NetworkSettingValue>) =>
  !field.showWhen || values[field.showWhen.key] === field.showWhen.equals;

const tagList = (value: NetworkSettingValue | undefined): string[] =>
  Array.isArray(value)
    ? value.map((t) => t.trim()).filter(Boolean)
    : typeof value === 'string'
      ? value
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean)
      : [];

/**
 * Fills in the defaults, drops what is not a setting of this network or not visible, and checks what is left. `settings` is exactly what is
 * stored with the post and what the engine is sent; `problems` is empty when it may be saved.
 */
export function normalizeNetworkSettings(
  platform: SocialPlatform,
  input: Record<string, unknown> | null | undefined,
  options: { partial?: boolean } = {},
): { settings: Record<string, NetworkSettingValue>; problems: NetworkProblem[] } {
  const spec = NETWORKS[platform];
  const raw = input ?? {};
  const problems: NetworkProblem[] = [];
  const known = new Set(spec.settings.map((f) => f.key));
  for (const key of Object.keys(raw))
    if (!known.has(key))
      problems.push({
        code: 'setting_unknown',
        field: key,
        message: NETWORK_MESSAGES.settingUnknown(key),
      });

  const merged: Record<string, NetworkSettingValue> = { ...defaultNetworkSettings(platform) };
  for (const field of spec.settings) {
    const v = raw[field.key];
    if (v === undefined || v === null || v === '') continue;
    if (field.kind === 'toggle') {
      if (typeof v !== 'boolean')
        problems.push({
          code: 'setting_invalid',
          field: field.key,
          message: NETWORK_MESSAGES.settingInvalid(field.label),
        });
      else merged[field.key] = v;
    } else if (field.kind === 'tags') {
      const tags = tagList(v as NetworkSettingValue);
      if (typeof v !== 'string' && !Array.isArray(v))
        problems.push({
          code: 'setting_invalid',
          field: field.key,
          message: NETWORK_MESSAGES.settingInvalid(field.label),
        });
      else merged[field.key] = tags;
    } else if (typeof v !== 'string') {
      problems.push({
        code: 'setting_invalid',
        field: field.key,
        message: NETWORK_MESSAGES.settingInvalid(field.label),
      });
    } else merged[field.key] = v.trim();
  }

  const settings: Record<string, NetworkSettingValue> = {};
  for (const field of spec.settings) {
    if (!visible(field, merged)) continue;
    const v = merged[field.key];
    const empty = v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
    if (empty) {
      if (field.required && !options.partial)
        problems.push({
          code: 'setting_required',
          field: field.key,
          message: NETWORK_MESSAGES.settingRequired(field.label),
        });
      continue;
    }
    if (field.kind === 'select' && !field.options?.some((o) => o.value === v))
      problems.push({
        code: 'setting_invalid',
        field: field.key,
        message: NETWORK_MESSAGES.settingInvalid(field.label),
      });
    if (field.kind === 'text' && typeof v === 'string') {
      const len = [...v].length;
      if (field.maxLength !== undefined && len > field.maxLength)
        problems.push({
          code: 'setting_too_long',
          field: field.key,
          message: NETWORK_MESSAGES.settingTooLong(field.label, field.maxLength),
        });
      if (field.minLength !== undefined && len < field.minLength && !options.partial)
        problems.push({
          code: 'setting_too_short',
          field: field.key,
          message: NETWORK_MESSAGES.settingTooShort(field.label, field.minLength),
        });
    }
    if (field.kind === 'tags' && Array.isArray(v) && field.maxTotalLength !== undefined) {
      const total = v.reduce((n, tag) => n + tag.length + (/\s/.test(tag) ? 2 : 0), 0);
      if (total > field.maxTotalLength)
        problems.push({
          code: 'setting_too_long',
          field: field.key,
          message: NETWORK_MESSAGES.settingTooLong(field.label, field.maxTotalLength),
        });
    }
    settings[field.key] = v;
  }
  return { settings, problems };
}

/** What a person has chosen for one account of a post: its network, and (optionally) its own text and settings. */
export interface AccountToCheck {
  id: string;
  displayName: string;
  platform: SocialPlatform;
}

export interface AccountProblems {
  accountId: string;
  accountName: string;
  platform: SocialPlatform;
  problems: NetworkProblem[];
}

/**
 * Everything that would stop this post going to review, for every chosen account: the text and files against the network's rules, and the
 * network's own settings. It is the very list the server refuses at submit, so the composer can keep "Submit for review" shut, and say why,
 * instead of saving a draft first and refusing afterwards (round 1 test, finding 2). Only accounts with a problem are returned.
 */
export function checkPostForAccounts(
  accounts: readonly AccountToCheck[],
  body: string,
  media: readonly MediaLike[],
  settings: Readonly<Record<string, Record<string, NetworkSettingValue>>> = {},
  overrides: Readonly<Record<string, string | null>> = {},
): AccountProblems[] {
  const found: AccountProblems[] = [];
  for (const account of accounts) {
    const text = overrides[account.id] ?? body;
    const problems = [
      ...checkPostForNetwork(account.platform, text, media),
      ...normalizeNetworkSettings(
        account.platform,
        settings[account.id] ?? defaultNetworkSettings(account.platform),
      ).problems,
    ];
    if (problems.length > 0)
      found.push({
        accountId: account.id,
        accountName: account.displayName,
        platform: account.platform,
        problems,
      });
  }
  return found;
}

/** The addresses each network's own pages live at. Mastodon is any server, so it has none. */
const NETWORK_HOSTS: Partial<Record<SocialPlatform, readonly string[]>> = {
  facebook: ['facebook.com', 'fb.com', 'fb.me'],
  instagram: ['instagram.com'],
  linkedin: ['linkedin.com'],
  youtube: ['youtube.com', 'youtu.be'],
  tiktok: ['tiktok.com'],
  x: ['x.com', 'twitter.com'],
  threads: ['threads.net', 'threads.com'],
  bluesky: ['bsky.app'],
  telegram: ['t.me', 'telegram.me'],
  pinterest: ['pinterest.com'],
  discord: ['discord.com', 'discord.gg'],
};

/**
 * What looks wrong about the public link of an account (premortem PM-08). Words only, never a refusal: a link is optional and can be right
 * in a way this does not know. Empty = nothing found. DCC publishes to a Facebook PAGE, never to a person's profile, and a profile link is
 * the usual mistake, so that one is called out by name.
 */
export function accountLinkWarnings(
  platform: SocialPlatform,
  url: string | null | undefined,
): string[] {
  const text = (url ?? '').trim();
  if (text === '') return [];
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return [];
  }
  const warnings: string[] = [];
  const host = parsed.hostname.toLowerCase().replace(/^(www|m|web|mobile)\./, '');
  const hosts = NETWORK_HOSTS[platform];
  if (hosts && !hosts.some((h) => host === h || host.endsWith(`.${h}`)))
    warnings.push(
      `This link is not on ${NETWORKS[platform].label} (${hosts[0]}). Check that it belongs to the right network.`,
    );
  if (platform === 'facebook' && hosts?.some((h) => host === h || host.endsWith(`.${h}`))) {
    const path = parsed.pathname.toLowerCase();
    if (path.startsWith('/profile.php') || path.startsWith('/people/'))
      warnings.push(
        'This looks like a personal profile or an unnamed page. DCC publishes to a Facebook Page only: open the Page itself and copy its address.',
      );
  }
  return warnings;
}
