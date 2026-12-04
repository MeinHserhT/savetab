'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import logoMark from '../public/assets/aistudio/logo-mark.png';
import type { User } from 'firebase/auth';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Mail,
  RefreshCw,
  User as UserIcon,
  X,
} from 'lucide-react';
import { MAX_DISPLAY_NAME_LENGTH } from '@/lib/types';
import type { Translations } from '@/lib/i18n';
import {
  AUTH_SESSION_HINT_KEY,
  clearStaleSignedInSnapshotCaches,
  detectSavedAuthSession,
  hasSyncAuthSessionHint,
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

const FIREBASE_PROJECT_ID =
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || 'cotuong-d864b';
const FIREBASE_AUTHORIZED_DOMAINS_URL =
  `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/settings`;

const FOCUSABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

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
  const providerPhoto =
    firebaseUser.providerData?.find((p) => p.photoURL)?.photoURL ?? null;
  const providerName =
    firebaseUser.providerData?.find((p) => p.displayName)?.displayName ?? null;
  return {
    uid: firebaseUser.uid,
    email: firebaseUser.email,
    displayName:
      firebaseUser.displayName ||
      providerName ||
      (firebaseUser.isAnonymous ? 'Guest User' : null),
    photoURL: firebaseUser.photoURL || providerPhoto,
    emailVerified: firebaseUser.emailVerified,
    isAnonymous: firebaseUser.isAnonymous,
  };
}

function authErrorCode(err: unknown): string {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: string }).code)
    : '';
}

function isChunkLoadError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'ChunkLoadError' ||
    /Loading chunk [\w-]+ failed/i.test(err.message)
  );
}

