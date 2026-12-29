'use client';

import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  Mail,
  RefreshCw,
  Trash2,
  User as UserIcon,
  UserPlus,
  X,
} from 'lucide-react';
import { MAX_DISPLAY_NAME_LENGTH } from '@/lib/types';
import { truncateUtf8 } from '@/lib/kanban-rules';
import {
  clearStaleSignedInSnapshotCaches,
  setAuthSessionHint,
} from '@/lib/auth-session';
import {
  SEEDED_GUEST_IDS_KEY_PREFIX,
  WORKSPACE_CACHE_KEY_PREFIX,
  clearWorkspaceFromIndexedDB,
} from '@/lib/workspace-storage';
import {
  type AuthMode,
  MIN_PASSWORD_LENGTH,
  authErrorCode,
  getSizedAvatarUrl,
  mapAuthError,
  toAuthUserSummary,
} from '@/lib/auth-helpers';
import {
  type FirebaseAuthModule,
  getLoadedFirebaseAuth,
  loadFirebase,
} from '@/lib/firebase-loader';
import { IconSwap } from '@/components/IconSwap';
import { TabFlowLogo } from '@/components/TabFlowLogo';
import { useAnimatedPresence } from '@/lib/usePresence';
import { useModalFocusTrap } from '@/lib/useModalFocusTrap';
import {
  type AuthUserSummary,
  useLinkStore,
} from '@/store/useLinkStore';
import { useLanguageStore } from '@/store/useLanguageStore';

export interface AuthDialogModalProps {
  isOpen: boolean;
  initialMode: AuthMode;
  initialError: string | null;
  isGuestSubmitting: boolean;
  isAuthSubscribed: () => boolean;
  ensureAuthSubscribed: () => Promise<FirebaseAuthModule>;
  syncAuthUser: (user: AuthUserSummary | null) => Promise<void>;
  onGuestSignIn: () => Promise<void>;
  onPendingRegistrationNameChange: (
    pending: { email: string; displayName: string } | null
  ) => void;
  onClose: (restoreFocus?: boolean) => void;
}

