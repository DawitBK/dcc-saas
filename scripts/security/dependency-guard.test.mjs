import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { nextProblems } from './dependency-guard.mjs';

test('an exact next version at or above the floor passes', () => {
  assert.deepEqual(nextProblems({ dependencies: { next: '16.4.6' } }), []);
  assert.deepEqual(nextProblems({ dependencies: { next: '16.5.1' } }), []);
});

test('a range is refused, whatever its sign', () => {
  for (const range of ['^16.4.6', '~16.4.6', '>=16.4.6', '16', '16.x', 'latest'])
    assert.equal(nextProblems({ dependencies: { next: range } }).length, 1, range);
});

test('an older or different major is refused', () => {
  assert.equal(nextProblems({ dependencies: { next: '16.4.0' } }).length, 1);
  assert.equal(nextProblems({ dependencies: { next: '16.3.9' } }).length, 1);
  assert.equal(nextProblems({ dependencies: { next: '15.5.9' } }).length, 1);
  assert.equal(nextProblems({ dependencies: {} }).length, 1);
});

test("the repository's own frontend passes", () => {
  const file = resolve(import.meta.dirname, '..', '..', 'portal', 'frontend', 'package.json');
  assert.deepEqual(nextProblems(JSON.parse(readFileSync(file, 'utf8'))), []);
});
