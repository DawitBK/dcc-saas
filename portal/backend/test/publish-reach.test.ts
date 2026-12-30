import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PRACTICE_CHANNEL_PREFIX } from '@dcc/engine-client';
import {
  confirmKey,
  confirmText,
  isPracticeChannel,
  needsConfirm,
  whenWarnings,
} from '../../frontend/src/lib/publish-reach';

/** Found in the rehearsal of the acceptance scripts: the publish box of a practice account said the post goes to the network. */
describe('what the publish box says before the button is pressed', () => {
  it('knows a practice channel by the same prefix the engine client uses', () => {
    expect(isPracticeChannel(`${PRACTICE_CHANNEL_PREFIX}facebook-1`)).toBe(true);
    expect(isPracticeChannel('cm9x2realchannel')).toBe(false);
    expect(isPracticeChannel(null)).toBe(false);
    expect(isPracticeChannel(undefined)).toBe(false);
  });

  it('never promises a network for a practice account', () => {
    const practice = whenWarnings(true);
    expect(`${practice.now} ${practice.later}`).not.toMatch(/sends the post|send it at that time/);
    expect(practice.now).toContain('not sent to any network');
    expect(practice.later).toContain('Nothing is sent to any network');
  });

  it('keeps the warning for a real account', () => {
    expect(whenWarnings(false).now).toContain('cannot be taken back');
    expect(whenWarnings(false).later).toContain('send it at that time');
  });

  it('is what the publish box shows', () => {
    const dialog = readFileSync(
      resolve(__dirname, '../../frontend/src/components/work/publish-dialog.tsx'),
      'utf8',
    );
    expect(dialog).toContain('whenWarnings(practice)');
    expect(dialog).not.toContain('TEXT.nowWarning');
    expect(dialog).not.toContain('TEXT.laterWarning');
  });
});

describe('a real post is confirmed a second time', () => {
  const now = confirmKey('account-1', undefined);

  it('asks first for a real account and goes on after the answer', () => {
    expect(needsConfirm(false, null, now)).toBe(true);
    expect(needsConfirm(false, now, now)).toBe(false);
  });

  it('asks again when the account or the time changes', () => {
    expect(needsConfirm(false, now, confirmKey('account-2', undefined))).toBe(true);
    expect(needsConfirm(false, now, confirmKey('account-1', '2027-01-04T06:00:00.000Z'))).toBe(
      true,
    );
  });

  it('does not ask for a practice account', () => {
    expect(needsConfirm(true, null, now)).toBe(false);
  });

  it('names the account and says when it goes out', () => {
    const direct = confirmText('Bluesky', 'Example Corp Coffee', '@coffee', null);
    expect(direct.body).toContain('Bluesky · Example Corp Coffee (@coffee) straight away');
    expect(direct.button).toBe('Yes, post it now');
    const planned = confirmText('Bluesky', 'Example Corp Coffee', '@coffee', '4 January 09:00');
    expect(planned.body).toContain('at 4 January 09:00');
    expect(planned.button).toBe('Yes, schedule it');
  });

  it('stands between the button and the API call in the publish box', () => {
    const dialog = readFileSync(
      resolve(__dirname, '../../frontend/src/components/work/publish-dialog.tsx'),
      'utf8',
    );
    const ask = dialog.indexOf('if (needsConfirm(practice, confirmed, key)) return setAsked(key);');
    expect(ask).toBeGreaterThan(-1);
    expect(dialog.indexOf('apiSend<PublicationDto>(')).toBeGreaterThan(ask);
  });
});
