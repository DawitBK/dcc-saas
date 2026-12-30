import type { SocialPlatform } from './platforms';

/** Where it is written down that a real post was published, checked with the engine and taken down on a network. */
export interface NetworkProof {
  /** The day the whole path worked, YYYY-MM-DD. */
  provenOn: string;
  /** The results file, from the root of the repository. */
  record: string;
}

/**
 * The one register of what DCC has been proven on (decision D-40). `DCC_ENGINE_PROVEN_NETWORKS` can only choose from it: a network
 * named in a settings file without an entry here stops DCC from starting and fails the go-live gate, so nobody can open a network by
 * typing its name on a server.
 *
 * An entry is evidence, never a plan. The record must contain the line `D-40 proof: <network>, <day>: published, checked with the
 * engine and taken down`, and portal/backend/test/network-proofs.test.ts fails until it does. How a network gets here:
 * docs/api/publishing.md, "Adding a network".
 */
export const NETWORK_PROOFS: Partial<Record<SocialPlatform, NetworkProof>> = {
  bluesky: {
    provenOn: '2026-12-14',
    record: 'docs/testing/results/2026-12-02-ROUND1-LEVEL1-USER-TESTS.md',
  },
};

/** The networks with a recorded proof. */
export const NETWORKS_WITH_PROOF = Object.keys(NETWORK_PROOFS) as SocialPlatform[];
