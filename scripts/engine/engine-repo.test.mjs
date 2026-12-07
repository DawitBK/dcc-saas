import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canPin, canPush, parseAheadBehind, parsePin } from './engine-repo.mjs';

const sha = 'a'.repeat(40);

test('the pin file is exact: right repository, right branch, a full commit id', () => {
  assert.equal(
    parsePin(
      JSON.stringify({ repository: 'DawitBK/postiz-app', branch: 'postiz-develop', commit: sha }),
    ).commit,
    sha,
  );
  assert.throws(
    () =>
      parsePin(
        JSON.stringify({ repository: 'someone/else', branch: 'postiz-develop', commit: sha }),
      ),
    /expected DawitBK\/postiz-app/,
  );
  assert.throws(
    () =>
      parsePin(JSON.stringify({ repository: 'DawitBK/postiz-app', branch: 'main', commit: sha })),
    /branch/,
  );
  assert.throws(
    () =>
      parsePin(
        JSON.stringify({
          repository: 'DawitBK/postiz-app',
          branch: 'postiz-develop',
          commit: 'abc1234',
        }),
      ),
    /40-character/,
  );
});

test('a pin is only taken from a clean clone sitting on the tip of the remote integration branch', () => {
  assert.equal(canPin({ clean: true, head: sha, remoteBaseHead: sha }), null);
  assert.match(canPin({ clean: false, head: sha, remoteBaseHead: sha }), /uncommitted/);
  assert.match(
    canPin({ clean: true, head: sha, remoteBaseHead: 'b'.repeat(40) }),
    /not at the tip/,
  );
  assert.match(canPin({ clean: true, head: sha, remoteBaseHead: '' }), /not known/);
});

test('a push never goes straight to the integration branch or main, and never from a detached head', () => {
  assert.equal(canPush('feat/daniel/something'), null);
  assert.match(canPush('postiz-develop'), /merged pull request/);
  assert.match(canPush('main'), /merged pull request/);
  assert.match(canPush(''), /not on a branch/);
});

test('ahead and behind are read from the rev-list count', () => {
  assert.deepEqual(parseAheadBehind('3\t1\n'), { behind: 3, ahead: 1 });
  assert.deepEqual(parseAheadBehind('0\t0'), { behind: 0, ahead: 0 });
});
