/**
 * Pure auth-session transition rules for `syncAuthUser` (no Firebase imports, unit-testable).
 * Only a uid change starts a new workspace session; a repeated call for the same uid just
 * refreshes the user summary, so duplicate auth callbacks never re-seed or re-subscribe.
 */

export interface AuthSessionUser {
  uid: string;
  isAnonymous?: boolean;
}

export type AuthTransition =
  // Same uid: update the user summary only (no new session, no reseed/resubscribe).
  | { kind: 'refresh' }
  // Signed out: the previous user's signed-in cache is removed from this browser.
  | { kind: 'sign-out'; clearCacheUid: string }
  // New uid: start a new session. An anonymous previous workspace is merged into the new one.
  | { kind: 'switch'; clearCacheUid: string | null; carryAnonymousWorkspace: boolean }
  // Still signed out: nothing changes (no new session, session state is kept).
  | { kind: 'noop' };

export function planAuthTransition(
  prev: AuthSessionUser | null,
  next: AuthSessionUser | null
): AuthTransition {
  if (!prev && !next) return { kind: 'noop' };
  if (prev && !next) return { kind: 'sign-out', clearCacheUid: prev.uid };
  if (prev && next && prev.uid === next.uid) return { kind: 'refresh' };
  return {
    kind: 'switch',
    clearCacheUid: prev?.uid ?? null,
    carryAnonymousWorkspace: Boolean(prev?.isAnonymous),
  };
}
