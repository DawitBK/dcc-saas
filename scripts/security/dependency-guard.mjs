// Dependency rules that npm audit cannot express (platform parity with SSO, DMS and GMS). Run: npm run check:dependencies
//   - `next` in the frontend is pinned EXACTLY (no ^ or ~ range): a build must not move to a different Next release by itself.
//   - It is a 16.x release and not older than the platform floor (16.4.6; earlier 16.4 releases carry advisories).
// CI runs this next to `npm audit --audit-level=high` (every dependency, dev tools included).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const NEXT_FLOOR = [16, 4, 6];

/** Problems with the `next` entry of a package.json object; an empty list means it is fine. */
export function nextProblems(pkg) {
  const version = pkg.dependencies?.next ?? pkg.devDependencies?.next;
  if (version === undefined) return ['next is not a dependency of the frontend.'];
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match)
    return [
      `next must be pinned to one exact version (for example "16.5.0"), not "${version}": a range lets a build pick another release.`,
    ];
  const [major, minor, patch] = match.slice(1).map(Number);
  const problems = [];
  if (major !== NEXT_FLOOR[0])
    problems.push(`next ${version}: the platform runs Next ${NEXT_FLOOR[0]}.x on every system.`);
  else if (minor < NEXT_FLOOR[1] || (minor === NEXT_FLOOR[1] && patch < NEXT_FLOOR[2]))
    problems.push(
      `next ${version} is older than ${NEXT_FLOOR.join('.')}, the platform floor (known advisories).`,
    );
  return problems;
}

if (process.argv[1]?.endsWith('dependency-guard.mjs')) {
  const file = resolve(import.meta.dirname, '..', '..', 'portal', 'frontend', 'package.json');
  const problems = nextProblems(JSON.parse(readFileSync(file, 'utf8')));
  if (problems.length > 0) {
    for (const p of problems) console.error(`dependency guard: ${p}`);
    process.exit(1);
  }
  console.log('dependency guard: next is pinned exactly and is not older than the platform floor.');
}
