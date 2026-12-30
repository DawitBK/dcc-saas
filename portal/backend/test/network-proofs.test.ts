import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { NETWORK_PROOFS, NETWORKS_WITH_PROOF, SOCIAL_PLATFORMS } from '@dcc/contracts';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../../..');

// The records folder holds the project's own test records, so the public editions do not ship it.
// The file checks below apply wherever the folder exists; everything else is checked everywhere.
const recordsShipped = existsSync(resolve(root, 'docs/testing/results'));

/** Decision D-40: "proven" is evidence in the repository, not a word in a settings file. */
describe('every network DCC calls proven has its record', () => {
  it('Bluesky is the only one today', () => {
    expect(NETWORKS_WITH_PROOF).toEqual(['bluesky']);
    expect(SOCIAL_PLATFORMS).toEqual(expect.arrayContaining(NETWORKS_WITH_PROOF));
  });

  it.each(Object.entries(NETWORK_PROOFS))(
    '%s: the results file exists and says what was done, on that day',
    (network, proof) => {
      expect(proof.record).toMatch(/^docs\/testing\/results\/[\w.-]+\.md$/);
      if (recordsShipped) expect(existsSync(resolve(root, proof.record))).toBe(true);
      expect(proof.provenOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(new Date(proof.provenOn).getTime()).toBeLessThanOrEqual(Date.now());
      if (recordsShipped) {
        expect(readFileSync(resolve(root, proof.record), 'utf8')).toContain(
          `D-40 proof: ${network}, ${proof.provenOn}: published, checked with the engine and taken down`,
        );
      }
    },
  );
});
