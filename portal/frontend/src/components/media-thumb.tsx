import { MEDIA_TYPE_LABELS, type ContentMediaDto } from '@dcc/contracts';
import { mediaUrl } from '@/lib/media';

/** What a file is, in the person's words ("PDF document", "MP3 audio", "MOV video"). */
export function mediaKindLabel(item: Pick<ContentMediaDto, 'kind' | 'mimeType'>): string {
  return (
    MEDIA_TYPE_LABELS[item.mimeType] ??
    { image: 'Picture', video: 'Video', audio: 'Audio file', document: 'Document' }[item.kind]
  );
}

/** The file's ending, for the badge on a document (PDF, DOCX ...). */
function badge(item: Pick<ContentMediaDto, 'fileName'>): string {
  const dot = item.fileName.lastIndexOf('.');
  return (dot >= 0 ? item.fileName.slice(dot + 1) : 'FILE').slice(0, 5).toUpperCase();
}

/**
 * The picture, the first frame of the video, or a badge for an audio file or a document (a browser cannot draw those). One place for the
 * picker, the gallery and the previews, so a file is never shown as a broken video.
 */
export function MediaThumb({ item }: { item: ContentMediaDto }) {
  if (item.kind === 'image') return <img src={mediaUrl(item)} alt="" loading="lazy" />;
  if (item.kind === 'video')
    return <video src={mediaUrl(item)} preload="metadata" muted aria-hidden="true" />;
  return (
    <span className={`media-glyph media-glyph-${item.kind}`} aria-hidden="true">
      <span className="media-glyph-icon">{item.kind === 'audio' ? '♪' : '▤'}</span>
      <span className="media-glyph-label">{item.kind === 'audio' ? 'AUDIO' : badge(item)}</span>
    </span>
  );
}
