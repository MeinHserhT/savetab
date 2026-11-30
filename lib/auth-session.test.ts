import test from 'node:test';
import assert from 'node:assert/strict';
import { planAuthTransition } from './auth-session';

test('same uid only refreshes the user summary', () => {
  assert.deepEqual(planAuthTransition({ uid: 'a' }, { uid: 'a' }), { kind: 'refresh' });
  assert.deepEqual(
    planAuthTransition({ uid: 'a', isAnonymous: true }, { uid: 'a', isAnonymous: false }),
    { kind: 'refresh' }
  );
});

test('signing out clears the previous user cache', () => {
  assert.deepEqual(planAuthTransition({ uid: 'a' }, null), {
    kind: 'sign-out',
    clearCacheUid: 'a',
  });
});

test('signing in from the guest board starts a session without clearing any cache', () => {
  assert.deepEqual(planAuthTransition(null, { uid: 'b' }), {
    kind: 'switch',
    clearCacheUid: null,
    carryAnonymousWorkspace: false,
  });
});

test('switching away from an anonymous user carries its workspace and clears its cache', () => {
  assert.deepEqual(planAuthTransition({ uid: 'a', isAnonymous: true }, { uid: 'b' }), {
    kind: 'switch',
    clearCacheUid: 'a',
    carryAnonymousWorkspace: true,
  });
});

test('switching between two regular accounts clears the old cache without merging', () => {
  assert.deepEqual(planAuthTransition({ uid: 'a' }, { uid: 'b' }), {
    kind: 'switch',
    clearCacheUid: 'a',
    carryAnonymousWorkspace: false,
  });
});

test('still signed out is a no-op', () => {
  assert.deepEqual(planAuthTransition(null, null), { kind: 'noop' });
});
