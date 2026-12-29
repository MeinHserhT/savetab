import type { User } from 'firebase/auth';
import type { Translations } from './i18n';
import { sanitizeImageUrl } from './kanban-rules';
import type { AuthUserSummary } from '../store/useLinkStore';

export type AuthMode = 'login' | 'register';

export const MIN_PASSWORD_LENGTH = 8;

export function getSizedAvatarUrl(rawUrl: string, displayPx: number): string {
  const targetPx = displayPx * 2;
  if (rawUrl.includes('googleusercontent.com')) {
    if (/=s\d+-c/.test(rawUrl)) {
      return rawUrl.replace(/=s\d+-c/, `=s${targetPx}-c`);
    }
  }
  return rawUrl;
}

export function toAuthUserSummary(
  firebaseUser: User,
  guestDisplayNameFallback?: string
): AuthUserSummary {
  const providerPhoto =
    firebaseUser.providerData
      ?.map((p) => sanitizeImageUrl(p.photoURL))
      .find(Boolean) ?? null;
  const providerName =
    firebaseUser.providerData?.find((p) => p.displayName)?.displayName ?? null;
  return {
    uid: firebaseUser.uid,
    email: firebaseUser.email,
    displayName:
      firebaseUser.displayName ||
      providerName ||
      (firebaseUser.isAnonymous ? (guestDisplayNameFallback ?? null) : null),
    photoURL: sanitizeImageUrl(firebaseUser.photoURL) ?? providerPhoto,
    emailVerified: firebaseUser.emailVerified,
    isAnonymous: firebaseUser.isAnonymous,
  };
}

export function authErrorCode(err: unknown): string {
  if (typeof err !== 'object' || err === null || !('code' in err)) {
    return '';
  }
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : '';
}

export function isChunkLoadError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'ChunkLoadError' ||
    /Loading chunk [\w-]+ failed/i.test(err.message)
  );
}

function isUnauthorizedDomainError(err: unknown): boolean {
  const code = authErrorCode(err);
  if (code === 'auth/unauthorized-domain') return true;
  return err instanceof Error && err.message.includes('auth/unauthorized-domain');
}

export function mapAuthError(
  err: unknown,
  authText: Translations['auth'],
  fallback: string,
  options?: { isGuest?: boolean }
): string {
  if (isUnauthorizedDomainError(err)) {
    const hostname =
      typeof window !== 'undefined' && window.location.hostname
        ? window.location.hostname
        : 'unknown-host';
    console.error(
      `[TabFlow Auth] auth/unauthorized-domain on "${hostname}". Add this hostname to Firebase Console -> Authentication -> Settings -> Authorized domains.`,
      err
    );
    const unauthorizedMessage = authText.errUnauthorizedDomain;
    return typeof unauthorizedMessage === 'function'
      ? unauthorizedMessage(hostname)
      : unauthorizedMessage;
  }

  const code = authErrorCode(err);
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return authText.errPopupClosed;
    case 'auth/popup-blocked':
      return authText.errPopupBlocked;
    case 'auth/operation-not-allowed':
    case 'auth/admin-restricted-operation': {
      const provider = options?.isGuest ? 'Anonymous' : 'Email/Password';
      console.error(
        `[TabFlow Auth] ${code}: Enable "${provider}" in Firebase Console -> Authentication -> Sign-in method.`,
        err
      );
      return options?.isGuest
        ? authText.errGuestNotAllowed
        : authText.errOperationNotAllowed;
    }
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-login-credentials':
      return authText.errInvalidCredential;
    case 'auth/email-already-in-use':
    case 'auth/credential-already-in-use':
      return authText.errEmailInUse;
    case 'auth/invalid-email':
      return authText.errInvalidEmail;
    case 'auth/weak-password':
      return authText.errShortPassword;
    case 'auth/requires-recent-login':
      return authText.errRequiresRecentLogin;
    case 'auth/network-request-failed':
      return authText.errNetworkFailed;
    case 'auth/too-many-requests':
      return authText.errTooManyRequests;
    case 'auth/user-disabled':
      return authText.errUserDisabled;
    case 'auth/account-exists-with-different-credential':
      return authText.errAccountExistsDifferentCredential;
    default:
      if (!isChunkLoadError(err)) {
        console.error('Firebase auth error:', err);
      }
      return fallback;
  }
}
