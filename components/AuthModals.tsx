'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Image from 'next/image';
import logoMark from '../public/assets/aistudio/logo-mark.png';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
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
import {
  type AuthMode,
  authErrorCode,
  getSizedAvatarUrl,
  mapAuthError,
  toAuthUserSummary,
} from '@/lib/auth-helpers';
import {
  type FirebaseModule,
  getLoadedFirebase,
} from '@/lib/firebase-loader';
import {
  type AuthUserSummary,
  useLinkStore,
} from '@/store/useLinkStore';
import { useLanguageStore } from '@/store/useLanguageStore';

const FIREBASE_PROJECT_ID =
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID?.trim() || 'cotuong-d864b';
const FIREBASE_AUTHORIZED_DOMAINS_URL = `https://console.firebase.google.com/project/${FIREBASE_PROJECT_ID}/authentication/settings`;

const FOCUSABLE_SELECTOR =
  'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

export interface AuthDialogModalProps {
  initialMode: AuthMode;
  initialError: string | null;
  initialUnauthorizedDomain: string | null;
  isGuestSubmitting: boolean;
  isAuthSubscribed: () => boolean;
  ensureAuthSubscribed: () => Promise<FirebaseModule>;
  syncAuthUser: (user: AuthUserSummary | null) => Promise<void>;
  onGuestSignIn: () => Promise<void>;
  onPendingRegistrationNameChange: (
    pending: { email: string; displayName: string } | null
  ) => void;
  onClose: (restoreFocus?: boolean) => void;
}

