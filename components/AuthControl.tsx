'use client';

import React, { useCallback, useEffect, useState, useRef } from 'react';
import Image from 'next/image';
import logoMark from '../public/assets/aistudio/logo-mark.png';
import type { User } from 'firebase/auth';
import {
  LogIn,
  LogOut,
  User as UserIcon,
  Cloud,
  X,
  Mail,
  Lock,
  KeyRound,
  Copy,
  Check,
  ExternalLink,
  Loader2,
  AlertCircle,
  CheckCircle2,
  ChevronDown,
} from 'lucide-react';
import { MAX_DISPLAY_NAME_LENGTH } from '@/lib/types';
import {
  AUTH_SESSION_HINT_KEY,
  clearStaleSignedInSnapshotCaches,
  detectSavedAuthSession,
  setAuthSessionHint,
} from '@/lib/auth-session';
import {
  type FirebaseModule,
  getLoadedFirebase,
  loadFirebase,
} from '@/lib/firebase-loader';
import { AuthUserSummary, useLinkStore } from '@/store/useLinkStore';
import { useLanguageStore } from '@/store/useLanguageStore';

type AuthMode = 'login' | 'register';

const FIREBASE_AUTHORIZED_DOMAINS_URL =
  'https://console.firebase.google.com/project/cotuong-d864b/authentication/settings';

function getSizedAvatarUrl(rawUrl: string, displayPx: number): string {
  const targetPx = displayPx * 2;
  if (rawUrl.includes('googleusercontent.com')) {
    if (/=s\d+-c/.test(rawUrl)) {
      return rawUrl.replace(/=s\d+-c/, `=s${targetPx}-c`);
    }
  }
  return rawUrl;
}

function toAuthUserSummary(firebaseUser: User): AuthUserSummary {
  return {
    uid: firebaseUser.uid,
    email: firebaseUser.email,
    displayName:
      firebaseUser.displayName ||
      (firebaseUser.isAnonymous ? 'Guest User' : null),
    photoURL: firebaseUser.photoURL,
    emailVerified: firebaseUser.emailVerified,
    isAnonymous: firebaseUser.isAnonymous,
  };
}

function authErrorCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: string }).code)
    : '';
}

function getSafeLocalStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function AuthControl() {
  const { authUser, isCloudSynced, syncAuthUser } = useLinkStore();
  const { t } = useLanguageStore();

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>('login');
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSuccess, setAuthSuccess] = useState<string | null>(null);
  const [unauthorizedDomain, setUnauthorizedDomain] = useState<string | null>(
    null
  );
  const [domainCopied, setDomainCopied] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);

  const [isSetPasswordOpen, setIsSetPasswordOpen] = useState(false);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [menuFeedback, setMenuFeedback] = useState<{
    type: 'error' | 'success';
    text: string;
  } | null>(null);
  const [isMenuBusy, setIsMenuBusy] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  const authUnsubRef = useRef<(() => void) | null>(null);
  const subscribePromiseRef = useRef<Promise<FirebaseModule> | null>(null);

  const ensureAuthSubscribed = useCallback((): Promise<FirebaseModule> => {
    if (authUnsubRef.current) {
      const cached = getLoadedFirebase();
      if (cached) {
        return Promise.resolve(cached);
      }
    }
    if (!subscribePromiseRef.current) {
      subscribePromiseRef.current = loadFirebase()
        .then((fb) => {
          if (mountedRef.current && !authUnsubRef.current) {
            authUnsubRef.current = fb.onAuthStateChanged(
              fb.auth,
              (firebaseUser) => {
                const storage = getSafeLocalStorage();
                if (storage) {
                  setAuthSessionHint(storage, Boolean(firebaseUser));
                  if (!firebaseUser) {
                    clearStaleSignedInSnapshotCaches(storage);
                  }
                }
                void syncAuthUser(
                  firebaseUser ? toAuthUserSummary(firebaseUser) : null
                );
              }
            );
          }
          return fb;
        })
        .catch((error) => {
          subscribePromiseRef.current = null;
          throw error;
        });
    }
    return subscribePromiseRef.current;
  }, [syncAuthUser]);

  const preloadAuth = useCallback(() => {
    void ensureAuthSubscribed().catch(() => {});
  }, [ensureAuthSubscribed]);

  // The only driver of workspace sessions: onAuthStateChanged attaches lazily only when
  // a returning session is detected or the user interacts with sign-in controls.
  useEffect(() => {
    let cancelled = false;
    mountedRef.current = true;

    void detectSavedAuthSession().then((hasSession) => {
      if (cancelled || authUnsubRef.current || subscribePromiseRef.current) {
        return;
      }
      if (hasSession) {
        void ensureAuthSubscribed().catch((err) => {
          console.error('Firebase auth resume error:', err);
          if (
            !cancelled &&
            !authUnsubRef.current &&
            !subscribePromiseRef.current
          ) {
            void syncAuthUser(null);
          }
        });
      } else {
        void syncAuthUser(null);
      }
    });

    const handleStorage = (event: StorageEvent) => {
      if (event.key === AUTH_SESSION_HINT_KEY && event.newValue === '1') {
        void ensureAuthSubscribed().catch(() => {});
      }
    };
    window.addEventListener('storage', handleStorage);

    return () => {
      cancelled = true;
      mountedRef.current = false;
      window.removeEventListener('storage', handleStorage);
      authUnsubRef.current?.();
      authUnsubRef.current = null;
      subscribePromiseRef.current = null;
    };
  }, [ensureAuthSubscribed, syncAuthUser]);

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsMenuOpen(false);
      }
    }
    if (isMenuOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
    }
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isMenuOpen]);

  const resetForm = (nextMode: AuthMode = 'login') => {
    setAuthMode(nextMode);
    setAuthError(null);
    setAuthSuccess(null);
    setUnauthorizedDomain(null);
    setPassword('');
    setConfirmPassword('');
  };

  const openModal = (mode: AuthMode = 'login') => {
    preloadAuth();
    resetForm(mode);
    setIsModalOpen(true);
  };

  useEffect(() => {
    if (!isModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isSubmitting) {
        setIsModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isModalOpen, isSubmitting]);

  const handleCopyDomain = async (domainToCopy: string) => {
    try {
      await navigator.clipboard.writeText(domainToCopy);
      setDomainCopied(true);
      setTimeout(() => setDomainCopied(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleGoogleSignIn = async () => {
    setIsSubmitting(true);
    setAuthError(null);
    setAuthSuccess(null);
    setUnauthorizedDomain(null);
    try {
      // When Firebase is already preloaded & subscribed, invoke popup synchronously
      // inside the click gesture (zero preceding await) so popup blockers never trigger.
      const cachedFb = authUnsubRef.current ? getLoadedFirebase() : null;
      const fb = cachedFb ?? (await ensureAuthSubscribed());
      const current = fb.auth.currentUser;
      if (current?.isAnonymous) {
        // Upgrade the guest account in place so its uid (and cloud tabs) are kept.
        try {
          const result = await fb.linkWithPopup(
            current,
            fb.googleProvider,
            fb.browserPopupRedirectResolver
          );
          // Linking keeps the anonymous profile ('Guest User'): take name/photo from Google.
          const googleProfile = result.user.providerData.find(
            (p) => p.providerId === fb.GoogleAuthProvider.PROVIDER_ID
          );
          if (googleProfile?.displayName || googleProfile?.photoURL) {
            try {
              await fb.updateProfile(result.user, {
                displayName: googleProfile.displayName || result.user.displayName,
                photoURL: result.user.photoURL || googleProfile.photoURL,
              });
            } catch (profileErr) {
              console.warn('Google profile copy skipped:', profileErr);
            }
          }
          // Linking keeps the uid, so onAuthStateChanged does not fire: refresh the summary.
          await syncAuthUser(toAuthUserSummary(result.user));
        } catch (linkErr) {
          const linkCode = authErrorCode(linkErr);
          if (
            linkCode !== 'auth/credential-already-in-use' &&
            linkCode !== 'auth/email-already-in-use'
          ) {
            throw linkErr;
          }
          // The Google account already exists: sign in to it. The uid change starts a new
          // session that merges the guest workspace into it (seeding by URL).
          const credential = fb.GoogleAuthProvider.credentialFromError(
            linkErr as Parameters<typeof fb.GoogleAuthProvider.credentialFromError>[0]
          );
          if (!credential) throw linkErr;
          await fb.signInWithCredential(fb.auth, credential);
        }
      } else {
        await fb.signInWithPopup(
          fb.auth,
          fb.googleProvider,
          fb.browserPopupRedirectResolver
        );
      }
      setIsModalOpen(false);
    } catch (err: unknown) {
      const code = authErrorCode(err);
      const msg = err instanceof Error ? err.message : '';
      if (
        code === 'auth/unauthorized-domain' ||
        msg.includes('auth/unauthorized-domain')
      ) {
        const currentDomain =
          typeof window !== 'undefined' && window.location.hostname
            ? window.location.hostname
            : 'your-domain.vercel.app';
        setUnauthorizedDomain(currentDomain);
        setAuthError(t.auth.errUnauthorizedDomain(currentDomain));
      } else if (code === 'auth/popup-closed-by-user') {
        setAuthError(t.auth.errPopupClosed);
      } else if (code === 'auth/popup-blocked') {
        setAuthError(t.auth.errPopupBlocked);
      } else {
        setAuthError(
          err instanceof Error ? err.message : t.auth.errGoogleFailed
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleGuestSignIn = async () => {
    setIsSubmitting(true);
    setAuthError(null);
    setAuthSuccess(null);
    setUnauthorizedDomain(null);
    try {
      const fb = await ensureAuthSubscribed();
      const cred = await fb.signInAnonymously(fb.auth);
      if (!cred.user.displayName) {
        try {
          await fb.updateProfile(cred.user, {
            displayName: 'Guest User',
          });
        } catch {
          // Ignore optional profile update errors on anonymous auth
        }
      }
      // onAuthStateChanged starts the session; calling syncAuthUser here too raced it.
      setIsModalOpen(false);
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      const msg = err instanceof Error ? err.message : '';
      if (
        code === 'auth/unauthorized-domain' ||
        msg.includes('auth/unauthorized-domain')
      ) {
        const currentDomain =
          typeof window !== 'undefined' && window.location.hostname
            ? window.location.hostname
            : 'your-domain.vercel.app';
        setUnauthorizedDomain(currentDomain);
        setAuthError(t.auth.errUnauthorizedDomain(currentDomain));
      } else if (
        code === 'auth/operation-not-allowed' ||
        code === 'auth/admin-restricted-operation'
      ) {
        setAuthError(t.auth.errGuestNotAllowed);
      } else {
        setAuthError(
          err instanceof Error ? err.message : t.auth.errGenericAuth
        );
      }
      setIsModalOpen(true);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleForgotPassword = async () => {
    setAuthError(null);
    setAuthSuccess(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setAuthError(t.auth.errResetMissingEmail);
      return;
    }

    setIsSubmitting(true);
    try {
      const fb = await ensureAuthSubscribed();
      await fb.sendPasswordResetEmail(fb.auth, trimmedEmail);
      setAuthSuccess(t.auth.resetEmailSent(trimmedEmail));
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      if (code === 'auth/invalid-email') {
        setAuthError(t.auth.errInvalidEmail);
      } else {
        setAuthError(
          err instanceof Error ? err.message : t.auth.errGenericAuth
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDirectPasswordSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setMenuFeedback(null);

    if (newPasswordInput.length < 6) {
      setMenuFeedback({ type: 'error', text: t.auth.errShortPassword });
      return;
    }

    setIsMenuBusy(true);
    try {
      const fb = await ensureAuthSubscribed();
      if (!fb.auth.currentUser) return;
      await fb.updatePassword(fb.auth.currentUser, newPasswordInput);
      setNewPasswordInput('');
      setMenuFeedback({
        type: 'success',
        text: t.auth.passwordUpdatedSuccess,
      });
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      if (code === 'auth/requires-recent-login') {
        setMenuFeedback({
          type: 'error',
          text: t.auth.errRequiresRecentLogin,
        });
      } else if (code === 'auth/operation-not-allowed') {
        setMenuFeedback({
          type: 'error',
          text: t.auth.errOperationNotAllowed,
        });
      } else {
        setMenuFeedback({
          type: 'error',
          text: err instanceof Error ? err.message : t.auth.errGenericAuth,
        });
      }
    } finally {
      setIsMenuBusy(false);
    }
  };

  const handleSendResetLinkForCurrentUser = async () => {
    if (!authUser?.email) return;
    setMenuFeedback(null);
    setIsMenuBusy(true);
    try {
      const fb = await ensureAuthSubscribed();
      await fb.sendPasswordResetEmail(fb.auth, authUser.email);
      setMenuFeedback({
        type: 'success',
        text: t.auth.resetEmailSent(authUser.email),
      });
    } catch (err: unknown) {
      setMenuFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : t.auth.errGenericAuth,
      });
    } finally {
      setIsMenuBusy(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError(null);
    setAuthSuccess(null);

    const trimmedEmail = email.trim();
    const trimmedName = displayName.trim().slice(0, MAX_DISPLAY_NAME_LENGTH);

    if (!trimmedEmail || !password) {
      setAuthError(t.auth.errMissingEmailPass);
      return;
    }

    if (authMode === 'register') {
      if (!trimmedName) {
        setAuthError(t.auth.errMissingName);
        return;
      }
      if (password.length < 6) {
        setAuthError(t.auth.errShortPassword);
        return;
      }
      if (password !== confirmPassword) {
        setAuthError(t.auth.errPasswordMismatch);
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const fb = await ensureAuthSubscribed();
      if (authMode === 'register') {
        const cred = await fb.createUserWithEmailAndPassword(
          fb.auth,
          trimmedEmail,
          password
        );
        if (trimmedName) {
          await fb.updateProfile(cred.user, { displayName: trimmedName });
        }
        try {
          await fb.sendEmailVerification(cred.user);
        } catch {
          // Ignore verification email rate limits
        }
        // Same uid as the session onAuthStateChanged started: only refreshes the display name.
        await syncAuthUser({
          ...toAuthUserSummary(cred.user),
          displayName: trimmedName || cred.user.displayName,
        });
        setIsModalOpen(false);
      } else {
        await fb.signInWithEmailAndPassword(fb.auth, trimmedEmail, password);
        setIsModalOpen(false);
      }
    } catch (err: unknown) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: string }).code)
          : '';
      if (code === 'auth/operation-not-allowed') {
        setAuthError(t.auth.errOperationNotAllowed);
      } else if (
        code === 'auth/invalid-credential' ||
        code === 'auth/user-not-found' ||
        code === 'auth/wrong-password'
      ) {
        setAuthError(t.auth.errInvalidCredential);
      } else if (code === 'auth/email-already-in-use') {
        setAuthError(t.auth.errEmailInUse);
      } else if (code === 'auth/invalid-email') {
        setAuthError(t.auth.errInvalidEmail);
      } else {
        setAuthError(
          err instanceof Error ? err.message : t.auth.errGenericAuth
        );
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSignOut = async () => {
    // An anonymous account cannot be signed back into: its cloud tabs would be lost.
    if (authUser?.isAnonymous && !window.confirm(t.auth.confirmGuestSignOut)) {
      return;
    }
    setIsMenuOpen(false);
    setIsSetPasswordOpen(false);
    setMenuFeedback(null);
    try {
      const fb = await ensureAuthSubscribed();
      await fb.signOut(fb.auth);
      setAuthSessionHint(getSafeLocalStorage(), false);
    } catch (err) {
      console.error('Sign out error:', err);
    }
  };

  const userLabel = authUser?.isAnonymous
    ? t.auth.guestDisplayName
    : authUser?.displayName ||
      (authUser?.email ? authUser.email.split('@')[0] : t.auth.accountFallback);

  return (
    <>
      <div className="flex items-center gap-2">
        {authUser ? (
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              aria-expanded={isMenuOpen}
              aria-haspopup="menu"
              onClick={() => {
                setIsMenuOpen((prev) => !prev);
                setMenuFeedback(null);
              }}
              className="h-8 pl-2 pr-2.5 rounded-md border border-[var(--tf-border)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text)] flex items-center gap-2 text-xs font-medium transition-colors tf-press"
              title={t.auth.accountSyncTitle}
            >
              {authUser.photoURL ? (
                <img
                  src={getSizedAvatarUrl(authUser.photoURL, 20)}
                  alt=""
                  width={20}
                  height={20}
                  loading="eager"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-5 h-5 rounded-full object-cover border border-[var(--tf-border)] shrink-0"
                />
              ) : (
                <span className="w-5 h-5 rounded-full bg-[var(--tf-text)] text-[var(--tf-canvas)] flex items-center justify-center text-[10px] font-bold uppercase shrink-0">
                  {userLabel.slice(0, 1)}
                </span>
              )}
              <span className="max-w-[110px] sm:max-w-[150px] truncate">
                {userLabel}
              </span>
              <span
                className="hidden md:inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-emerald-500/15 text-emerald-500"
                title={
                  isCloudSynced
                    ? t.auth.cloudSyncedTitle
                    : t.auth.accountSavedTitle
                }
              >
                <Cloud className="w-2.5 h-2.5" />
                <span>{t.auth.savedBadge}</span>
              </span>
              <ChevronDown className="w-3 h-3 text-[var(--tf-text-muted)]" />
            </button>

            {isMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-72 rounded-lg border border-[var(--tf-border)] bg-[var(--tf-surface)] shadow-xl p-3 z-50 space-y-2.5 tf-pop-in origin-top-right">
                <div className="flex items-start gap-2.5 pb-2.5 border-b border-[var(--tf-border)]">
                  {authUser.photoURL ? (
                    <img
                      src={getSizedAvatarUrl(authUser.photoURL, 32)}
                      alt=""
                      width={32}
                      height={32}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-8 h-8 rounded-full object-cover border border-[var(--tf-border)] shrink-0"
                    />
                  ) : (
                    <span className="w-8 h-8 rounded-full bg-[var(--tf-text)] text-[var(--tf-canvas)] flex items-center justify-center text-xs font-bold uppercase shrink-0">
                      {userLabel.slice(0, 1)}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-semibold text-[var(--tf-text)] truncate">
                      {authUser.isAnonymous
                        ? t.auth.guestDisplayName
                        : authUser.displayName || t.auth.userFallback}
                    </p>
                    {authUser.email ? (
                      <p className="text-[11px] text-[var(--tf-text-muted)] truncate">
                        {authUser.email}
                      </p>
                    ) : authUser.isAnonymous ? (
                      <p className="text-[11px] text-[var(--tf-text-muted)] truncate">
                        {t.auth.guestAccountSubtext}
                      </p>
                    ) : null}
                    <div className="mt-1 inline-flex items-center gap-1 text-[10px] text-emerald-500 font-medium">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>
                        {isCloudSynced
                          ? t.auth.onlineSyncStatus
                          : t.auth.accountSavedStatus}
                      </span>
                    </div>
                  </div>
                </div>

                {!authUser.isAnonymous && authUser.email && (
                  <div className="space-y-2">
                    <button
                      type="button"
                      onClick={() => {
                        setIsSetPasswordOpen((prev) => !prev);
                        setMenuFeedback(null);
                      }}
                      className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium text-[var(--tf-text)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] border border-[var(--tf-border)] transition-colors tf-press"
                    >
                      <KeyRound className="w-3.5 h-3.5" />
                      <span>{t.auth.setPasswordMenuBtn}</span>
                    </button>

                    {isSetPasswordOpen && (
                      <form
                        onSubmit={handleDirectPasswordSave}
                        className="p-2.5 rounded-md bg-[var(--tf-canvas)] border border-[var(--tf-border)] space-y-2"
                      >
                        <p className="text-[11px] font-medium text-[var(--tf-text-secondary)]">
                          {t.auth.setPasswordTitle}
                        </p>
                        <input
                          type="password"
                          value={newPasswordInput}
                          onChange={(e) => setNewPasswordInput(e.target.value)}
                          placeholder={t.auth.newPasswordPlaceholder}
                          className="w-full px-2.5 py-1.5 text-xs rounded border border-[var(--tf-border)] bg-[var(--tf-surface)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:outline-none focus:border-[var(--tf-accent)]"
                        />
                        <button
                          type="submit"
                          disabled={isMenuBusy}
                          className="w-full py-1.5 px-3 rounded bg-[var(--tf-text)] hover:opacity-90 text-[var(--tf-canvas)] text-xs font-semibold flex items-center justify-center gap-1.5 transition-opacity tf-press disabled:opacity-50"
                        >
                          {isMenuBusy && (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          )}
                          <span>{t.auth.savePasswordBtn}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleSendResetLinkForCurrentUser}
                          disabled={isMenuBusy}
                          className="w-full py-1 px-2 text-[11px] font-medium text-[var(--tf-accent)] hover:underline text-center disabled:opacity-50"
                        >
                          {t.auth.sendResetLinkInsteadBtn}
                        </button>
                      </form>
                    )}

                    {menuFeedback && (
                      <div
                        key={menuFeedback.text}
                        className={`p-2 rounded-md border text-[11px] flex items-start gap-1.5 leading-relaxed ${
                          menuFeedback.type === 'success'
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-500'
                            : 'bg-rose-500/10 border-rose-500/30 text-rose-500 tf-shake'
                        }`}
                      >
                        {menuFeedback.type === 'success' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        ) : (
                          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        )}
                        <span>{menuFeedback.text}</span>
                      </div>
                    )}
                  </div>
                )}

                {authUser.isAnonymous && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsMenuOpen(false);
                      openModal('login');
                    }}
                    className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium text-[var(--tf-text)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] border border-[var(--tf-border)] transition-colors tf-press"
                  >
                    <LogIn className="w-3.5 h-3.5" />
                    <span>{t.auth.switchAccountBtn}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleSignOut}
                  className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium text-rose-500 hover:bg-rose-500/10 border border-transparent hover:border-rose-500/20 transition-colors tf-press"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>{t.auth.signOut}</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onPointerEnter={preloadAuth}
              onFocus={preloadAuth}
              onClick={handleGuestSignIn}
              disabled={isSubmitting}
              data-testid="header-guest-login-btn"
              className="h-8 px-2.5 sm:px-3 rounded-md border border-[var(--tf-border-strong)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text)] text-xs font-semibold flex items-center gap-1.5 transition-colors tf-press shrink-0 whitespace-nowrap disabled:opacity-50"
              title={t.auth.guestBtnTitle}
            >
              {isSubmitting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <UserIcon className="w-3.5 h-3.5 shrink-0" />
              )}
              <span className="sm:hidden">{t.auth.guestBtnMobile}</span>
              <span className="hidden sm:inline">{t.auth.guestBtn}</span>
            </button>

            <button
              type="button"
              onPointerEnter={preloadAuth}
              onFocus={preloadAuth}
              onClick={() => openModal('login')}
              className="h-8 px-2.5 sm:px-3 rounded-md bg-[var(--tf-text)] hover:opacity-90 text-[var(--tf-canvas)] text-xs font-semibold flex items-center gap-1.5 transition-opacity tf-press shrink-0 whitespace-nowrap"
              title={t.auth.signInBtnTitle}
            >
              <LogIn className="w-3.5 h-3.5 shrink-0" />
              <span className="sm:hidden">{t.auth.signInBtnMobile}</span>
              <span className="hidden sm:inline">{t.auth.signInBtn}</span>
            </button>
          </div>
        )}
      </div>

      {/* Login / Register Modal */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 tf-fade-in"
          role="dialog"
          aria-modal="true"
          aria-labelledby="auth-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSubmitting) {
              setIsModalOpen(false);
            }
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-[var(--tf-border)] bg-[var(--tf-surface)] text-[var(--tf-text)] shadow-2xl overflow-hidden tf-pop-in">
            {/* Modal Header */}
            <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-card)]">
              <div className="flex items-center gap-2">
                <Image
                  src={logoMark}
                  alt="TabFlow Logo"
                  width={20}
                  height={20}
                  loading="eager"
                  sizes="20px"
                  referrerPolicy="no-referrer"
                  className="w-5 h-5 shrink-0 object-contain"
                />
                <h2 id="auth-modal-title" className="text-sm font-semibold">
                  {t.auth.modalTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                aria-label={t.auth.closeModalAria}
                className="p-1 rounded-md text-[var(--tf-text-muted)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-surface)] transition-colors tf-press"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Mode Switch Tabs (2 Options: Đăng nhập & Đăng ký / Sign In & Sign Up) */}
            <div className="grid grid-cols-2 gap-1 p-1.5 m-4 mb-0 rounded-lg bg-[var(--tf-canvas)] border border-[var(--tf-border)]">
              <button
                type="button"
                onClick={() => resetForm('login')}
                className={`py-2 text-xs font-semibold rounded-md flex items-center justify-center gap-1.5 transition-colors tf-press ${
                  authMode === 'login'
                    ? 'bg-[var(--tf-text)] text-[var(--tf-canvas)] shadow-xs'
                    : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                }`}
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>{t.auth.tabLogin}</span>
              </button>
              <button
                type="button"
                onClick={() => resetForm('register')}
                className={`py-2 text-xs font-semibold rounded-md flex items-center justify-center gap-1.5 transition-colors tf-press ${
                  authMode === 'register'
                    ? 'bg-[var(--tf-text)] text-[var(--tf-canvas)] shadow-xs'
                    : 'text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                }`}
              >
                <UserIcon className="w-3.5 h-3.5" />
                <span>{t.auth.tabRegister}</span>
              </button>
            </div>

            <div className="p-5 space-y-4">
              {/* Primary Google Auth Button */}
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={isSubmitting}
                className="w-full py-2.5 px-4 rounded-lg border border-[var(--tf-border-strong)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text)] text-xs font-semibold flex items-center justify-center gap-2 transition-colors tf-press disabled:opacity-50"
              >
                <GlobeBadge />
                <span>
                  {authMode === 'login'
                    ? t.auth.googleLogin
                    : t.auth.googleRegister}
                </span>
              </button>

              {/* Firebase Guest Login Button */}
              <button
                type="button"
                onClick={handleGuestSignIn}
                disabled={isSubmitting}
                data-testid="modal-guest-login-btn"
                className="w-full py-2.5 px-4 rounded-lg border border-[var(--tf-border)] bg-[var(--tf-canvas)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text)] text-xs font-semibold flex items-center justify-center gap-2 transition-colors tf-press disabled:opacity-50"
              >
                <UserIcon className="w-3.5 h-3.5 shrink-0" />
                <span>{t.auth.guestModalBtn}</span>
              </button>

              <div className="relative flex items-center justify-center">
                <div className="border-t border-[var(--tf-border)] w-full" />
                <span className="bg-[var(--tf-surface)] px-2.5 text-[10px] uppercase tracking-wider text-[var(--tf-text-muted)] shrink-0">
                  {t.auth.orUseEmail}
                </span>
                <div className="border-t border-[var(--tf-border)] w-full" />
              </div>

              {/* Email / Password Form */}
              <form onSubmit={handleEmailSubmit} className="space-y-3">
                {authMode === 'register' && (
                  <div>
                    <label
                      htmlFor="auth-display-name"
                      className="block text-[11px] font-medium text-[var(--tf-text-secondary)] mb-1"
                    >
                      {t.auth.displayNameLabel}
                    </label>
                    <div className="relative">
                      <UserIcon className="w-3.5 h-3.5 text-[var(--tf-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="auth-display-name"
                        type="text"
                        autoFocus
                        autoComplete="name"
                        maxLength={MAX_DISPLAY_NAME_LENGTH}
                        value={displayName}
                        onChange={(e) => setDisplayName(e.target.value)}
                        placeholder={t.auth.displayNamePlaceholder}
                        className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-[var(--tf-border)] bg-[var(--tf-canvas)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:outline-none focus:border-[var(--tf-accent)]"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="auth-email"
                    className="block text-[11px] font-medium text-[var(--tf-text-secondary)] mb-1"
                  >
                    {t.auth.emailLabel}
                  </label>
                  <div className="relative">
                    <Mail className="w-3.5 h-3.5 text-[var(--tf-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="auth-email"
                      type="email"
                      autoFocus={authMode === 'login'}
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t.auth.emailPlaceholder}
                      className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-[var(--tf-border)] bg-[var(--tf-canvas)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:outline-none focus:border-[var(--tf-accent)]"
                    />
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="auth-password"
                      className="block text-[11px] font-medium text-[var(--tf-text-secondary)]"
                    >
                      {t.auth.passwordLabel}
                    </label>
                    <button
                      type="button"
                      onClick={handleForgotPassword}
                      disabled={isSubmitting}
                      className="text-[11px] font-medium text-[var(--tf-accent)] hover:underline disabled:opacity-50"
                    >
                      {t.auth.forgotPasswordBtn}
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="w-3.5 h-3.5 text-[var(--tf-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      id="auth-password"
                      type="password"
                      autoComplete={
                        authMode === 'register' ? 'new-password' : 'current-password'
                      }
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-[var(--tf-border)] bg-[var(--tf-canvas)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:outline-none focus:border-[var(--tf-accent)]"
                    />
                  </div>
                </div>

                {authMode === 'register' && (
                  <div>
                    <label
                      htmlFor="auth-confirm-password"
                      className="block text-[11px] font-medium text-[var(--tf-text-secondary)] mb-1"
                    >
                      {t.auth.confirmPasswordLabel}
                    </label>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-[var(--tf-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        id="auth-confirm-password"
                        type="password"
                        autoComplete="new-password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full pl-8 pr-3 py-2 text-xs rounded-lg border border-[var(--tf-border)] bg-[var(--tf-canvas)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:outline-none focus:border-[var(--tf-accent)]"
                      />
                    </div>
                  </div>
                )}

                {authError && (
                  <div
                    key={authError}
                    role="alert"
                    className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-500 text-[11px] space-y-2 leading-relaxed tf-shake"
                  >
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{authError}</span>
                    </div>
                    {unauthorizedDomain && (
                      <div className="pt-1.5 border-t border-rose-500/20 space-y-2">
                        <div className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-[var(--tf-canvas)] border border-[var(--tf-border)] text-[var(--tf-text)] font-mono text-[11px]">
                          <span className="truncate">{unauthorizedDomain}</span>
                          <button
                            type="button"
                            onClick={() => handleCopyDomain(unauthorizedDomain)}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] border border-[var(--tf-border)] text-[10px] font-sans font-semibold shrink-0 transition-colors"
                          >
                            {domainCopied ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-500" />
                                <span className="text-emerald-500">
                                  {t.auth.domainCopiedBtn}
                                </span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>{t.auth.copyDomainBtn}</span>
                              </>
                            )}
                          </button>
                        </div>
                        <a
                          href={FIREBASE_AUTHORIZED_DOMAINS_URL}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="w-full py-1.5 px-2.5 rounded bg-rose-500 text-white hover:opacity-90 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-opacity"
                        >
                          <span>{t.auth.openFirebaseDomainsLink}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      </div>
                    )}
                  </div>
                )}

                {authSuccess && (
                  <div className="p-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-500 text-[11px] flex items-start gap-2 leading-relaxed">
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{authSuccess}</span>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="w-full py-2.5 px-4 rounded-lg bg-[var(--tf-text)] hover:opacity-90 text-[var(--tf-canvas)] text-xs font-semibold flex items-center justify-center gap-2 transition-opacity tf-press disabled:opacity-50"
                >
                  {isSubmitting && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>
                    {authMode === 'login'
                      ? t.auth.submitLogin
                      : t.auth.submitRegister}
                  </span>
                </button>
              </form>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function GlobeBadge() {
  return (
    <span className="w-4 h-4 rounded-full bg-[var(--tf-text)] text-[var(--tf-canvas)] flex items-center justify-center text-[10px] font-bold">
      G
    </span>
  );
}
