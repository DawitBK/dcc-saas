import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  acceptedMessage,
  isPracticeOnly,
  outcomeTitle,
  outcomeTone,
  plannedDetail,
  publicationCounts,
  realAndPractice,
  requestDetail,
  textHeading,
  whenItGoesOut,
  withPractice,
} from '../../frontend/src/lib/publication-wording';

/**
 * Round 2 retest finding R2 (2026-12-16): the page of a practice post said "not sent to any network" and also "Published",
 * "Sent right away" and "To go out now". Here: a practice post never reads as sent, and a real one reads exactly as before.
 */
const practice = { practice: true };
const real = { practice: false };
const WHEN = '4 Jan 2027, 09:00';

/** Words that say a post reached, or will reach, a network. */
const SENT = /\bpublished\b|\bto go out\b|\bsent right away\b|\bsends it\b|\bwent out\b/i;

describe('the words for a practice publication', () => {
  const said = [
    outcomeTitle(practice),
    requestDetail(practice, null),
    requestDetail(practice, WHEN),
    plannedDetail(practice, WHEN),
    whenItGoesOut(practice, null),
    whenItGoesOut(practice, WHEN),
    acceptedMessage(practice, 'Facebook · Corporate', null),
    acceptedMessage(practice, 'Facebook · Corporate', WHEN),
  ];

  it.each(said)('never reads as sent: %s', (text) => {
    expect(text).not.toMatch(SENT);
    expect(text).toMatch(/practice|not sent/i);
  });

  it('does not use the colour of a real send', () => {
    expect(outcomeTone(practice)).toBe('gray');
  });

  it('does not head the text with "What was sent"', () => {
    expect(textHeading(practice)).toBe('What was recorded');
    expect(textHeading(real)).toBe('What was sent');
  });

  it('is counted apart from real publications', () => {
    expect(
      publicationCounts([
        { status: 'published', practice: true },
        { status: 'scheduled', practice: true },
        { status: 'published', practice: false },
      ]),
    ).toBe('1 published, 0 scheduled, 2 practice (not sent)');
    expect(realAndPractice([practice, practice, real])).toEqual({ real: 1, practice: 2 });
    expect(withPractice('Went out', 2)).toBe('Went out, 2 practice (not sent)');
    expect(withPractice('Went out', 0)).toBe('Went out');
  });
});

describe('the words for a real publication are unchanged', () => {
  it('keeps every sentence it had before', () => {
    expect(outcomeTitle(real)).toBe('Published');
    expect(outcomeTone(real)).toBe('green');
    expect(requestDetail(real, null)).toBe('To go out now.');
    expect(requestDetail(real, WHEN)).toBe(`To go out at ${WHEN}.`);
    expect(plannedDetail(real, WHEN)).toBe(`The engine sends it on ${WHEN}.`);
    expect(whenItGoesOut(real, null)).toBe('Sent right away');
    expect(whenItGoesOut(real, WHEN)).toBe(WHEN);
    expect(acceptedMessage(real, 'Bluesky · Corporate', null)).toBe(
      'Published to Bluesky · Corporate.',
    );
    expect(acceptedMessage(real, 'Bluesky · Corporate', WHEN)).toBe(
      `Scheduled for Bluesky · Corporate at ${WHEN}.`,
    );
    expect(
      publicationCounts([
        { status: 'published', practice: false },
        { status: 'scheduled', practice: false },
      ]),
    ).toBe('1 published, 1 scheduled');
  });
});

describe('the state of a post in the library', () => {
  const item = { id: 'a', status: 'published' };
  const row = (contentItemId: string, status: 'published' | 'failed', isPractice: boolean) => ({
    contentItemId,
    status,
    practice: isPractice,
  });

  it('is practice only when every published send of it was practice', () => {
    expect(isPracticeOnly(item, [row('a', 'published', true)])).toBe(true);
    expect(isPracticeOnly(item, [row('a', 'published', true), row('b', 'published', false)])).toBe(
      true,
    );
  });

  it('stays "Published" when one send was real, or when nothing is known', () => {
    expect(isPracticeOnly(item, [row('a', 'published', true), row('a', 'published', false)])).toBe(
      false,
    );
    expect(isPracticeOnly(item, [])).toBe(false);
    expect(isPracticeOnly(item, [row('a', 'failed', true)])).toBe(false);
    expect(isPracticeOnly({ id: 'a', status: 'approved' }, [row('a', 'published', true)])).toBe(
      false,
    );
  });
});

describe('the screens take their words from that one place', () => {
  const read = (path: string) =>
    readFileSync(resolve(__dirname, '../../frontend/src', path), 'utf8');

  it.each([
    ['components/work/publication-parts.tsx', ["'To go out now.'", "title: 'Published'"]],
    ['app/screens/publication-detail.tsx', ["'Sent right away'"]],
    ['components/work/publish-dialog.tsx', ['`Published to ']],
    ['app/screens/content-screen.tsx', ['CONTENT_STATUS[row.status]']],
    ['app/screens/dashboard-screen.tsx', ['CONTENT_STATUS[row.status]']],
    ['app/screens/content-detail.tsx', ['CONTENT_STATUS[data.status]} />']],
  ])('%s has no wording of its own', (path, forbidden) => {
    const source = read(path);
    for (const text of forbidden) expect(source).not.toContain(text);
  });
});