function mapAuthError(
  err: unknown,
  authText: Translations['auth'],
  fallback: string,
  options?: { isGuest?: boolean }
): string {
  const code = authErrorCode(err);
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return authText.errPopupClosed;
    case 'auth/popup-blocked':
      return authText.errPopupBlocked;
    case 'auth/operation-not-allowed':
    case 'auth/admin-restricted-operation':
      return options?.isGuest
        ? authText.errGuestNotAllowed
        : authText.errOperationNotAllowed;
    case 'auth/invalid-credential':
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-login-credentials':
      return authText.errInvalidCredential;
    case 'auth/email-already-in-use':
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

function getSafeLocalStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function AuthControl() {
  const authUser = useLinkStore((s) => s.authUser);
  const isCloudSynced = useLinkStore((s) => s.isCloudSynced);
  const syncAuthUser = useLinkStore((s) => s.syncAuthUser);
  const reconnectCloudSync = useLinkStore((s) => s.reconnectCloudSync);
  const { t } = useLanguageStore();

  const [isResumingSession, setIsResumingSession] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isGuestSignOutConfirmOpen, setIsGuestSignOutConfirmOpen] =
    useState(false);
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
  const [isRetryingSync, setIsRetryingSync] = useState(false);

  const [isSetPasswordOpen, setIsSetPasswordOpen] = useState(false);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [menuFeedback, setMenuFeedback] = useState<{
    type: 'error' | 'success';
    text: string;
  } | null>(null);
  const [isMenuBusy, setIsMenuBusy] = useState(false);

  const menuRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const setPasswordToggleRef = useRef<HTMLButtonElement>(null);
  const modalDialogRef = useRef<HTMLDivElement>(null);
  const modalReturnFocusRef = useRef<HTMLElement | null>(null);
  const guestConfirmDialogRef = useRef<HTMLDivElement>(null);
  const guestConfirmCancelBtnRef = useRef<HTMLButtonElement>(null);
  const guestConfirmReturnFocusRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef(true);
  const authUnsubRef = useRef<(() => void) | null>(null);
  const subscribePromiseRef = useRef<Promise<FirebaseModule> | null>(null);
  const copyDomainTimerRef = useRef<number | null>(null);
  const chunkRetryTimerRef = useRef<number | null>(null);
  const pendingRegistrationNameRef = useRef<{
    email: string;
    displayName: string;
  } | null>(null);

  const ensureAuthSubscribed = useCallback((): Promise<FirebaseModule> => {
    if (authUnsubRef.current) {
      const cached = getLoadedFirebase();
      if (cached) {
        return Promise.resolve(cached);
      }
    }
    if (!subscribePromiseRef.current) {
      // Retry once on transient chunk fetch errors before surfacing a failure.
      const loadWithRetry = () =>
        loadFirebase().catch((err) => {
          if (!isChunkLoadError(err)) throw err;
          return new Promise<FirebaseModule>((resolve, reject) => {
            chunkRetryTimerRef.current = window.setTimeout(() => {
              chunkRetryTimerRef.current = null;
              loadFirebase().then(resolve, reject);
            }, 200);
          });
        });

      subscribePromiseRef.current = loadWithRetry()
        .then((fb) => {
          if (mountedRef.current && !authUnsubRef.current) {
            authUnsubRef.current = fb.onAuthStateChanged(
              fb.auth,
              (firebaseUser) => {
                if (mountedRef.current) {
                  setIsResumingSession(false);
                }
                const storage = getSafeLocalStorage();
                if (storage) {
                  setAuthSessionHint(storage, Boolean(firebaseUser));
                  if (!firebaseUser) {
                    clearStaleSignedInSnapshotCaches(storage);
                  }
                }
                const summary = firebaseUser
                  ? toAuthUserSummary(firebaseUser)
                  : null;
                // Avoid writing fallback 'TabFlow User' while email registration is updating displayName.
                if (
                  summary &&
                  !summary.displayName &&
                  pendingRegistrationNameRef.current &&
                  summary.email?.toLowerCase() ===
                    pendingRegistrationNameRef.current.email
                ) {
                  summary.displayName =
                    pendingRegistrationNameRef.current.displayName;
                }
                void syncAuthUser(summary);
              }
            );
          }
          return fb;
        })
        .catch((error) => {
          subscribePromiseRef.current = null;
          if (mountedRef.current) {
            setIsResumingSession(false);
          }
          throw error;
        });
    }
    return subscribePromiseRef.current;
  }, [syncAuthUser]);

  const preloadAuth = useCallback(() => {
    void ensureAuthSubscribed().catch(() => {});
  }, [ensureAuthSubscribed]);

  // Lazily attach Firebase Auth only when a returning session exists or sign-in starts.
  useEffect(() => {
    let cancelled = false;
    mountedRef.current = true;

    if (hasSyncAuthSessionHint(getSafeLocalStorage())) {
      setIsResumingSession(true);
    }

    void detectSavedAuthSession().then((hasSession) => {
      if (cancelled || authUnsubRef.current || subscribePromiseRef.current) {
        return;
      }
      if (hasSession) {
        setIsResumingSession(true);
        void ensureAuthSubscribed().catch((err) => {
          console.error('Firebase auth resume error:', err);
          if (
            !cancelled &&
            !authUnsubRef.current &&
            !subscribePromiseRef.current
          ) {
            setIsResumingSession(false);
            void syncAuthUser(null);
          }
        });
      } else {
        setIsResumingSession(false);
        void syncAuthUser(null);
      }
    });

    const handleStorage = (event: StorageEvent) => {
      if (event.key === AUTH_SESSION_HINT_KEY && event.newValue === '1') {
        void ensureAuthSubscribed().catch(() => {});
        return;
      }
      if (
        (event.key === AUTH_SESSION_HINT_KEY && event.newValue !== '1') ||
        event.key === null
      ) {
        if (!useLinkStore.getState().authUser) return;
        const loadedFb = getLoadedFirebase();
        if (loadedFb?.auth.currentUser) {
          void loadedFb.signOut(loadedFb.auth).catch(() => {
            void syncAuthUser(null);
          });
        } else {
          void syncAuthUser(null);
        }
      }
    };
    window.addEventListener('storage', handleStorage);

    return () => {
      cancelled = true;
      mountedRef.current = false;
      window.removeEventListener('storage', handleStorage);
      if (copyDomainTimerRef.current !== null) {
        window.clearTimeout(copyDomainTimerRef.current);
        copyDomainTimerRef.current = null;
      }
      if (chunkRetryTimerRef.current !== null) {
        window.clearTimeout(chunkRetryTimerRef.current);
        chunkRetryTimerRef.current = null;
      }
      authUnsubRef.current?.();
      authUnsubRef.current = null;
      subscribePromiseRef.current = null;
    };
  }, [ensureAuthSubscribed, syncAuthUser]);

  const closeMenu = useCallback((restoreFocus = false) => {
    setIsMenuOpen(false);
    setIsSetPasswordOpen(false);
    if (restoreFocus) {
      requestAnimationFrame(() => {
        menuTriggerRef.current?.focus();
      });
    }
  }, []);

  useEffect(() => {
    if (!isMenuOpen) return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        closeMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        closeMenu(false);
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (isSetPasswordOpen) {
          setIsSetPasswordOpen(false);
          setMenuFeedback(null);
          requestAnimationFrame(() => {
            setPasswordToggleRef.current?.focus();
          });
          return;
        }
        closeMenu(true);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMenuOpen, isSetPasswordOpen, closeMenu]);

  const resetForm = (nextMode: AuthMode = 'login') => {
    setAuthMode(nextMode);
    setAuthError(null);
    setAuthSuccess(null);
    setUnauthorizedDomain(null);
    setPassword('');
    setConfirmPassword('');
  };

  const openModal = (mode: AuthMode = 'login') => {
    if (!isModalOpen && document.querySelector('[role="dialog"]')) {
      return;
    }
    modalReturnFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    preloadAuth();
    resetForm(mode);
    setIsModalOpen(true);
  };

  const closeModal = useCallback((restoreFocus = true) => {
    setIsModalOpen(false);
    const target = modalReturnFocusRef.current;
    modalReturnFocusRef.current = null;
    if (restoreFocus && target) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (target.isConnected) {
            target.focus();
          }
        });
      });
    }
  }, []);

  const closeGuestSignOutConfirm = useCallback((restoreFocus = true) => {
    setIsGuestSignOutConfirmOpen(false);
    const target = guestConfirmReturnFocusRef.current;
    guestConfirmReturnFocusRef.current = null;
    if (restoreFocus && target) {
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (target.isConnected) {
            target.focus();
          }
        });
      });
    }
  }, []);

  useEffect(() => {
    if (!isModalOpen) return;
    window.dispatchEvent(
      new CustomEvent('tabflow:external-modal', { detail: { delta: 1 } })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent('tabflow:external-modal', { detail: { delta: -1 } })
      );
    };
  }, [isModalOpen]);

  useEffect(() => {
    if (!isGuestSignOutConfirmOpen) return;
    window.dispatchEvent(
      new CustomEvent('tabflow:external-modal', { detail: { delta: 1 } })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent('tabflow:external-modal', { detail: { delta: -1 } })
      );
    };
  }, [isGuestSignOutConfirmOpen]);

  useEffect(() => {
    if (!isModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape' && !isSubmitting) {
        e.preventDefault();
        closeModal(true);
        return;
      }
      if (e.key !== 'Tab' || !modalDialogRef.current) return;
      const focusables = Array.from(
        modalDialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const activeEl = document.activeElement;
      const isInsideFocusable =
        activeEl instanceof HTMLElement && focusables.includes(activeEl);
      if (!isInsideFocusable) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && activeEl === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && activeEl === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isModalOpen, isSubmitting, closeModal]);

  useEffect(() => {
    if (!isGuestSignOutConfirmOpen) return;
    const frame = requestAnimationFrame(() => {
      guestConfirmCancelBtnRef.current?.focus();
    });
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closeGuestSignOutConfirm(true);
        return;
      }
      if (e.key !== 'Tab' || !guestConfirmDialogRef.current) return;
      const focusables = Array.from(
        guestConfirmDialogRef.current.querySelectorAll<HTMLElement>(
          FOCUSABLE_SELECTOR
        )
      );
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const activeEl = document.activeElement;
      const isInsideFocusable =
        activeEl instanceof HTMLElement && focusables.includes(activeEl);
      if (!isInsideFocusable) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && activeEl === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && activeEl === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isGuestSignOutConfirmOpen, closeGuestSignOutConfirm]);

  const handleCopyDomain = async (domainToCopy: string) => {
    try {
      await navigator.clipboard.writeText(domainToCopy);
      setDomainCopied(true);
      if (copyDomainTimerRef.current !== null) {
        window.clearTimeout(copyDomainTimerRef.current);
      }
      copyDomainTimerRef.current = window.setTimeout(() => {
        copyDomainTimerRef.current = null;
        if (mountedRef.current) {
          setDomainCopied(false);
        }
      }, 2000);
    } catch {
      // Clipboard write may be denied in restricted frames.
    }
  };

  const handleGoogleSignIn = async () => {
    setIsSubmitting(true);
    setAuthError(null);
    setAuthSuccess(null);
    setUnauthorizedDomain(null);
    try {
      // Invoke popup synchronously when Firebase is already ready so popup blockers never trigger.
      const cachedFb = authUnsubRef.current ? getLoadedFirebase() : null;
      const fb = cachedFb ?? (await ensureAuthSubscribed());
      const current = fb.auth.currentUser;
      if (current?.isAnonymous) {
        try {
          const result = await fb.linkWithPopup(
            current,
            fb.googleProvider,
            fb.browserPopupRedirectResolver
          );
          // Linking keeps the anonymous profile label: copy name and photo from Google.
          const googleProfile = result.user.providerData.find(
            (p) => p.providerId === fb.GoogleAuthProvider.PROVIDER_ID
          );
          const nextDisplayName =
            googleProfile?.displayName || result.user.displayName;
          const nextPhotoURL =
            googleProfile?.photoURL || result.user.photoURL || null;
          if (googleProfile?.displayName || googleProfile?.photoURL) {
            try {
              await fb.updateProfile(result.user, {
                displayName: nextDisplayName,
                photoURL: nextPhotoURL,
              });
            } catch (profileErr) {
              console.warn('Google profile copy skipped:', profileErr);
            }
          }
          // Linking keeps the uid so onAuthStateChanged does not fire; refresh the summary directly.
          await syncAuthUser({
            ...toAuthUserSummary(result.user),
            displayName: nextDisplayName,
            photoURL: nextPhotoURL,
          });
        } catch (linkErr) {
          const linkCode = authErrorCode(linkErr);
          if (
            linkCode !== 'auth/credential-already-in-use' &&
            linkCode !== 'auth/email-already-in-use'
          ) {
            throw linkErr;
          }
          // Existing Google account: switching uid starts a new session that merges guest tabs.
          const credential = fb.GoogleAuthProvider.credentialFromError(
            linkErr as Parameters<typeof fb.GoogleAuthProvider.credentialFromError>[0]
          );
          if (!credential) throw linkErr;
          await fb.signInWithCredential(fb.auth, credential);
        }
      } else {
        const result = await fb.signInWithPopup(
          fb.auth,
          fb.googleProvider,
          fb.browserPopupRedirectResolver
        );
        await syncAuthUser(toAuthUserSummary(result.user));
      }
      closeModal(false);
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
      } else {
        setAuthError(mapAuthError(err, t.auth, t.auth.errGoogleFailed));
      }
    } finally {
      if (mountedRef.current) {
        setIsSubmitting(false);
      }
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
          // Optional anonymous display name update.
        }
      }
      // onAuthStateChanged starts the session; syncing here too would race it.
      closeModal(false);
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
      } else {
        setAuthError(
          mapAuthError(err, t.auth, t.auth.errGenericAuth, { isGuest: true })
        );
      }
      if (isModalOpen || !document.querySelector('[role="dialog"]')) {
        setIsModalOpen(true);
      }
    } finally {
      if (mountedRef.current) {
        setIsSubmitting(false);
      }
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
      setAuthError(mapAuthError(err, t.auth, t.auth.errGenericAuth));
    } finally {
      if (mountedRef.current) {
        setIsSubmitting(false);
      }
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
      setMenuFeedback({
        type: 'error',
        text: mapAuthError(err, t.auth, t.auth.errGenericAuth),
      });
    } finally {
      if (mountedRef.current) {
        setIsMenuBusy(false);
      }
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
        text: mapAuthError(err, t.auth, t.auth.errGenericAuth),
      });
    } finally {
      if (mountedRef.current) {
        setIsMenuBusy(false);
      }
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
        pendingRegistrationNameRef.current = {
          email: trimmedEmail.toLowerCase(),
          displayName: trimmedName,
        };
        const cred = await fb.createUserWithEmailAndPassword(
          fb.auth,
          trimmedEmail,
          password
        );
        if (trimmedName) {
          await fb.updateProfile(cred.user, { displayName: trimmedName });
        }
        const registeredSummary: AuthUserSummary = {
          ...toAuthUserSummary(cred.user),
          displayName: trimmedName || cred.user.displayName,
        };
        await syncAuthUser(registeredSummary);
        await fb
          .upsertUserProfileInFirestore(registeredSummary)
          .catch((profileErr) => {
            console.warn('Registered profile save skipped:', profileErr);
          });
        void fb.sendEmailVerification(cred.user).catch(() => {
          // Ignore verification email rate limits.
        });
        closeModal(false);
      } else {
        await fb.signInWithEmailAndPassword(fb.auth, trimmedEmail, password);
        closeModal(false);
      }
    } catch (err: unknown) {
      setAuthError(mapAuthError(err, t.auth, t.auth.errGenericAuth));
    } finally {
      pendingRegistrationNameRef.current = null;
      if (mountedRef.current) {
        setIsSubmitting(false);
      }
    }
  };

  const performSignOut = async () => {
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

  const handleSignOutClick = async () => {
    if (authUser?.isAnonymous) {
      guestConfirmReturnFocusRef.current =
        menuTriggerRef.current ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null);
      setIsMenuOpen(false);
      setIsSetPasswordOpen(false);
      setMenuFeedback(null);
      setIsGuestSignOutConfirmOpen(true);
      return;
    }
    await performSignOut();
  };

  const handleRetrySync = async () => {
    setIsRetryingSync(true);
    try {
      await reconnectCloudSync();
    } finally {
      if (mountedRef.current) {
        setIsRetryingSync(false);
      }
    }
  };

  const handleModeTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      const nextMode: AuthMode = authMode === 'login' ? 'register' : 'login';
      resetForm(nextMode);
      requestAnimationFrame(() => {
        document
          .getElementById(
            nextMode === 'login' ? 'auth-tab-login' : 'auth-tab-register'
          )
          ?.focus();
      });
    }
  };

  const userLabel = authUser?.isAnonymous
    ? t.auth.guestDisplayName
    : authUser?.displayName ||
      (authUser?.email ? authUser.email.split('@')[0] : t.auth.accountFallback);

  const modalContent =
    isModalOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--tf-scrim)] p-4 tf-fade-in"
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-modal-title"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isSubmitting) {
                closeModal(true);
              }
            }}
          >
            <div
              ref={modalDialogRef}
              className="w-full max-w-md rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden tf-pop-in"
            >
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)]">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Image
                    src={logoMark}
                    alt=""
                    width={22}
                    height={22}
                    loading="eager"
                    sizes="22px"
                    referrerPolicy="no-referrer"
                    className="w-[22px] h-[22px] shrink-0 object-contain"
                  />
                  <h2
                    id="auth-modal-title"
                    className="tf-heading text-[var(--tf-text)] truncate"
                  >
                    {t.auth.modalTitle}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => closeModal(true)}
                  disabled={isSubmitting}
                  aria-label={t.auth.closeModalAria}
                  className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-8 md:h-8 rounded-[var(--tf-radius-sm)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors tf-press shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="px-5 pt-4">
                <div
                  role="tablist"
                  aria-label={t.auth.modalTitle}
                  className="tf-segmented grid-cols-2 w-full"
                >
                  <span
                    aria-hidden="true"
                    className={`tf-segmented-thumb w-[calc(50%-2px)] ${
                      authMode === 'register' ? 'translate-x-full' : ''
                    }`}
                  />
                  <button
                    type="button"
                    role="tab"
                    id="auth-tab-login"
                    aria-selected={authMode === 'login'}
                    aria-controls="auth-form-panel"
                    tabIndex={authMode === 'login' ? 0 : -1}
                    onClick={() => resetForm('login')}
                    onKeyDown={handleModeTabKeyDown}
                    className={`tf-segmented-item min-h-[44px] md:min-h-0 md:h-9 gap-1.5 tf-press ${
                      authMode === 'login'
                        ? 'font-semibold text-[var(--tf-text)]'
                        : 'font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                    }`}
                  >
                    <LogIn className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{t.auth.tabLogin}</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    id="auth-tab-register"
                    aria-selected={authMode === 'register'}
                    aria-controls="auth-form-panel"
                    tabIndex={authMode === 'register' ? 0 : -1}
                    onClick={() => resetForm('register')}
                    onKeyDown={handleModeTabKeyDown}
                    className={`tf-segmented-item min-h-[44px] md:min-h-0 md:h-9 gap-1.5 tf-press ${
                      authMode === 'register'
                        ? 'font-semibold text-[var(--tf-text)]'
                        : 'font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
                    }`}
                  >
                    <UserIcon
                      className="w-3.5 h-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{t.auth.tabRegister}</span>
                  </button>
                </div>
              </div>

              <div
                id="auth-form-panel"
                role="tabpanel"
                aria-labelledby={
                  authMode === 'login' ? 'auth-tab-login' : 'auth-tab-register'
                }
                className="p-5 space-y-4 max-h-[calc(100dvh-10rem)] overflow-y-auto"
              >
                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={isSubmitting}
                    className="w-full min-h-[44px] md:min-h-[40px] px-4 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-strong)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text)] tf-text-sm font-semibold flex items-center justify-center gap-2 transition-colors tf-press disabled:opacity-50"
                  >
                    <GoogleMark />
                    <span>
                      {authMode === 'login'
                        ? t.auth.googleLogin
                        : t.auth.googleRegister}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleGuestSignIn}
                    disabled={isSubmitting}
                    data-testid="modal-guest-login-btn"
                    className="w-full min-h-[44px] md:min-h-[40px] px-4 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-transparent hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] tf-text-sm font-medium flex items-center justify-center gap-2 transition-colors tf-press disabled:opacity-50"
                  >
                    <UserIcon
                      className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
                      aria-hidden="true"
                    />
                    <span>{t.auth.guestModalBtn}</span>
                  </button>
                </div>

                <div className="relative flex items-center justify-center">
                  <div className="border-t border-[var(--tf-border)] w-full" />
                  <span className="bg-[var(--tf-elevated)] px-3 tf-text-sm text-[var(--tf-text-muted)] shrink-0">
                    {t.auth.orUseEmail}
                  </span>
                  <div className="border-t border-[var(--tf-border)] w-full" />
                </div>

                <form onSubmit={handleEmailSubmit} className="space-y-3.5">
                  {authMode === 'register' && (
                    <div>
                      <label
                        htmlFor="auth-display-name"
                        className="block tf-text-sm font-medium text-[var(--tf-text-secondary)] mb-1.5"
                      >
                        {t.auth.displayNameLabel}
                      </label>
                      <div className="relative">
                        <UserIcon
                          className="w-4 h-4 text-[var(--tf-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="auth-display-name"
                          type="text"
                          autoFocus
                          autoComplete="name"
                          maxLength={MAX_DISPLAY_NAME_LENGTH}
                          value={displayName}
                          onChange={(e) => setDisplayName(e.target.value)}
                          placeholder={t.auth.displayNamePlaceholder}
                          className="w-full min-h-[44px] md:min-h-[40px] pl-9 pr-3 py-2 tf-text-body rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
                        />
                      </div>
                    </div>
                  )}

                  <div>
                    <label
                      htmlFor="auth-email"
                      className="block tf-text-sm font-medium text-[var(--tf-text-secondary)] mb-1.5"
                    >
                      {t.auth.emailLabel}
                    </label>
                    <div className="relative">
                      <Mail
                        className="w-4 h-4 text-[var(--tf-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        id="auth-email"
                        type="email"
                        autoFocus={authMode === 'login'}
                        autoComplete="email"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder={t.auth.emailPlaceholder}
                        className="w-full min-h-[44px] md:min-h-[40px] pl-9 pr-3 py-2 tf-text-body rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label
                        htmlFor="auth-password"
                        className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                      >
                        {t.auth.passwordLabel}
                      </label>
                      <button
                        type="button"
                        onClick={handleForgotPassword}
                        disabled={isSubmitting}
                        className="min-h-[44px] md:min-h-0 px-1 -mr-1 inline-flex items-center tf-text-sm font-medium text-[var(--tf-accent-text)] hover:underline disabled:opacity-50"
                      >
                        {t.auth.forgotPasswordBtn}
                      </button>
                    </div>
                    <div className="relative">
                      <Lock
                        className="w-4 h-4 text-[var(--tf-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        id="auth-password"
                        type="password"
                        autoComplete={
                          authMode === 'register'
                            ? 'new-password'
                            : 'current-password'
                        }
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="w-full min-h-[44px] md:min-h-[40px] pl-9 pr-3 py-2 tf-text-body rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
                      />
                    </div>
                  </div>

                  {authMode === 'register' && (
                    <div>
                      <label
                        htmlFor="auth-confirm-password"
                        className="block tf-text-sm font-medium text-[var(--tf-text-secondary)] mb-1.5"
                      >
                        {t.auth.confirmPasswordLabel}
                      </label>
                      <div className="relative">
                        <Lock
                          className="w-4 h-4 text-[var(--tf-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                          aria-hidden="true"
                        />
                        <input
                          id="auth-confirm-password"
                          type="password"
                          autoComplete="new-password"
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="••••••••"
                          className="w-full min-h-[44px] md:min-h-[40px] pl-9 pr-3 py-2 tf-text-body rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
                        />
                      </div>
                    </div>
                  )}

                  {authError && (
                    <div
                      key={authError}
                      role="alert"
                      className="p-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-danger-soft)] border border-[var(--tf-danger-border)] text-[var(--tf-danger)] tf-text-sm space-y-2.5 tf-shake"
                    >
                      <div className="flex items-start gap-2">
                        <AlertCircle
                          className="w-4 h-4 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <span>{authError}</span>
                      </div>
                      {unauthorizedDomain && (
                        <div className="pt-2.5 border-t border-[var(--tf-danger-border)] space-y-2.5">
                          <div className="flex items-center justify-between gap-2 py-1 text-[var(--tf-text)] tf-text-sm tf-tabular">
                            <span className="truncate font-medium">
                              {unauthorizedDomain}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleCopyDomain(unauthorizedDomain)}
                              className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[36px] px-2.5 rounded-[var(--tf-radius-sm)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] border border-[var(--tf-border-control)] text-[var(--tf-text)] tf-text-sm font-medium shrink-0 transition-colors"
                            >
                              {domainCopied ? (
                                <>
                                  <Check
                                    className="w-3.5 h-3.5 text-[var(--tf-success)]"
                                    aria-hidden="true"
                                  />
                                  <span className="text-[var(--tf-success)]">
                                    {t.auth.domainCopiedBtn}
                                  </span>
                                </>
                              ) : (
                                <>
                                  <Copy
                                    className="w-3.5 h-3.5"
                                    aria-hidden="true"
                                  />
                                  <span>{t.auth.copyDomainBtn}</span>
                                </>
                              )}
                            </button>
                          </div>
                          <a
                            href={FIREBASE_AUTHORIZED_DOMAINS_URL}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full min-h-[44px] md:min-h-[38px] px-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-danger)] text-[var(--tf-danger-fg)] hover:opacity-90 tf-text-sm font-semibold flex items-center justify-center gap-1.5 transition-opacity"
                          >
                            <span>{t.auth.openFirebaseDomainsLink}</span>
                            <ExternalLink
                              className="w-3.5 h-3.5 shrink-0"
                              aria-hidden="true"
                            />
                          </a>
                        </div>
                      )}
                    </div>
                  )}

                  {authSuccess && (
                    <div
                      role="status"
                      aria-live="polite"
                      className="p-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-success-soft)] border border-[var(--tf-success-border)] text-[var(--tf-success)] tf-text-sm flex items-start gap-2 tf-pop-in"
                    >
                      <CheckCircle2
                        className="w-4 h-4 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <span>{authSuccess}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full min-h-[44px] md:min-h-[40px] px-4 rounded-[var(--tf-radius-md)] bg-[var(--tf-text)] hover:opacity-90 text-[var(--tf-canvas)] tf-text-sm font-semibold flex items-center justify-center gap-2 transition-opacity tf-press disabled:opacity-50"
                  >
                    {isSubmitting && (
                      <Loader2
                        className="w-4 h-4 animate-spin"
                        aria-hidden="true"
                      />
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
          </div>,
          document.body
        )
      : null;

  const guestSignOutConfirmModal =
    isGuestSignOutConfirmOpen && typeof document !== 'undefined'
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="auth-guest-signout-title"
            data-testid="guest-signout-confirm-modal"
            onClick={(e) => {
              if (e.target === e.currentTarget) {
                closeGuestSignOutConfirm(true);
              }
            }}
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--tf-scrim)] tf-fade-in"
          >
            <div
              ref={guestConfirmDialogRef}
              className="w-full max-w-sm rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden tf-pop-in"
            >
              <div className="px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
                <h2
                  id="auth-guest-signout-title"
                  className="tf-heading text-[var(--tf-text)] flex items-center gap-2 min-w-0"
                >
                  <AlertTriangle
                    className="w-4 h-4 text-[var(--tf-danger)] shrink-0"
                    aria-hidden="true"
                  />
                  <span className="truncate">
                    {t.auth.confirmGuestSignOutTitle}
                  </span>
                </h2>
                <button
                  type="button"
                  onClick={() => closeGuestSignOutConfirm(true)}
                  aria-label={t.auth.closeModalAria}
                  className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-8 md:h-8 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="p-5 space-y-4">
                <p className="tf-text-body text-[var(--tf-text-secondary)]">
                  {t.auth.confirmGuestSignOut}
                </p>

                <div className="pt-1 flex items-center justify-end gap-2">
                  <button
                    ref={guestConfirmCancelBtnRef}
                    type="button"
                    onClick={() => closeGuestSignOutConfirm(true)}
                    className="min-h-[44px] md:min-h-[38px] px-4 py-2 tf-text-sm font-medium rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press"
                  >
                    {t.sidebar.cancel}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      closeGuestSignOutConfirm(false);
                      await performSignOut();
                    }}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[38px] px-4 py-2 tf-text-sm font-semibold rounded-[var(--tf-radius-md)] bg-[var(--tf-danger)] hover:opacity-90 text-[var(--tf-danger-fg)] transition-opacity duration-150 tf-press"
                  >
                    <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{t.auth.confirmGuestSignOutBtn}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      <div className="flex items-center gap-1.5 xl:gap-2">
        {isResumingSession && !authUser ? (
          <div
            role="status"
            aria-live="polite"
            aria-busy="true"
            className="min-h-[44px] md:min-h-0 md:h-8 px-3 inline-flex items-center gap-2 tf-text-sm text-[var(--tf-text-secondary)] whitespace-nowrap"
          >
            <Loader2
              className="w-3.5 h-3.5 animate-spin text-[var(--tf-accent)] shrink-0"
              aria-hidden="true"
            />
            <span>{t.auth.loading}</span>
          </div>
        ) : authUser ? (
          <div className="relative" ref={menuRef}>
            <button
              ref={menuTriggerRef}
              type="button"
              aria-expanded={isMenuOpen}
              aria-haspopup="true"
              aria-controls="auth-account-menu"
              onClick={() => {
                setIsMenuOpen((prev) => !prev);
                setMenuFeedback(null);
              }}
              className="min-h-[44px] md:min-h-0 md:h-8 pl-2 pr-2.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] flex items-center gap-2 tf-text-sm font-medium transition-colors tf-press"
              title={t.auth.accountSyncTitle}
            >
              {authUser.photoURL ? (
                <img
                  src={getSizedAvatarUrl(authUser.photoURL, 22)}
                  alt=""
                  width={22}
                  height={22}
                  loading="eager"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-[22px] h-[22px] rounded-full object-cover shrink-0"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="w-[22px] h-[22px] rounded-full bg-[var(--tf-text)] text-[var(--tf-canvas)] flex items-center justify-center tf-text-sm font-semibold shrink-0"
                >
                  {userLabel.slice(0, 1).toUpperCase()}
                </span>
              )}
              <span className="max-w-[110px] md:max-w-[148px] truncate">
                {userLabel}
              </span>
              <ChevronDown
                className="w-3.5 h-3.5 text-[var(--tf-text-muted)] shrink-0"
                aria-hidden="true"
              />
            </button>

            {isMenuOpen && (
              <div
                id="auth-account-menu"
                role="region"
                aria-label={t.auth.accountSyncTitle}
                className="absolute right-0 mt-1.5 w-72 max-w-[calc(100vw-1.5rem)] rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] tf-popover p-3.5 z-50 space-y-3 tf-pop-in origin-top-right"
              >
                <div className="flex items-start gap-3 pb-3 border-b border-[var(--tf-border)]">
                  {authUser.photoURL ? (
                    <img
                      src={getSizedAvatarUrl(authUser.photoURL, 34)}
                      alt=""
                      width={34}
                      height={34}
                      loading="lazy"
                      decoding="async"
                      referrerPolicy="no-referrer"
                      className="w-[34px] h-[34px] rounded-full object-cover shrink-0"
                    />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="w-[34px] h-[34px] rounded-full bg-[var(--tf-text)] text-[var(--tf-canvas)] flex items-center justify-center tf-text-body font-semibold shrink-0"
                    >
                      {userLabel.slice(0, 1).toUpperCase()}
                    </span>
                  )}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <p className="tf-text-body font-semibold text-[var(--tf-text)] truncate">
                      {authUser.isAnonymous
                        ? t.auth.guestDisplayName
                        : authUser.displayName || t.auth.userFallback}
                    </p>
                    {authUser.email ? (
                      <p className="tf-text-sm text-[var(--tf-text-muted)] truncate">
                        {authUser.email}
                      </p>
                    ) : authUser.isAnonymous ? (
                      <p className="tf-text-sm text-[var(--tf-text-muted)] truncate">
                        {t.auth.guestAccountSubtext}
                      </p>
                    ) : null}
                    {isCloudSynced ? (
                      <p className="pt-1 inline-flex items-center gap-1.5 tf-text-sm text-[var(--tf-success)] font-medium">
                        <CheckCircle2
                          className="w-3.5 h-3.5 shrink-0"
                          aria-hidden="true"
                        />
                        <span>{t.auth.onlineSyncStatus}</span>
                      </p>
                    ) : (
                      <div className="pt-1.5 space-y-1.5">
                        <p className="inline-flex items-center gap-1.5 tf-text-sm text-[var(--tf-danger)] font-medium">
                          <AlertCircle
                            className="w-3.5 h-3.5 shrink-0"
                            aria-hidden="true"
                          />
                          <span>{t.auth.syncPausedStatus}</span>
                        </p>
                        <button
                          type="button"
                          onClick={handleRetrySync}
                          disabled={isRetryingSync}
                          data-testid="auth-retry-sync-btn"
                          className="w-full min-h-[44px] md:min-h-[30px] inline-flex items-center justify-center gap-1.5 px-2.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] tf-text-sm font-medium transition-colors tf-press disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isRetryingSync ? 'animate-spin' : ''
                            }`}
                            aria-hidden="true"
                          />
                          <span>{t.auth.retrySyncBtn}</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {!authUser.isAnonymous && authUser.email && (
                  <div className="space-y-2.5">
                    <button
                      ref={setPasswordToggleRef}
                      type="button"
                      aria-expanded={isSetPasswordOpen}
                      onClick={() => {
                        setIsSetPasswordOpen((prev) => !prev);
                        setMenuFeedback(null);
                      }}
                      className="w-full min-h-[44px] md:min-h-[36px] flex items-center justify-center gap-2 px-3 rounded-[var(--tf-radius-md)] tf-text-sm font-medium text-[var(--tf-text)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] border border-[var(--tf-border-control)] hover:border-[var(--tf-border-strong)] transition-colors tf-press"
                    >
                      <KeyRound
                        className="w-3.5 h-3.5 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{t.auth.setPasswordMenuBtn}</span>
                    </button>

                    {isSetPasswordOpen && (
                      <form
                        onSubmit={handleDirectPasswordSave}
                        className="pt-2.5 border-t border-[var(--tf-border)] space-y-2.5"
                      >
                        <label
                          htmlFor="auth-new-password"
                          className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                        >
                          {t.auth.setPasswordTitle}
                        </label>
                        <input
                          id="auth-new-password"
                          type="password"
                          autoComplete="new-password"
                          value={newPasswordInput}
                          onChange={(e) => setNewPasswordInput(e.target.value)}
                          placeholder={t.auth.newPasswordPlaceholder}
                          className="w-full min-h-[44px] md:min-h-[38px] px-3 py-1.5 tf-text-sm rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
                        />
                        <button
                          type="submit"
                          disabled={isMenuBusy}
                          className="w-full min-h-[44px] md:min-h-[36px] px-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-text)] hover:opacity-90 text-[var(--tf-canvas)] tf-text-sm font-semibold flex items-center justify-center gap-1.5 transition-opacity tf-press disabled:opacity-50"
                        >
                          {isMenuBusy && (
                            <Loader2
                              className="w-3.5 h-3.5 animate-spin"
                              aria-hidden="true"
                            />
                          )}
                          <span>{t.auth.savePasswordBtn}</span>
                        </button>
                        <button
                          type="button"
                          onClick={handleSendResetLinkForCurrentUser}
                          disabled={isMenuBusy}
                          className="w-full min-h-[44px] md:min-h-[32px] py-1.5 px-2 tf-text-sm font-medium text-[var(--tf-accent-text)] hover:underline text-center disabled:opacity-50"
                        >
                          {t.auth.sendResetLinkInsteadBtn}
                        </button>
                      </form>
                    )}

                    {menuFeedback && (
                      <div
                        key={menuFeedback.text}
                        role={menuFeedback.type === 'error' ? 'alert' : 'status'}
                        className={`p-2.5 rounded-[var(--tf-radius-md)] border tf-text-sm flex items-start gap-2 ${
                          menuFeedback.type === 'success'
                            ? 'bg-[var(--tf-success-soft)] border-[var(--tf-success-border)] text-[var(--tf-success)]'
                            : 'bg-[var(--tf-danger-soft)] border-[var(--tf-danger-border)] text-[var(--tf-danger)] tf-shake'
                        }`}
                      >
                        {menuFeedback.type === 'success' ? (
                          <CheckCircle2
                            className="w-4 h-4 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
                        ) : (
                          <AlertCircle
                            className="w-4 h-4 shrink-0 mt-0.5"
                            aria-hidden="true"
                          />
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
                    className="w-full min-h-[44px] md:min-h-[36px] flex items-center justify-center gap-2 px-3 rounded-[var(--tf-radius-md)] tf-text-sm font-medium text-[var(--tf-text)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] border border-[var(--tf-border-control)] hover:border-[var(--tf-border-strong)] transition-colors tf-press"
                  >
                    <LogIn
                      className="w-3.5 h-3.5 shrink-0"
                      aria-hidden="true"
                    />
                    <span>{t.auth.switchAccountBtn}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleSignOutClick}
                  className="w-full min-h-[44px] md:min-h-[36px] flex items-center justify-center gap-2 px-3 rounded-[var(--tf-radius-md)] tf-text-sm font-medium text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] border border-transparent hover:border-[var(--tf-danger-border)] transition-colors tf-press"
                >
                  <LogOut
                    className="w-3.5 h-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{t.auth.signOut}</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 xl:gap-2">
            <button
              type="button"
              onPointerEnter={preloadAuth}
              onFocus={preloadAuth}
              onClick={handleGuestSignIn}
              disabled={isSubmitting}
              data-testid="header-guest-login-btn"
              className="min-h-[44px] md:min-h-0 md:h-8 px-2.5 xl:px-3 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-transparent hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] tf-text-sm font-medium flex items-center gap-1.5 transition-colors tf-press shrink-0 whitespace-nowrap disabled:opacity-50"
              title={t.auth.guestBtnTitle}
            >
              {isSubmitting ? (
                <Loader2
                  className="w-3.5 h-3.5 animate-spin shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <UserIcon
                  className="w-3.5 h-3.5 text-[var(--tf-text-secondary)] shrink-0"
                  aria-hidden="true"
                />
              )}
              <span className="md:hidden">{t.auth.guestBtnMobile}</span>
              <span className="hidden md:inline">{t.auth.guestBtn}</span>
            </button>

            <button
              type="button"
              onPointerEnter={preloadAuth}
              onFocus={preloadAuth}
              onClick={() => openModal('login')}
              className="min-h-[44px] md:min-h-0 md:h-8 px-2.5 xl:px-3.5 rounded-[var(--tf-radius-md)] bg-[var(--tf-text)] hover:opacity-90 text-[var(--tf-canvas)] tf-text-sm font-semibold flex items-center gap-1.5 transition-opacity tf-press shrink-0 whitespace-nowrap"
              title={t.auth.signInBtnTitle}
            >
              <LogIn className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="md:hidden">{t.auth.signInBtnMobile}</span>
              <span className="hidden md:inline">{t.auth.signInBtn}</span>
            </button>
          </div>
        )}
      </div>

      {modalContent}
      {guestSignOutConfirmModal}
    </>
  );
}

function GoogleMark() {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="w-4 h-4 shrink-0 text-[var(--tf-text)]"
    >
      <path
        d="M21.35 11.1H12v2.92h5.35c-.24 1.54-1.74 4.5-5.35 4.5-3.22 0-5.85-2.67-5.85-5.96S8.78 6.6 12 6.6c1.83 0 3.06.78 3.76 1.45l2.56-2.47C16.67 4.04 14.55 3.1 12 3.1 6.97 3.1 2.9 7.17 2.9 12.2S6.97 21.3 12 21.3c5.26 0 8.75-3.7 8.75-8.9 0-.6-.06-1.05-.15-1.3h-.25Z"
        fill="currentColor"
      />
    </svg>
  );
}