export function AuthDialogModal({
  isOpen,
  initialMode,
  initialError,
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
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [submittingAction, setSubmittingAction] = useState<
    'google' | 'email' | 'forgot' | null
  >(null);
  const [authError, setAuthError] = useState<string | null>(initialError);
  const [authSuccess, setAuthSuccess] = useState<string | null>(null);

  const modalDialogRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef(true);
  const closedRef = useRef(false);
  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen, 140);

  const isLocalSubmitting = submittingAction !== null;
  const isSubmitting = isLocalSubmitting || isGuestSubmitting;

  const canUpdateModal = () => mountedRef.current && !closedRef.current;

  const requestClose = (restoreFocus = true) => {
    closedRef.current = true;
    onClose(restoreFocus);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    closedRef.current = false;
    setAuthMode(initialMode);
    setAuthSuccess(null);
    setPassword('');
    setConfirmPassword('');
    setAcceptedTerms(false);
    const frame = requestAnimationFrame(() => {
      const targetId =
        initialMode === 'register' ? 'auth-display-name' : 'auth-email';
      document.getElementById(targetId)?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen, initialMode]);

  useEffect(() => {
    if (!isOpen) return;
    setAuthError(initialError);
  }, [isOpen, initialError]);

  useModalFocusTrap({
    isOpen,
    dialogRef: modalDialogRef,
    onClose: () => requestClose(true),
    emitExternalModal: true,
  });

  const resetForm = (nextMode: AuthMode = 'login') => {
    setAuthMode(nextMode);
    setAuthError(null);
    setAuthSuccess(null);
    setPassword('');
    setConfirmPassword('');
    setAcceptedTerms(false);
  };

  const handleGoogleSignIn = async () => {
    if (isSubmitting) return;
    if (authMode === 'register' && !acceptedTerms) {
      setAuthError(t.auth.errMustAcceptTerms);
      document.getElementById('auth-terms-consent')?.focus();
      return;
    }
    setSubmittingAction('google');
    setAuthError(null);
    setAuthSuccess(null);
    try {
      // Invoke popup synchronously when Firebase is already ready so popup blockers never trigger.
      const cachedFb = isAuthSubscribed() ? getLoadedFirebaseAuth() : null;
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
        await fb.signInWithPopup(
          fb.auth,
          fb.googleProvider,
          fb.browserPopupRedirectResolver
        );
      }
      if (canUpdateModal()) {
        requestClose(false);
      }
    } catch (err: unknown) {
      if (!canUpdateModal()) return;
      setAuthError(mapAuthError(err, t.auth, t.auth.errGoogleFailed));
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

    const trimmedEmail = email.trim();
    const trimmedName = truncateUtf8(
      displayName.trim(),
      MAX_DISPLAY_NAME_LENGTH
    ).trim();

    if (!trimmedEmail || !password) {
      setAuthError(t.auth.errMissingEmailPass);
      return;
    }

    if (authMode === 'register') {
      if (!trimmedName) {
        setAuthError(t.auth.errMissingName);
        return;
      }
      if (password.length < MIN_PASSWORD_LENGTH) {
        setAuthError(t.auth.errShortPassword);
        return;
      }
      if (password !== confirmPassword) {
        setAuthError(t.auth.errPasswordMismatch);
        return;
      }
      if (!acceptedTerms) {
        setAuthError(t.auth.errMustAcceptTerms);
        document.getElementById('auth-terms-consent')?.focus();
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
        const currentUser = fb.auth.currentUser;
        let cred;
        let linkedInPlace = false;
        if (currentUser?.isAnonymous) {
          const emailCred = fb.EmailAuthProvider.credential(trimmedEmail, password);
          cred = await fb.linkWithCredential(currentUser, emailCred);
          linkedInPlace = true;
        } else {
          cred = await fb.createUserWithEmailAndPassword(
            fb.auth,
            trimmedEmail,
            password
          );
        }
        if (trimmedName) {
          await fb.updateProfile(cred.user, { displayName: trimmedName });
        }
        // When linking in-place the UID stays unchanged so onAuthStateChanged does not fire;
        // refresh the store directly (syncAuthUser handles the profile upsert).
        if (linkedInPlace) {
          const registeredSummary: AuthUserSummary = {
            ...toAuthUserSummary(cred.user),
            displayName: trimmedName || cred.user.displayName,
          };
          await syncAuthUser(registeredSummary);
        }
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

  if (!shouldRender || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center bg-[var(--tf-scrim)] p-4 ${
        isClosing ? 'tf-fade-out pointer-events-none' : 'tf-fade-in'
      }`}
      role={isClosing ? undefined : 'dialog'}
      aria-modal={isClosing ? undefined : true}
      aria-labelledby="auth-modal-title"
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      data-state={dataState}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          requestClose(true);
        }
      }}
    >
      <div
        ref={modalDialogRef}
        onAnimationEnd={handleAnimationEnd}
        className={`w-full max-w-md rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
          isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)]">
          <div className="flex items-center gap-2.5 min-w-0">
            <TabFlowLogo className="w-[22px] h-[22px] shrink-0" />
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
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 rounded-[var(--tf-radius-sm)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors tf-press shrink-0 disabled:opacity-50"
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
              className={`tf-segmented-item min-h-[44px] md:min-h-0 md:h-[var(--tf-ctl-lg)] touch:min-h-[44px] touch:h-11 gap-1.5 tf-press ${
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
              className={`tf-segmented-item min-h-[44px] md:min-h-0 md:h-[var(--tf-ctl-lg)] touch:min-h-[44px] touch:h-11 gap-1.5 tf-press ${
                authMode === 'register'
                  ? 'font-semibold text-[var(--tf-text)]'
                  : 'font-medium text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)]'
              }`}
            >
              <UserPlus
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
              className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-strong)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] text-[var(--tf-text)] tf-text-sm font-semibold flex items-center justify-center gap-2 transition-colors tf-press disabled:opacity-50"
            >
              <IconSwap
                active={submittingAction === 'google'}
                idle={<GoogleMark />}
                busy={
                  <Loader2
                    className={`w-4 h-4 ${
                      submittingAction === 'google' ? 'animate-spin' : ''
                    }`}
                    aria-hidden="true"
                  />
                }
              />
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
              className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-transparent hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] tf-text-sm font-medium flex items-center justify-center gap-2 transition-colors tf-press disabled:opacity-50"
            >
              <IconSwap
                active={isGuestSubmitting}
                idle={
                  <UserIcon
                    className="w-4 h-4 text-[var(--tf-text-secondary)]"
                    aria-hidden="true"
                  />
                }
                busy={
                  <Loader2
                    className={`w-4 h-4 ${
                      isGuestSubmitting ? 'animate-spin' : ''
                    }`}
                    aria-hidden="true"
                  />
                }
              />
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
                    className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] pl-9 pr-3 py-2 md:py-1.5 touch:py-2 tf-text-body rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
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
                  maxLength={254}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder={t.auth.emailPlaceholder}
                  className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] pl-9 pr-3 py-2 md:py-1.5 touch:py-2 tf-text-body rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
                />
              </div>
            </div>

            <div>
              <div
                className={`flex items-center justify-between gap-2 ${
                  authMode === 'login' ? 'mb-1' : 'mb-1.5'
                }`}
              >
                <label
                  htmlFor="auth-password"
                  className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
                >
                  {t.auth.passwordLabel}
                </label>
                {authMode === 'login' && (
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
                )}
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
                  minLength={
                    authMode === 'register' ? MIN_PASSWORD_LENGTH : undefined
                  }
                  maxLength={256}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] pl-9 pr-3 py-2 md:py-1.5 touch:py-2 tf-text-body rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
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
                    maxLength={256}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] pl-9 pr-3 py-2 md:py-1.5 touch:py-2 tf-text-body rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
                  />
                </div>
              </div>
            )}

            {authMode === 'register' && (
              <label
                htmlFor="auth-terms-consent"
                className="flex items-start gap-2.5 min-h-[44px] py-1 cursor-pointer select-none"
              >
                <input
                  id="auth-terms-consent"
                  data-testid="auth-terms-consent-checkbox"
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => {
                    setAcceptedTerms(e.target.checked);
                    if (e.target.checked && authError === t.auth.errMustAcceptTerms) {
                      setAuthError(null);
                    }
                  }}
                  className="mt-0.5 w-4 h-4 rounded-[var(--tf-radius-xs)] border border-[var(--tf-border-strong)] accent-[var(--tf-accent)] shrink-0"
                />
                <span className="tf-text-sm text-[var(--tf-text-secondary)] leading-snug">
                  {renderLegalTemplate(
                    t.auth.consentAgeAndTermsTemplate,
                    <Link
                      href="/terms"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--tf-accent-text)] hover:underline font-medium"
                    >
                      {t.header.termsOfService}
                    </Link>,
                    <Link
                      href="/privacy"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--tf-accent-text)] hover:underline font-medium"
                    >
                      {t.header.privacyPolicy}
                    </Link>
                  )}
                </span>
              </label>
            )}

            {authError && (
              <div
                key={authError}
                role="alert"
                className="p-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-danger-soft)] border border-[var(--tf-danger-border)] text-[var(--tf-danger)] tf-text-sm flex items-start gap-2 tf-shake"
              >
                <AlertCircle
                  className="w-4 h-4 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>{authError}</span>
              </div>
            )}

            {authSuccess && (
              <div
                key={authSuccess}
                role="status"
                aria-live="polite"
                className="p-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-success-soft)] border border-[var(--tf-success-border)] text-[var(--tf-success)] tf-text-sm flex items-start gap-2 tf-pulse"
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
              className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 rounded-[var(--tf-radius-md)] bg-[var(--tf-text)] hover:opacity-90 text-[var(--tf-canvas)] tf-text-sm font-semibold flex items-center justify-center gap-2 transition-opacity tf-press disabled:opacity-50"
            >
              <IconSwap
                active={submittingAction === 'email'}
                idle={
                  authMode === 'login' ? (
                    <LogIn className="w-4 h-4" aria-hidden="true" />
                  ) : (
                    <UserPlus className="w-4 h-4" aria-hidden="true" />
                  )
                }
                busy={
                  <Loader2
                    className={`w-4 h-4 ${
                      submittingAction === 'email' ? 'animate-spin' : ''
                    }`}
                    aria-hidden="true"
                  />
                }
              />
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

            {authMode === 'login' && (
              <p className="tf-text-sm text-[var(--tf-text-muted)] text-center leading-snug pt-0.5">
                {renderLegalTemplate(
                  t.auth.signInLegalNoticeTemplate,
                  <Link
                    href="/terms"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[var(--tf-accent-text)] hover:underline"
                  >
                    {t.header.termsOfService}
                  </Link>,
                  <Link
                    href="/privacy"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[var(--tf-accent-text)] hover:underline"
                  >
                    {t.header.privacyPolicy}
                  </Link>
                )}
              </p>
            )}
          </form>
        </div>
      </div>
    </div>,
    document.body
  );
}

export interface GuestSignOutConfirmModalProps {
  isOpen: boolean;
  isSigningOut?: boolean;
  onClose: (restoreFocus?: boolean) => void;
  onConfirmSignOut: () => Promise<void>;
}

export function GuestSignOutConfirmModal({
  isOpen,
  isSigningOut = false,
  onClose,
  onConfirmSignOut,
}: GuestSignOutConfirmModalProps) {
  const { t } = useLanguageStore();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);
  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen, 140);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const frame = requestAnimationFrame(() => {
      cancelBtnRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  useModalFocusTrap({
    isOpen,
    dialogRef,
    onClose: () => onClose(true),
    emitExternalModal: true,
  });

  if (!shouldRender || typeof document === 'undefined') return null;

  return createPortal(
    <div
      role={isClosing ? undefined : 'dialog'}
      aria-modal={isClosing ? undefined : true}
      aria-labelledby="auth-guest-signout-title"
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      data-testid="guest-signout-confirm-modal"
      data-state={dataState}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose(true);
        }
      }}
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--tf-scrim)] ${
        isClosing ? 'tf-fade-out pointer-events-none' : 'tf-fade-in'
      }`}
    >
      <div
        ref={dialogRef}
        onAnimationEnd={handleAnimationEnd}
        className={`w-full max-w-sm rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
          isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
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
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors tf-press shrink-0"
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
              className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 md:py-1.5 touch:py-2 tf-text-sm font-medium rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors tf-press"
            >
              {t.auth.keepSessionBtn}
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
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 md:py-1.5 touch:py-2 tf-text-sm font-semibold rounded-[var(--tf-radius-md)] bg-[var(--tf-danger)] hover:opacity-90 text-[var(--tf-danger-fg)] transition-opacity tf-press disabled:opacity-50"
            >
              <IconSwap
                active={isSigningOut}
                idle={<LogOut className="w-4 h-4" aria-hidden="true" />}
                busy={
                  <Loader2
                    className={`w-4 h-4 ${isSigningOut ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                }
              />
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
  isOpen: boolean;
  authUser: AuthUserSummary;
  isSigningOut?: boolean;
  userLabel: string;
  menuRef: React.RefObject<HTMLDivElement | null>;
  ensureAuthSubscribed: () => Promise<FirebaseAuthModule>;
  reconnectCloudSync: () => Promise<void>;
  onCloseMenu: (restoreFocus?: boolean) => void;
  onOpenSwitchAccount: () => void;
  onSignOutClick: () => Promise<void>;
  onDeleteAccountClick: () => void;
}

export function AuthAccountMenu({
  isOpen,
  authUser,
  isSigningOut = false,
  userLabel,
  menuRef,
  ensureAuthSubscribed,
  reconnectCloudSync,
  onCloseMenu,
  onOpenSwitchAccount,
  onSignOutClick,
  onDeleteAccountClick,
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
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);

  const setPasswordToggleRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);
  const isMenuBusy = menuBusyAction !== null;
  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen, 140);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!shouldRender) {
      setIsSetPasswordOpen(false);
      setNewPasswordInput('');
      setMenuFeedback(null);
    }
  }, [shouldRender]);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && menuRef.current?.contains(target)) {
        return;
      }
      onCloseMenu(false);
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
    const handleExternalModal = (e: Event) => {
      const delta = (e as CustomEvent<{ delta?: number }>).detail?.delta;
      if (typeof delta === 'number' && delta > 0) {
        onCloseMenu(false);
      }
    };
    const handleClosePopovers = () => {
      onCloseMenu(false);
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('tabflow:external-modal', handleExternalModal);
    window.addEventListener('tabflow:close-popovers', handleClosePopovers);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('tabflow:external-modal', handleExternalModal);
      window.removeEventListener('tabflow:close-popovers', handleClosePopovers);
    };
  }, [isOpen, menuRef, isSetPasswordOpen, onCloseMenu]);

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

    if (newPasswordInput.length < MIN_PASSWORD_LENGTH) {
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

  if (!shouldRender) return null;

  return (
    <div
      id="auth-account-menu"
      role={isClosing ? undefined : 'region'}
      aria-label={t.auth.accountSyncTitle}
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      data-state={dataState}
      onAnimationEnd={handleAnimationEnd}
      className={`fixed right-2.5 top-[3.75rem] sm:absolute sm:top-auto sm:right-0 sm:mt-1.5 w-72 max-w-[calc(100vw-1.25rem)] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] tf-popover tf-popover-pop p-3.5 z-50 space-y-3 origin-top-right ${
        isClosing ? 'tf-pop-out' : 'tf-pop-in'
      }`}
    >
      <div className="flex items-start gap-3 pb-3 border-b border-[var(--tf-border)]">
        {authUser.photoURL && failedAvatarUrl !== authUser.photoURL ? (
          <img
            src={getSizedAvatarUrl(authUser.photoURL, 34)}
            alt=""
            width={34}
            height={34}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setFailedAvatarUrl(authUser.photoURL)}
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
                className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] inline-flex items-center justify-center gap-1.5 px-2.5 rounded-[var(--tf-radius-sm)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] tf-text-sm font-medium transition-colors tf-press disabled:opacity-50"
              >
                <IconSwap
                  active={isRetryingSync}
                  className="w-3.5 h-3.5"
                  idle={<RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
                  busy={
                    <Loader2
                      className={`w-3.5 h-3.5 ${
                        isRetryingSync ? 'animate-spin' : ''
                      }`}
                      aria-hidden="true"
                    />
                  }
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
            className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center justify-center gap-2 px-3 rounded-[var(--tf-radius-md)] tf-text-sm font-medium text-[var(--tf-text)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] border border-[var(--tf-border-control)] hover:border-[var(--tf-border-strong)] transition-colors tf-press"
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
                minLength={MIN_PASSWORD_LENGTH}
                maxLength={256}
                value={newPasswordInput}
                onChange={(e) => setNewPasswordInput(e.target.value)}
                placeholder={t.auth.newPasswordPlaceholder}
                className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3 py-2 md:py-1.5 touch:py-2 tf-text-body rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors"
              />
              <button
                type="submit"
                disabled={isMenuBusy}
                aria-busy={menuBusyAction === 'save-password'}
                className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-text)] hover:opacity-90 text-[var(--tf-canvas)] tf-text-sm font-semibold flex items-center justify-center gap-1.5 transition-opacity tf-press disabled:opacity-50"
              >
                <IconSwap
                  active={menuBusyAction === 'save-password'}
                  className="w-3.5 h-3.5"
                  idle={<Lock className="w-3.5 h-3.5" aria-hidden="true" />}
                  busy={
                    <Loader2
                      className={`w-3.5 h-3.5 ${
                        menuBusyAction === 'save-password' ? 'animate-spin' : ''
                      }`}
                      aria-hidden="true"
                    />
                  }
                />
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
                className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] py-1.5 px-2 tf-text-sm font-medium text-[var(--tf-accent-text)] hover:underline text-center tf-press disabled:opacity-50"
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
                  ? 'bg-[var(--tf-success-soft)] border-[var(--tf-success-border)] text-[var(--tf-success)] tf-pulse'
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
          className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center justify-center gap-2 px-3 rounded-[var(--tf-radius-md)] tf-text-sm font-medium text-[var(--tf-text)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] border border-[var(--tf-border-control)] hover:border-[var(--tf-border-strong)] transition-colors tf-press"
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
        className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center justify-center gap-2 px-3 rounded-[var(--tf-radius-md)] tf-text-sm font-medium text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] border border-transparent hover:border-[var(--tf-danger-border)] transition-colors tf-press disabled:opacity-50"
      >
        <IconSwap
          active={isSigningOut}
          className="w-3.5 h-3.5"
          idle={<LogOut className="w-3.5 h-3.5" aria-hidden="true" />}
          busy={
            <Loader2
              className={`w-3.5 h-3.5 ${isSigningOut ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
          }
        />
        <span>{isSigningOut ? t.auth.signingOut : t.auth.signOut}</span>
      </button>

      <div className="pt-2 border-t border-[var(--tf-border)]">
        <button
          type="button"
          data-testid="auth-delete-account-btn"
          onClick={onDeleteAccountClick}
          disabled={isSigningOut}
          className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] flex items-center justify-center gap-2 px-3 rounded-[var(--tf-radius-md)] tf-text-sm font-medium text-[var(--tf-danger)] hover:bg-[var(--tf-danger-soft)] border border-transparent hover:border-[var(--tf-danger-border)] transition-colors tf-press disabled:opacity-50"
        >
          <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span>{t.auth.deleteAccountBtn}</span>
        </button>
      </div>
    </div>
  );
}

export interface DeleteAccountConfirmModalProps {
  isOpen: boolean;
  authUser: AuthUserSummary;
  ensureAuthSubscribed: () => Promise<FirebaseAuthModule>;
  prepareForAccountDeletion: () => void;
  reconnectCloudSync: () => Promise<void>;
  syncAuthUser: (user: AuthUserSummary | null) => Promise<void>;
  onClose: (restoreFocus?: boolean) => void;
}

function readProviderFlagsForUid(
  fb: FirebaseAuthModule | null,
  uid: string
): { hasPassword: boolean; hasGoogle: boolean; loaded: boolean } {
  const currentUser = fb?.auth.currentUser;
  if (!currentUser || currentUser.uid !== uid) {
    return { hasPassword: false, hasGoogle: false, loaded: false };
  }
  const providers = currentUser.providerData ?? [];
  return {
    hasPassword: providers.some((p) => p.providerId === 'password'),
    hasGoogle: providers.some((p) => p.providerId === 'google.com'),
    loaded: true,
  };
}

export function DeleteAccountConfirmModal({
  isOpen,
  authUser,
  ensureAuthSubscribed,
  prepareForAccountDeletion,
  reconnectCloudSync,
  syncAuthUser,
  onClose,
}: DeleteAccountConfirmModalProps) {
  const { t } = useLanguageStore();
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelBtnRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(true);
  const { shouldRender, isClosing, dataState, handleAnimationEnd } =
    useAnimatedPresence(isOpen, 140);

  const isAnonymous = Boolean(authUser.isAnonymous);
  const [password, setPassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deletingMethod, setDeletingMethod] = useState<
    'password' | 'google' | 'direct' | null
  >(null);
  const [providerFlags, setProviderFlags] = useState<{
    hasPassword: boolean;
    hasGoogle: boolean;
  }>(() => {
    const initial = readProviderFlagsForUid(
      getLoadedFirebaseAuth(),
      authUser.uid
    );
    return {
      hasPassword: initial.hasPassword,
      hasGoogle: initial.hasGoogle,
    };
  });
  const [providersLoaded, setProvidersLoaded] = useState<boolean>(
    () =>
      isAnonymous ||
      readProviderFlagsForUid(getLoadedFirebaseAuth(), authUser.uid).loaded
  );

  const isDeleting = deletingMethod !== null;
  const isWaitingForProviders = !isAnonymous && !providersLoaded;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setPassword('');
    setDeleteError(null);
    setDeletingMethod(null);

    let cancelled = false;
    const cached = getLoadedFirebaseAuth();
    const cachedFlags = readProviderFlagsForUid(cached, authUser.uid);
    if (isAnonymous || cachedFlags.loaded) {
      setProviderFlags({
        hasPassword: cachedFlags.hasPassword,
        hasGoogle: cachedFlags.hasGoogle,
      });
      setProvidersLoaded(true);
    } else {
      setProviderFlags({ hasPassword: false, hasGoogle: false });
      setProvidersLoaded(false);
      void ensureAuthSubscribed()
        .then((fb) => {
          if (!cancelled && mountedRef.current) {
            const next = readProviderFlagsForUid(fb, authUser.uid);
            setProviderFlags({
              hasPassword: next.hasPassword,
              hasGoogle: next.hasGoogle,
            });
            setProvidersLoaded(next.loaded);
          }
        })
        .catch(() => {
          if (!cancelled && mountedRef.current) {
            setProvidersLoaded(false);
          }
        });
    }

    const frame = requestAnimationFrame(() => {
      cancelBtnRef.current?.focus();
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [isOpen, authUser.uid, isAnonymous, ensureAuthSubscribed]);

  useModalFocusTrap({
    isOpen,
    dialogRef,
    onClose: () => {
      if (!isDeleting) {
        onClose(true);
      }
    },
    emitExternalModal: true,
  });

  const runAccountDeletion = async (
    method: 'password' | 'google' | 'direct'
  ) => {
    if (isDeleting || isWaitingForProviders) return;
    setDeleteError(null);

    if (method === 'password' && !password) {
      setDeleteError(t.auth.errDeleteMissingPassword);
      document.getElementById('delete-account-password')?.focus();
      return;
    }

    setDeletingMethod(method);
    let didPrepareDeletion = false;
    let deletedAuthUser = false;

    try {
      const fb = await ensureAuthSubscribed();
      const currentUser = fb.auth.currentUser;
      if (!currentUser || currentUser.uid !== authUser.uid) {
        throw new Error('auth/no-current-user');
      }

      // Re-authenticate before deleting any Firestore data so wrong password / closed popup never wipes data.
      if (!currentUser.isAnonymous) {
        if (method === 'password') {
          if (!currentUser.email) {
            throw new Error('auth/missing-email');
          }
          const credential = fb.EmailAuthProvider.credential(
            currentUser.email,
            password
          );
          await fb.reauthenticateWithCredential(currentUser, credential);
        } else if (method === 'google') {
          await fb.reauthenticateWithPopup(
            currentUser,
            fb.googleProvider,
            fb.browserPopupRedirectResolver
          );
        } else {
          const freshFlags = readProviderFlagsForUid(fb, authUser.uid);
          if (mountedRef.current) {
            setProviderFlags({
              hasPassword: freshFlags.hasPassword,
              hasGoogle: freshFlags.hasGoogle,
            });
            setProvidersLoaded(freshFlags.loaded);
          }
          throw Object.assign(new Error('auth/requires-recent-login'), {
            code: 'auth/requires-recent-login',
          });
        }
      }

      didPrepareDeletion = true;
      prepareForAccountDeletion();

      const cloudFb = await loadFirebase();
      await cloudFb.deleteAllUserDataFromFirestore(currentUser.uid);

      try {
        await fb.deleteUser(currentUser);
      } catch (deleteUserErr) {
        if (
          currentUser.isAnonymous &&
          authErrorCode(deleteUserErr) === 'auth/requires-recent-login'
        ) {
          await fb.signOut(fb.auth);
        } else {
          throw deleteUserErr;
        }
      }
      deletedAuthUser = true;

      if (typeof window !== 'undefined') {
        try {
          setAuthSessionHint(window.localStorage, false);
          clearStaleSignedInSnapshotCaches(window.localStorage);
          window.localStorage.removeItem(
            `${SEEDED_GUEST_IDS_KEY_PREFIX}${currentUser.uid}`
          );
        } catch {
          // Ignore storage access errors
        }
        await Promise.allSettled([
          clearWorkspaceFromIndexedDB(
            `${WORKSPACE_CACHE_KEY_PREFIX}${currentUser.uid}`
          ),
          clearWorkspaceFromIndexedDB(
            `${SEEDED_GUEST_IDS_KEY_PREFIX}${currentUser.uid}`
          ),
        ]);
      }

      await syncAuthUser(null);
      if (mountedRef.current) {
        onClose(false);
      }
    } catch (err: unknown) {
      if (didPrepareDeletion && !deletedAuthUser) {
        void reconnectCloudSync();
      }
      if (mountedRef.current) {
        setDeleteError(
          mapAuthError(err, t.auth, t.auth.errDeleteAccountFailed)
        );
      }
    } finally {
      if (mountedRef.current) {
        setDeletingMethod(null);
      }
    }
  };

  if (!shouldRender || typeof document === 'undefined') return null;

  const showPasswordInput = !isAnonymous && providerFlags.hasPassword;
  const showGoogleOnly =
    !isAnonymous && !providerFlags.hasPassword && providerFlags.hasGoogle;
  const primaryMethod: 'password' | 'google' | 'direct' = showPasswordInput
    ? 'password'
    : showGoogleOnly
    ? 'google'
    : 'direct';

  return createPortal(
    <div
      role={isClosing ? undefined : 'dialog'}
      aria-modal={isClosing ? undefined : true}
      aria-labelledby="auth-delete-account-title"
      aria-hidden={isClosing || undefined}
      inert={isClosing}
      data-testid="delete-account-confirm-modal"
      data-state={dataState}
      onClick={(e) => {
        if (e.target === e.currentTarget && !isDeleting) {
          onClose(true);
        }
      }}
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 bg-[var(--tf-scrim)] ${
        isClosing ? 'tf-fade-out pointer-events-none' : 'tf-fade-in'
      }`}
    >
      <div
        ref={dialogRef}
        onAnimationEnd={handleAnimationEnd}
        className={`w-full max-w-md rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden ${
          isClosing ? 'tf-pop-out' : 'tf-pop-in'
        }`}
      >
        <div className="px-5 py-3.5 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
          <h2
            id="auth-delete-account-title"
            className="tf-heading text-[var(--tf-text)] flex items-center gap-2 min-w-0"
          >
            <AlertTriangle
              className="w-4 h-4 text-[var(--tf-danger)] shrink-0"
              aria-hidden="true"
            />
            <span className="truncate">{t.auth.deleteAccountTitle}</span>
          </h2>
          <button
            type="button"
            disabled={isDeleting}
            onClick={() => onClose(true)}
            aria-label={t.auth.closeModalAria}
            className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] md:min-w-0 md:min-h-0 md:w-[var(--tf-ctl-md)] md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:w-11 touch:h-11 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors tf-press shrink-0 disabled:opacity-50"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runAccountDeletion(primaryMethod);
          }}
          className="p-5 space-y-4"
        >
          <p className="tf-text-body text-[var(--tf-text-secondary)]">
            {isAnonymous
              ? t.auth.deleteAccountGuestWarning
              : t.auth.deleteAccountWarning}
          </p>

          {showPasswordInput && (
            <div className="space-y-1.5">
              <label
                htmlFor="delete-account-password"
                className="block tf-text-sm font-medium text-[var(--tf-text-secondary)]"
              >
                {t.auth.deleteAccountPasswordLabel}
              </label>
              <div className="relative">
                <Lock
                  className="w-4 h-4 text-[var(--tf-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id="delete-account-password"
                  type="password"
                  autoComplete="current-password"
                  maxLength={256}
                  disabled={isDeleting}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t.auth.deleteAccountPasswordPlaceholder}
                  className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] pl-9 pr-3 py-2 md:py-1.5 touch:py-2 tf-text-body rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] placeholder:text-[var(--tf-text-muted)] focus:border-[var(--tf-accent)] transition-colors disabled:opacity-50"
                />
              </div>
            </div>
          )}

          {showGoogleOnly && (
            <p className="tf-text-sm text-[var(--tf-text-muted)]">
              {t.auth.deleteAccountGoogleHint}
            </p>
          )}

          {deleteError && (
            <div
              key={deleteError}
              role="alert"
              className="p-3 rounded-[var(--tf-radius-md)] bg-[var(--tf-danger-soft)] border border-[var(--tf-danger-border)] text-[var(--tf-danger)] tf-text-sm flex items-start gap-2 tf-shake"
            >
              <AlertCircle
                className="w-4 h-4 shrink-0 mt-0.5"
                aria-hidden="true"
              />
              <span>{deleteError}</span>
            </div>
          )}

          {showPasswordInput && providerFlags.hasGoogle && (
            <button
              type="button"
              disabled={isDeleting}
              aria-busy={deletingMethod === 'google'}
              onClick={() => void runAccountDeletion('google')}
              className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-md)] touch:min-h-[44px] px-3 rounded-[var(--tf-radius-md)] border border-[var(--tf-danger-border)] bg-[var(--tf-danger-soft)] text-[var(--tf-danger)] hover:opacity-90 tf-text-sm font-medium flex items-center justify-center gap-2 transition-opacity tf-press disabled:opacity-50"
            >
              <IconSwap
                active={deletingMethod === 'google'}
                idle={<GoogleMark />}
                busy={
                  <Loader2
                    className={`w-4 h-4 ${
                      deletingMethod === 'google' ? 'animate-spin' : ''
                    }`}
                    aria-hidden="true"
                  />
                }
              />
              <span>
                {deletingMethod === 'google'
                  ? t.auth.deletingAccount
                  : t.auth.deleteAccountWithGoogleBtn}
              </span>
            </button>
          )}

          <div className="pt-1 flex items-center justify-end gap-2">
            <button
              ref={cancelBtnRef}
              type="button"
              disabled={isDeleting}
              onClick={() => onClose(true)}
              className="min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 md:py-1.5 touch:py-2 tf-text-sm font-medium rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors tf-press disabled:opacity-50"
            >
              {t.auth.keepAccountBtn}
            </button>
            <button
              type="submit"
              data-testid="confirm-delete-account-btn"
              disabled={isDeleting || isWaitingForProviders}
              aria-busy={isDeleting || isWaitingForProviders}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] md:min-h-[var(--tf-ctl-lg)] touch:min-h-[44px] px-4 py-2 md:py-1.5 touch:py-2 tf-text-sm font-semibold rounded-[var(--tf-radius-md)] bg-[var(--tf-danger)] hover:opacity-90 text-[var(--tf-danger-fg)] transition-opacity tf-press disabled:opacity-50"
            >
              <IconSwap
                active={isDeleting}
                idle={<Trash2 className="w-4 h-4" aria-hidden="true" />}
                busy={
                  <Loader2
                    className={`w-4 h-4 ${isDeleting ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                }
              />
              <span>
                {isDeleting
                  ? t.auth.deletingAccount
                  : showGoogleOnly
                  ? t.auth.deleteAccountWithGoogleBtn
                  : t.auth.deleteAccountConfirmBtn}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}

function renderLegalTemplate(
  template: string,
  termsNode: React.ReactNode,
  privacyNode: React.ReactNode
): React.ReactNode[] {
  return template.split(/(\{terms\}|\{privacy\})/g).map((part, idx) => {
    if (part === '{terms}') {
      return <React.Fragment key={`terms-${idx}`}>{termsNode}</React.Fragment>;
    }
    if (part === '{privacy}') {
      return (
        <React.Fragment key={`privacy-${idx}`}>{privacyNode}</React.Fragment>
      );
    }
    return <React.Fragment key={`text-${idx}`}>{part}</React.Fragment>;
  });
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
