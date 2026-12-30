/**
 * What the publish box may promise before anybody presses the button. A practice channel reaches no network, so the box must not say
 * the post goes to one; every other channel is real.
 */

/** The same prefix the engine client gives every practice channel (`PRACTICE_CHANNEL_PREFIX`); a test keeps the two equal. */
const PRACTICE_PREFIX = 'fake-';

export const isPracticeChannel = (channelId: string | null | undefined): boolean =>
  channelId?.startsWith(PRACTICE_PREFIX) === true;

export function whenWarnings(practice: boolean): { now: string; later: string } {
  return practice
    ? {
        now: 'Practice account: DCC records the post. It is not sent to any network.',
        later:
          'Practice account: DCC records the schedule. Nothing is sent to any network. You can cancel it until then.',
      }
    : {
        now: 'Publishing now sends the post to the network straight away. It cannot be taken back from here.',
        later:
          'The engine will hold the post and send it at that time. You can cancel it until then.',
      };
}

/**
 * A real post is asked about twice: the first press says where it goes, the second sends it. Practice accounts go straight through.
 * The answer is tied to the account and the time it was given for, so changing either asks again.
 */
export const confirmKey = (accountId: string, scheduledAt: string | undefined): string =>
  `${accountId}|${scheduledAt ?? 'now'}`;

export const needsConfirm = (practice: boolean, confirmed: string | null, key: string): boolean =>
  !practice && confirmed !== key;

export function confirmText(
  network: string,
  name: string,
  handle: string,
  at: string | null,
): { title: string; body: string; button: string } {
  const account = `${network} · ${name} (${handle})`;
  return at
    ? {
        title: 'This will be posted for real',
        body: `The engine will post it on ${account} at ${at}. Everyone will be able to see it.`,
        button: 'Yes, schedule it',
      }
    : {
        title: 'This will be posted for real',
        body: `It goes to ${account} straight away. Everyone will be able to see it.`,
        button: 'Yes, post it now',
      };
}
