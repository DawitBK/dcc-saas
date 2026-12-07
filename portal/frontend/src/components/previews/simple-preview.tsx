import type { SocialPlatform } from '@dcc/contracts';
import { NETWORK_RULES } from '@/lib/networks';
import {
  PREVIEW_TEXT,
  PreviewActions,
  PreviewAvatar,
  PreviewMediaGrid,
  PreviewText,
  atHandle,
  type NetworkPreviewProps,
} from './preview-parts';

/**
 * One layout for the networks that have no layout of their own in DCC (Threads, Bluesky, Mastodon, Telegram, Pinterest, Discord): a plain post
 * with the account name, the text counted against that network's limit, the media and the actions that network is known for. Adding a network
 * needs no new component: give it its action labels here. A network that deserves its own layout gets its own file like the first six.
 */
export function simplePreview(platform: SocialPlatform, actions: string[]) {
  return function SimplePreview({ account, body, media }: NetworkPreviewProps) {
    const rule = NETWORK_RULES[platform];
    return (
      <article className="np-post np-x">
        <PreviewAvatar name={account.displayName} />
        <div className="np-x-main">
          <header className="np-x-head">
            <strong>{account.displayName}</strong>{' '}
            <small>
              {atHandle(account)} · {PREVIEW_TEXT.now}
            </small>
          </header>
          <PreviewText body={body} cutoff={rule.cutoff} limit={rule.limit} />
          <PreviewMediaGrid media={media} />
          <PreviewActions labels={actions} />
        </div>
      </article>
    );
  };
}
