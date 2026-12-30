import type { PublicationDto } from '@dcc/contracts';

/**
 * The words that say what happened to one publication, kept in one place so the list, the page and the timeline cannot disagree.
 *
 * A post the practice engine took is recorded and never sent (premortem PM-15). Round 2 retest finding R2: its page said "not sent to any
 * network" and, beside it, "Published", "Sent right away" and "To go out now". A real publication keeps the words it always had.
 * Tests: `portal/backend/test/publication-wording.test.ts`.
 */
type Practice = Pick<PublicationDto, 'practice'>;

export const PRACTICE_ONLY_CONTENT = {
  label: 'Practice only: not sent to any network',
  tone: 'gray',
} as const;

/** The title of the outcome step in a timeline, and of the audit entry on the publication's page. */
export const outcomeTitle = (publication: Practice): string =>
  publication.practice ? 'Recorded by the practice engine' : 'Published';

/** The colour of that step: green is kept for a post that reached a network. */
export const outcomeTone = (publication: Practice): 'green' | 'gray' =>
  publication.practice ? 'gray' : 'green';

/** The line under "Publish requested by ...". `when` is the planned time as text, or null for "now". */
export function requestDetail(publication: Practice, when: string | null): string {
  if (publication.practice)
    return when
      ? `Practice, planned for ${when}. Not for any network.`
      : 'Practice. Not for any network.';
  return when ? `To go out at ${when}.` : 'To go out now.';
}

/** The line under "Waiting for its planned time". */
export const plannedDetail = (publication: Practice, when: string): string =>
  publication.practice
    ? `The practice engine holds it until ${when}. It will not be sent to any network.`
    : `The engine sends it on ${when}.`;

/** The value of the fact "When it goes out". */
export function whenItGoesOut(publication: Practice, when: string | null): string {
  if (publication.practice) return when ? `Not sent (practice, planned for ${when})` : 'Not sent';
  return when ?? 'Sent right away';
}

/** The heading over the text of the post. */
export const textHeading = (publication: Practice): string =>
  publication.practice ? 'What was recorded' : 'What was sent';

/** What the screen says after a publish or a schedule was accepted. */
export function acceptedMessage(publication: Practice, account: string, when: string | null) {
  if (publication.practice)
    return when
      ? `Practice: planned for ${account} at ${when}. It will not be sent to any network.`
      : `Practice: recorded for ${account}. It was not sent to any network.`;
  return when ? `Scheduled for ${account} at ${when}.` : `Published to ${account}.`;
}

/**
 * True when a post is "published" only because the practice engine took it. False when nothing is known about its publications (the list
 * did not load) or when at least one of them was real: then the plain word stays.
 */
export function isPracticeOnly(
  item: { id: string; status: string },
  publications: readonly Pick<PublicationDto, 'contentItemId' | 'status' | 'practice'>[],
): boolean {
  if (item.status !== 'published') return false;
  const sent = publications.filter(
    (row) => row.contentItemId === item.id && row.status === 'published',
  );
  return sent.length > 0 && sent.every((row) => row.practice);
}

/** How many of these reached (or wait for) a real network, and how many are only practice. */
export function realAndPractice(publications: readonly Pick<PublicationDto, 'practice'>[]): {
  real: number;
  practice: number;
} {
  const practice = publications.filter((row) => row.practice).length;
  return { real: publications.length - practice, practice };
}

/** A note under a count of real publications, with the practice ones named apart: "2 in the last 7 days, 5 practice (not sent)". */
export function withPractice(note: string, practice: number): string {
  return practice > 0 ? `${note}, ${practice} practice (not sent)` : note;
}

/** "3 published, 1 scheduled", with the practice ones counted apart. */
export function publicationCounts(
  publications: readonly Pick<PublicationDto, 'status' | 'practice'>[],
): string {
  const count = (status: string, practice: boolean) =>
    publications.filter((row) => row.status === status && Boolean(row.practice) === practice)
      .length;
  const practice = count('published', true) + count('scheduled', true);
  const real = `${count('published', false)} published, ${count('scheduled', false)} scheduled`;
  return withPractice(real, practice);
}
