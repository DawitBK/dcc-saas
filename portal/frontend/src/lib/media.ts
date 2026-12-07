import {
  MAX_BYTES_BY_KIND,
  MEDIA_EXTENSIONS,
  MEDIA_TYPES,
  type ContentMediaDto,
  type MediaKind,
} from '@dcc/contracts';
import { withBasePath } from './base-path';

/** The address for `<img>`/`<video>`: the API's own path, behind the same base path as every API call. */
export function mediaUrl(media: ContentMediaDto): string {
  return withBasePath(media.url);
}

/** For the file picker's `accept`: exactly the types the contract allows. */
export const MEDIA_ACCEPT = [...Object.keys(MEDIA_TYPES), ...Object.keys(MEDIA_EXTENSIONS)].join(
  ',',
);

/** What kind of file this is, from the type the browser reports or, failing that, the ending of its name. The server checks the real bytes. */
export function mediaKindOfFile(file: { name: string; type: string }): MediaKind | undefined {
  const byType = MEDIA_TYPES[file.type];
  if (byType) return byType;
  const dot = file.name.lastIndexOf('.');
  return dot >= 0 ? MEDIA_EXTENSIONS[file.name.slice(dot).toLowerCase()] : undefined;
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

const TEXT = {
  type: (name: string) =>
    `“${name}” is not a type DCC accepts. Use JPEG, PNG, WebP or GIF pictures, MP4, MOV or WebM videos, MP3, M4A, WAV, OGG or FLAC audio, or PDF, Word, Excel or PowerPoint documents.`,
  tooBig: (name: string, max: string) => `“${name}” is too large. The limit is ${max}.`,
  empty: (name: string) => `“${name}” is empty.`,
};

/** The contract's own limits, checked before anything is sent. Returns the problem, or null when the file is fine. */
export function mediaFileProblem(file: File): string | null {
  const kind = mediaKindOfFile(file);
  if (!kind) return TEXT.type(file.name);
  if (file.size === 0) return TEXT.empty(file.name);
  const max = MAX_BYTES_BY_KIND[kind];
  if (file.size > max) return TEXT.tooBig(file.name, formatBytes(max));
  return null;
}
