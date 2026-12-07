import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checksPassed, pinIsOnBranch, verify } from './verify-pin.mjs';

const pin = { repository: 'DawitBK/postiz-app', branch: 'postiz-develop', commit: 'a'.repeat(40) };
const ok = (name) => ({ name, conclusion: 'success' });
const answers = (compare, runs) => async (url) => {
  const u = String(url);
  const body = u.includes('/compare/') ? { status: compare } : { check_runs: runs };
  return { ok: true, status: 200, json: async () => body };
};

test('the pin must be the tip of the integration branch or one of its ancestors', () => {
  assert.equal(pinIsOnBranch('identical'), true);
  assert.equal(pinIsOnBranch('ahead'), true);
  assert.equal(pinIsOnBranch('behind'), false);
  assert.equal(pinIsOnBranch('diverged'), false);
});

test('both of the engine repository checks must have succeeded on the pinned commit', () => {
  const both = [ok('verify (install, test, build)'), ok('security (dependencies and secrets)')];
  assert.equal(checksPassed(both), true);
  assert.equal(checksPassed([both[0]]), false);
  assert.equal(checksPassed([both[0], { name: both[1].name, conclusion: 'failure' }]), false);
  assert.equal(checksPassed(undefined), false);
});

test('verify reports every problem, and an unreadable answer is a failure, not a pass', async () => {
  const both = [ok('verify (install, test, build)'), ok('security (dependencies and secrets)')];
  assert.deepEqual(await verify(pin, answers('ahead', both), ''), []);
  const bad = await verify(pin, answers('diverged', []), '');
  assert.equal(bad.length, 2);
  await assert.rejects(
    verify(pin, async () => ({ ok: false, status: 404, json: async () => ({}) }), ''),
    /GitHub answered 404/,
  );
});