export function AuthDialogModal({
  initialMode,
  initialError,
  initialUnauthorizedDomain,
  isGuestSubmitting,
  isAuthSubscribed,
  ensureAuthSubscribed,
  syncAuthUser,
  onGuestSignIn,
  onPendingRegistrationNameChange,
  onClose,
}: AuthDialogModalProps) {
  const { t } = useLanguageStore();

  const [authMode, setAuthMode] = useState<AuthMode>(initialMode);
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submittingAction, setSubmittingAction] = useState<
    'google' | 'email' | 'forgot' | null
  >(null);
  const [authError, setAuthError] = useState<string | null>(initialError);
  const [authSuccess, setAuthSuccess] = useState<string | null>(null);
  const [unauthorizedDomain, setUnauthorizedDomain] = useState<string | null>(
    initialUnauthorizedDomain
  );
  const [domainCopied, setDomainCopied] = useState(false);
  const [copyDomainError, setCopyDomainError] = useState<string | null>(null);

  const modalDialogRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  const closedRef = useRef(false);
  const copyDomainTimerRef = useRef<number | null>(null);

  const isLocalSubmitting = submittingAction !== null;
  const isSubmitting = isLocalSubmitting || isGuestSubmitting;

  const canUpdateModal = () => mountedRef.current && !closedRef.current;

  const requestClose = (restoreFocus = true) => {
    closedRef.current = true;
    onClose(restoreFocus);
  };

  useEffect(() => {
    mountedRef.current = true;
    closedRef.current = false;
    return () => {
      mountedRef.current = false;
      if (copyDomainTimerRef.current !== null) {
        window.clearTimeout(copyDomainTimerRef.current);
        copyDomainTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    setAuthError(initialError);
    setUnauthorizedDomain(initialUnauthorizedDomain);
    setCopyDomainError(null);
  }, [initialError, initialUnauthorizedDomain]);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('tabflow:external-modal', { detail: { delta: 1 } })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent('tabflow:external-modal', { detail: { delta: -1 } })
      );
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        closedRef.current = true;
        onClose(true);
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
  }, [onClose]);

  const resetForm = (nextMode: AuthMode = 'login') => {
    setAuthMode(nextMode);
    setAuthError(null);
    setAuthSuccess(null);
    setUnauthorizedDomain(null);
    setCopyDomainError(null);
    setPassword('');
    setConfirmPassword('');
  };

  const handleCopyDomain = async (domainToCopy: string) => {
    setCopyDomainError(null);
    try {
      await navigator.clipboard.writeText(domainToCopy);
      if (!canUpdateModal()) return;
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
      if (canUpdateModal()) {
        setDomainCopied(false);
        setCopyDomainError(t.auth.errCopyDomainFailed);
      }
    }
  };

  const handleGoogleSignIn = async () => {
    if (isSubmitting) return;
    setSubmittingAction('google');
    setAuthError(null);
    setAuthSuccess(null);
    setUnauthorizedDomain(null);
    setCopyDomainError(null);
    try {
      // Invoke popup synchronously when Firebase is already ready so popup blockers never trigger.
      const cachedFb = isAuthSubscribed() ? getLoadedFirebase() : null;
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
            linkErr as Parameters<
              typeof fb.GoogleAuthProvider.credentialFromError
            >[0]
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
      if (canUpdateModal()) {
        requestClose(false);
      }
    } catch (err: unknown) {
      if (!canUpdateModal()) return;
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
        setSubmittingAction(null);
      }
    }
  };

  const handleForgotPassword = async () => {
    if (isSubmitting) return;
    setAuthError(null);
    setAuthSuccess(null);
    setCopyDomainError(null);
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setAuthError(t.auth.errResetMissingEmail);
      return;
    }

    setSubmittingAction('forgot');
    try {
      const fb = await ensureAuthSubscribed();
      await fb.sendPasswordResetEmail(fb.auth, trimmedEmail);
      if (canUpdateModal()) {
        setAuthSuccess(t.auth.resetEmailSent(trimmedEmail));
      }
    } catch (err: unknown) {
      if (canUpdateModal()) {
        setAuthError(mapAuthError(err, t.auth, t.auth.errGenericAuth));
      }
    } finally {
      if (mountedRef.current) {
        setSubmittingAction(null);
      }
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    setAuthError(null);
    setAuthSuccess(null);
    setCopyDomainError(null);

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

    setSubmittingAction('email');
    try {
      const fb = await ensureAuthSubscribed();
      if (authMode === 'register') {
        onPendingRegistrationNameChange({
          email: trimmedEmail.toLowerCase(),
          displayName: trimmedName,
        });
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
        if (canUpdateModal()) {
          requestClose(false);
        }
      } else {
        await fb.signInWithEmailAndPassword(fb.auth, trimmedEmail, password);
        if (canUpdateModal()) {
          requestClose(false);
        }
      }
    } catch (err: unknown) {
      if (canUpdateModal()) {
        setAuthError(mapAuthError(err, t.auth, t.auth.errGenericAuth));
      }
    } finally {
      onPendingRegistrationNameChange(null);
      if (mountedRef.current) {
        setSubmittingAction(null);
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

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--tf-scrim)] p-4 tf-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          requestClose(true);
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
            onClick={() => requestClose(true)}
            aria-label={t.auth.closeModalAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-8 md:h-8 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 rounded-[var(--tf-radius-sm)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors tf-press shrink-0 disabled:opacity-50"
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
              className={`tf-segmented-thumb ui-ease w-[calc(50%-2px)] ${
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
              className={`tf-segmented-item min-h-[44px] md:min-h-0 md:h-9 touch:min-h-[44px] touch:h-11 gap-1.5 tf-press ${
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
              className={`tf-segmented-item min-h-[44px] md:min-h-0 md:h-9 touch:min-h-[44px] touch:h-11 gap-1.5 tf-press ${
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
              aria-busy={submittingAction === 'google'}
              className="w-full min-h-[44px] md:min-h-[40px] touch:min-h-[44px] px-4 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-strong)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text)] tf-text-sm font-semibold flex items-center justify-center gap-2 transition-colors tf-press disabled:opacity-50"
            >
              {submittingAction === 'google' ? (
                <Loader2
                  className="w-4 h-4 animate-spin shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <GoogleMark />
              )}
              <span>
                {submittingAction === 'google'
                  ? t.auth.signingIn
                  : authMode === 'login'
                  ? t.auth.googleLogin
                  : t.auth.googleRegister}
              </span>
            </button>

            <button
              type="button"
              onClick={onGuestSignIn}
              disabled={isSubmitting}
              aria-busy={isGuestSubmitting}
              data-testid="modal-guest-login-btn"
              className="w-full min-h-[44px] md:min-h-[40px] touch:min-h-[44px] px-4 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-transparent hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] tf-text-sm font-medium flex items-center justify-center gap-2 transition-colors tf-press disabled:opacity-50"
            >
              {isGuestSubmitting ? (
                <Loader2
                  className="w-4 h-4 animate-spin shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <UserIcon
                  className="w-4 h-4 text-[var(--tf-text-secondary)] shrink-0"
                  aria-hidden="true"
                />
              )}
              <span>
                {isGuestSubmitting ? t.auth.enteringGuest : t.auth.guestModalBtn}
              </span>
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
                    className="w-full min-h-[44px] md:min-h-[40px] touch:min-h-[44px] pl-9 pr-3 py-2 tf-text-body rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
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
                  className="w-full min-h-[44px] md:min-h-[40px] touch:min-h-[44px] pl-9 pr-3 py-2 tf-text-body rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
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
                  aria-busy={submittingAction === 'forgot'}
                  className="min-h-[44px] md:min-h-0 touch:min-h-[44px] px-1 -mr-1 inline-flex items-center tf-text-sm font-medium text-[var(--tf-accent-text)] hover:underline tf-press disabled:opacity-50"
                >
                  {submittingAction === 'forgot'
                    ? t.auth.loading
                    : t.auth.forgotPasswordBtn}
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
                  className="w-full min-h-[44px] md:min-h-[40px] touch:min-h-[44px] pl-9 pr-3 py-2 tf-text-body rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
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
                    className="w-full min-h-[44px] md:min-h-[40px] touch:min-h-[44px] pl-9 pr-3 py-2 tf-text-body rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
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
                        className="inline-flex items-center gap-1.5 min-h-[44px] md:min-h-[36px] touch:min-h-[44px] px-2.5 rounded-[var(--tf-radius-sm)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] border border-[var(--tf-border-control)] text-[var(--tf-text)] tf-text-sm font-medium shrink-0 transition-colors tf-press"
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
                            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{t.auth.copyDomainBtn}</span>
                          </>
                        )}
                      </button>
                    </div>
                    {copyDomainError && (
                      <p
                        role="alert"
                        className="tf-text-sm text-[var(--tf-danger)] font-medium"
                      >
                        {copyDomainError}
                      </p>
                    )}
                    <a
                      href={FIREBASE_AUTHORIZED_DOMAINS_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full min-h-[44px] md:min-h-[38px] touch:min-h-[44px] px-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-danger)] text-[var(--tf-danger-fg)] hover:opacity-90 tf-text-sm font-semibold flex items-center justify-center gap-1.5 transition-opacity"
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
              aria-busy={submittingAction === 'email'}
              className="w-full min-h-[44px] md:min-h-[40px] touch:min-h-[44px] px-4 rounded-[var(--tf-radius-md)] bg-[var(--tf-text)] hover:opacity-90 text-[var(--tf-canvas)] tf-text-sm font-semibold flex items-center justify-center gap-2 transition-opacity tf-press disabled:opacity-50"
            >
              {submittingAction === 'email' && (
                <Loader2
                  className="w-4 h-4 animate-spin shrink-0"
                  aria-hidden="true"
                />
              )}
              <span>
                {submittingAction === 'email'
                  ? authMode === 'login'
                    ? t.auth.signingIn
                    : t.auth.creatingAccount
                  : authMode === 'login'
                  ? t.auth.submitLogin
                  : t.auth.submitRegister}
              </span>
            </button>
          </form>
        </div>
      </div>
    </div>,
    document.body
  );
}

export interface GuestSignOutConfirmModalProps {
  isSigningOut?: boolean;
  onClose: (restoreFocus?: boolean) => void;
  onConfirmSignOut: () => Promise<void>;
}

export function GuestSignOutConfirmModal({
  isSigningOut = false,
  onClose,
  onConfirmSignOut,
}: GuestSignOutConfirmModalProps) {
  const { t } = useLanguageStore();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('tabflow:external-modal', { detail: { delta: 1 } })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent('tabflow:external-modal', { detail: { delta: -1 } })
      );
    };
  }, []);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      cancelBtnRef.current?.focus();
    });
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose(true);
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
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
  }, [onClose]);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-guest-signout-title"
      data-testid="guest-signout-confirm-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose(true);
        }
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--tf-scrim)] tf-fade-in"
    >
      <div
        ref={dialogRef}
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
            <span className="truncate">{t.auth.confirmGuestSignOutTitle}</span>
          </h2>
          <button
            type="button"
            onClick={() => onClose(true)}
            aria-label={t.auth.closeModalAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-8 md:h-8 touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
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
              ref={cancelBtnRef}
              type="button"
              onClick={() => onClose(true)}
              className="min-h-[44px] md:min-h-[38px] touch:min-h-[44px] px-4 py-2 tf-text-sm font-medium rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press"
            >
              {t.sidebar.cancel}
            </button>
            <button
              type="button"
              disabled={isSigningOut}
              aria-busy={isSigningOut}
              onClick={async () => {
                await onConfirmSignOut();
                if (mountedRef.current) {
                  onClose(false);
                }
              }}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[38px] touch:min-h-[44px] px-4 py-2 tf-text-sm font-semibold rounded-[var(--tf-radius-md)] bg-[var(--tf-danger)] hover:opacity-90 text-[var(--tf-danger-fg)] transition-opacity duration-150 tf-press disabled:opacity-50"
            >
              {isSigningOut ? (
                <Loader2
                  className="w-4 h-4 animate-spin shrink-0"
                  aria-hidden="true"
                />
              ) : (
                <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
              )}
              <span>
                {isSigningOut
                  ? t.auth.signingOut
                  : t.auth.confirmGuestSignOutBtn}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}

export interface AuthAccountMenuProps {
  authUser: AuthUserSummary;
  isSigningOut?: boolean;
  userLabel: string;
  menuRef: React.RefObject<HTMLDivElement | null>;
  ensureAuthSubscribed: () => Promise<FirebaseModule>;
  reconnectCloudSync: () => Promise<void>;
  onCloseMenu: (restoreFocus?: boolean) => void;
  onOpenSwitchAccount: () => void;
  onSignOutClick: () => Promise<void>;
}

export function AuthAccountMenu({
  authUser,
  isSigningOut = false,
  userLabel,
  menuRef,
  ensureAuthSubscribed,
  reconnectCloudSync,
  onCloseMenu,
  onOpenSwitchAccount,
  onSignOutClick,
}: AuthAccountMenuProps) {
  const cloudSyncStatus = useLinkStore((s) => s.cloudSyncStatus);
  const { t } = useLanguageStore();

  const [isRetryingSync, setIsRetryingSync] = useState(false);
  const [isSetPasswordOpen, setIsSetPasswordOpen] = useState(false);
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [menuFeedback, setMenuFeedback] = useState<{
    type: 'error' | 'success';
    text: string;
  } | null>(null);
  const [menuBusyAction, setMenuBusyAction] = useState<
    'save-password' | 'reset-link' | null
  >(null);

  const setPasswordToggleRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);
  const isMenuBusy = menuBusyAction !== null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onCloseMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        onCloseMenu(false);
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
        onCloseMenu(true);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [menuRef, isSetPasswordOpen, onCloseMenu]);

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

  const handleDirectPasswordSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isMenuBusy) return;
    setMenuFeedback(null);

    if (newPasswordInput.length < 6) {
      setMenuFeedback({ type: 'error', text: t.auth.errShortPassword });
      return;
    }

    setMenuBusyAction('save-password');
    try {
      const fb = await ensureAuthSubscribed();
      if (!fb.auth.currentUser) return;
      await fb.updatePassword(fb.auth.currentUser, newPasswordInput);
      if (mountedRef.current) {
        setNewPasswordInput('');
        setMenuFeedback({
          type: 'success',
          text: t.auth.passwordUpdatedSuccess,
        });
      }
    } catch (err: unknown) {
      if (mountedRef.current) {
        setMenuFeedback({
          type: 'error',
          text: mapAuthError(err, t.auth, t.auth.errGenericAuth),
        });
      }
    } finally {
      if (mountedRef.current) {
        setMenuBusyAction(null);
      }
    }
  };

  const handleSendResetLinkForCurrentUser = async () => {
    if (!authUser.email || isMenuBusy) return;
    setMenuFeedback(null);
    setMenuBusyAction('reset-link');
    try {
      const fb = await ensureAuthSubscribed();
      await fb.sendPasswordResetEmail(fb.auth, authUser.email);
      if (mountedRef.current) {
        setMenuFeedback({
          type: 'success',
          text: t.auth.resetEmailSent(authUser.email),
        });
      }
    } catch (err: unknown) {
      if (mountedRef.current) {
        setMenuFeedback({
          type: 'error',
          text: mapAuthError(err, t.auth, t.auth.errGenericAuth),
        });
      }
    } finally {
      if (mountedRef.current) {
        setMenuBusyAction(null);
      }
    }
  };

  return (
    <div
      id="auth-account-menu"
      role="region"
      aria-label={t.auth.accountSyncTitle}
      className="fixed right-2.5 top-[3.75rem] sm:absolute sm:top-auto sm:right-0 sm:mt-1.5 w-72 max-w-[calc(100vw-1.25rem)] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] tf-popover p-3.5 z-50 space-y-3 tf-pop-in origin-top-right"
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
          {cloudSyncStatus === 'synced' ? (
            <p className="pt-1 inline-flex items-center gap-1.5 tf-text-sm text-[var(--tf-success)] font-medium">
              <CheckCircle2
                className="w-3.5 h-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>{t.auth.onlineSyncStatus}</span>
            </p>
          ) : cloudSyncStatus === 'paused' || isRetryingSync ? (
            <div className="pt-1.5 space-y-1.5">
              {isRetryingSync ? (
                <p
                  role="status"
                  aria-live="polite"
                  aria-busy="true"
                  className="inline-flex items-center gap-1.5 tf-text-sm text-[var(--tf-text-secondary)] font-medium"
                >
                  <Loader2
                    className="w-3.5 h-3.5 animate-spin text-[var(--tf-accent)] shrink-0"
                    aria-hidden="true"
                  />
                  <span>{t.auth.syncConnectingStatus}</span>
                </p>
              ) : (
                <p className="inline-flex items-center gap-1.5 tf-text-sm text-[var(--tf-danger)] font-medium">
                  <AlertCircle
                    className="w-3.5 h-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{t.auth.syncPausedStatus}</span>
                </p>
              )}
              <button
                type="button"
                onClick={handleRetrySync}
                disabled={isRetryingSync}
                aria-busy={isRetryingSync}
                data-testid="auth-retry-sync-btn"
                className="w-full min-h-[44px] md:min-h-[30px] touch:min-h-[44px] inline-flex items-center justify-center gap-1.5 px-2.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] tf-text-sm font-medium transition-colors tf-press disabled:opacity-50"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isRetryingSync ? 'animate-spin' : ''
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {isRetryingSync ? t.auth.retryingSyncBtn : t.auth.retrySyncBtn}
                </span>
              </button>
            </div>
          ) : (
            <p
              role="status"
              aria-live="polite"
              aria-busy="true"
              className="pt-1 inline-flex items-center gap-1.5 tf-text-sm text-[var(--tf-text-secondary)] font-medium"
            >
              <Loader2
                className="w-3.5 h-3.5 animate-spin text-[var(--tf-accent)] shrink-0"
                aria-hidden="true"
              />
              <span>{t.auth.syncConnectingStatus}</span>
            </p>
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
            className="w-full min-h-[44px] md:min-h-[36px] touch:min-h-[44px] flex items-center justify-center gap-2 px-3 rounded-[var(--tf-radius-md)] tf-text-sm font-medium text-[var(--tf-text)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] border border-[var(--tf-border-control)] hover:border-[var(--tf-border-strong)] transition-colors tf-press"
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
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
                className="w-full min-h-[44px] md:min-h-[38px] touch:min-h-[44px] px-3 py-1.5 tf-text-sm rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
              />
              <button
                type="submit"
                disabled={isMenuBusy}
                aria-busy={menuBusyAction === 'save-password'}
                className="w-full min-h-[44px] md:min-h-[36px] touch:min-h-[44px] px-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-text)] hover:opacity-90 text-[var(--tf-canvas)] tf-text-sm font-semibold flex items-center justify-center gap-1.5 transition-opacity tf-press disabled:opacity-50"
              >
                {menuBusyAction === 'save-password' && (
                  <Loader2
                    className="w-3.5 h-3.5 animate-spin shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span>
                  {menuBusyAction === 'save-password'
                    ? t.auth.savingPasswordBtn
                    : t.auth.savePasswordBtn}
                </span>
              </button>
              <button
                type="button"
                onClick={handleSendResetLinkForCurrentUser}
                disabled={isMenuBusy}
                aria-busy={menuBusyAction === 'reset-link'}
                className="w-full min-h-[44px] md:min-h-[32px] touch:min-h-[44px] py-1.5 px-2 tf-text-sm font-medium text-[var(--tf-accent-text)] hover:underline text-center tf-press disabled:opacity-50"
              >
                {menuBusyAction === 'reset-link'
                  ? t.auth.loading
                  : t.auth.sendResetLinkInsteadBtn}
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
          onClick={onOpenSwitchAccount}
          className="w-full min-h-[44px] md:min-h-[36px] touch:min-h-[44px] flex items-center justify-center gap-2 px-3 rounded-[var(--tf-radius-md)] tf-text-sm font-medium text-[var(--tf-text)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] border border-[var(--tf-border-control)] hover:border-[var(--tf-border-strong)] transition-colors tf-press"
        >
          <LogIn className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{t.auth.switchAccountBtn}</span>
        </button>
      )}

      <button
        type="button"
        onClick={onSignOutClick}
        disabled={isSigningOut}
        aria-busy={isSigningOut}
        className="w-full min-h-[44px] md:min-h-[36px] touch:min-h-[44px] flex items-center justify-center gap-2 px-3 rounded-[var(--tf-radius-md)] tf-text-sm font-medium text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] border border-transparent hover:border-[var(--tf-danger-border)] transition-colors tf-press disabled:opacity-50"
      >
        {isSigningOut ? (
          <Loader2
            className="w-3.5 h-3.5 animate-spin shrink-0"
            aria-hidden="true"
          />
        ) : (
          <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        )}
        <span>{isSigningOut ? t.auth.signingOut : t.auth.signOut}</span>
      </button>
    </div>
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
