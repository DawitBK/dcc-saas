import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dumpsToPrune } from './backup-all.mjs';

test('only the newest dumps are kept, and a manifest goes with its dump', () => {
  const names = [
    'dcc-2026-11-28T10-00-00-000Z.dump',
    'dcc-2026-11-28T10-00-00-000Z.dump.manifest.json',
    'dcc-2026-11-28T14-00-00-000Z.dump',
    'dcc-2026-11-28T14-00-00-000Z.dump.manifest.json',
    'dcc-2026-11-28T18-00-00-000Z.dump',
    'notes.txt',
  ];
  assert.deepEqual(dumpsToPrune(names, 2), [
    'dcc-2026-11-28T10-00-00-000Z.dump',
    'dcc-2026-11-28T10-00-00-000Z.dump.manifest.json',
  ]);
  assert.deepEqual(dumpsToPrune(names, 5), []);
  // Never prunes down to nothing, whatever it is asked.
  assert.equal(dumpsToPrune(names, 0).includes('dcc-2026-11-28T18-00-00-000Z.dump'), false);
});
