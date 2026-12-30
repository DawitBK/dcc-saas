import {
  NETWORKS,
  NETWORK_PROOFS,
  type EngineStatusDto,
  type SocialPlatform,
} from '@dcc/contracts';

/**
 * What the screens say about how far the publishing engine has been proven (one place, so every screen says the same).
 *
 * The engine's own `verification` state stays "unverified" until every network is proven (an owner decision, ASM-08). Which
 * networks are proven is the SERVER's list (`provenNetworks`, setting DCC_ENGINE_PROVEN_NETWORKS, decision D-40): the same list
 * the server refuses by. No screen keeps a list of its own. The server accepts only networks with a recorded proof (NETWORK_PROOFS).
 */
type Proof = Pick<EngineStatusDto, 'provider' | 'verification' | 'provenNetworks'>;

/** "Bluesky only", "Bluesky and LinkedIn only"; null when there is nothing to name (practice engine, or every network verified). */
export function provenShort(engine: Proof): string | null {
  if (engine.verification === 'verified' || !engine.provenNetworks?.length) return null;
  const names = engine.provenNetworks.map((platform) => NETWORKS[platform].label);
  const last = names.pop()!;
  return `${names.length > 0 ? `${names.join(', ')} and ${last}` : last} only`;
}

/** "Tested on the live engine: Bluesky only" */
export function provenLine(engine: Proof): string | null {
  const short = provenShort(engine);
  return short && `Tested on the live engine: ${short}`;
}

/** What it means for the person: DCC sends to these networks and refuses the others. */
export function provenBody(engine: Proof): string | null {
  const short = provenShort(engine);
  return (
    short &&
    `DCC governs and records every send. It publishes and replies on ${short}, where a real post has been proven, and refuses every other network until that is done there too.`
  );
}

/**
 * Why the server would refuse this network, said before anybody presses Publish. null = it would not, or it cannot be known here
 * (the state of the engine was not read, or practice accounts are allowed): the server decides and says so.
 */
export function networkBlocker(
  engine: Pick<EngineStatusDto, 'provenNetworks' | 'practiceAllowed'> | null | undefined,
  platform: SocialPlatform,
): string | null {
  if (!engine?.provenNetworks || engine.practiceAllowed) return null;
  if (engine.provenNetworks.includes(platform)) return null;
  const names = engine.provenNetworks.map((entry) => NETWORKS[entry].label).join(', ');
  const why = NETWORK_PROOFS[platform]
    ? 'it is not switched on for this server'
    : 'no real post has been proven there';
  return `DCC does not publish to ${NETWORKS[platform].label} yet: ${why}. Networks it publishes to today: ${names}.`;
}
