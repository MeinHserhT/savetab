'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  CloudOff,
  Loader2,
  LogIn,
  RefreshCw,
  User as UserIcon,
  WifiOff,
} from 'lucide-react';
import {
  AUTH_SESSION_HINT_KEY,
  clearStaleSignedInSnapshotCaches,
  detectSavedAuthSession,
  hasSyncAuthSessionHint,
  setAuthSessionHint,
} from '@/lib/auth-session';
import {
  type AuthMode,
  getSizedAvatarUrl,
  isChunkLoadError,
  mapAuthError,
  toAuthUserSummary,
} from '@/lib/auth-helpers';
import {
  type FirebaseAuthModule,
  getLoadedFirebaseAuth,
  loadFirebaseAuth,
} from '@/lib/firebase-loader';
import {
  createRetryableModal,
  ModalErrorBoundary,
} from '@/components/ModalErrorBoundary';
import { IconSwap } from '@/components/IconSwap';
import { useLinkStore } from '@/store/useLinkStore';
import { useLanguageStore } from '@/store/useLanguageStore';

const AuthDialogModal = createRetryableModal(
  async () => ({
    default: (await import('@/components/AuthModals')).AuthDialogModal,
  }),
  { variant: 'modal' }
);
const GuestSignOutConfirmModal = createRetryableModal(
  async () => ({
    default: (await import('@/components/AuthModals'))
      .GuestSignOutConfirmModal,
  }),
  { variant: 'modal' }
);
const AuthAccountMenu = createRetryableModal(
  async () => ({
    default: (await import('@/components/AuthModals')).AuthAccountMenu,
  }),
  { variant: 'popover' }
);
const DeleteAccountConfirmModal = createRetryableModal(
  async () => ({
    default: (await import('@/components/AuthModals'))
      .DeleteAccountConfirmModal,
  }),
  { variant: 'modal' }
);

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
  const isOnline = useLinkStore((s) => s.isOnline);
  const cloudSyncStatus = useLinkStore((s) => s.cloudSyncStatus);
  const hasPendingCloudWrites = useLinkStore((s) => s.hasPendingCloudWrites);
  const syncAuthUser = useLinkStore((s) => s.syncAuthUser);
  const reconnectCloudSync = useLinkStore((s) => s.reconnectCloudSync);
  const prepareForAccountDeletion = useLinkStore(
    (s) => s.prepareForAccountDeletion
  );
  const { t } = useLanguageStore();

  const [isResumingSession, setIsResumingSession] = useState(false);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [hasOpenedModal, setHasOpenedModal] = useState(false);
  const [isGuestSignOutConfirmOpen, setIsGuestSignOutConfirmOpen] =
    useState(false);
  const [hasOpenedGuestSignOutConfirm, setHasOpenedGuestSignOutConfirm] =
    useState(false);
  const [isDeleteAccountOpen, setIsDeleteAccountOpen] = useState(false);
  const [hasOpenedDeleteAccount, setHasOpenedDeleteAccount] = useState(false);
  const [modalInitialMode, setModalInitialMode] = useState<AuthMode>('login');
  const [modalInitialError, setModalInitialError] = useState<string | null>(
    null
  );
  const [isGuestSubmitting, setIsGuestSubmitting] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [hasOpenedMenu, setHasOpenedMenu] = useState(false);
  const [failedAvatarUrl, setFailedAvatarUrl] = useState<string | null>(null);

  const menuRef = useRef<HTMLDivElement>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const modalReturnFocusRef = useRef<HTMLElement | null>(null);
  const guestConfirmReturnFocusRef = useRef<HTMLElement | null>(null);
  const deleteAccountReturnFocusRef = useRef<HTMLElement | null>(null);
  const mountedRef = useRef(true);
  const isModalOpenRef = useRef(false);
  const modalCloseCountRef = useRef(0);
  const guestSubmittingRef = useRef(false);
  const signingOutRef = useRef(false);
  const authUnsubRef = useRef<(() => void) | null>(null);
  const subscribePromiseRef = useRef<Promise<FirebaseAuthModule> | null>(null);
  const chunkRetryTimerRef = useRef<number | null>(null);
  const pendingRegistrationNameRef = useRef<{
    email: string;
    displayName: string;
  } | null>(null);

  useEffect(() => {
    isModalOpenRef.current = isModalOpen;
  }, [isModalOpen]);

  useEffect(() => {
    if (!authUser) {
      setIsMenuOpen(false);
      setHasOpenedMenu(false);
      setIsGuestSignOutConfirmOpen(false);
      setIsDeleteAccountOpen(false);
      setHasOpenedDeleteAccount(false);
    }
  }, [authUser]);

  const isAuthSubscribed = useCallback(
    () => Boolean(authUnsubRef.current),
    []
  );

  const handlePendingRegistrationNameChange = useCallback(
    (pending: { email: string; displayName: string } | null) => {
      pendingRegistrationNameRef.current = pending;
    },
    []
  );

  const ensureAuthSubscribed = useCallback((): Promise<FirebaseAuthModule> => {
    if (authUnsubRef.current) {
      const cached = getLoadedFirebaseAuth();
      if (cached) {
        return Promise.resolve(cached);
      }
    }
    if (!subscribePromiseRef.current) {
      // Retry once on transient chunk fetch errors before surfacing a failure.
      const loadWithRetry = () =>
        loadFirebaseAuth().catch((err) => {
          if (!isChunkLoadError(err)) throw err;
          return new Promise<FirebaseAuthModule>((resolve, reject) => {
            chunkRetryTimerRef.current = window.setTimeout(() => {
              chunkRetryTimerRef.current = null;
              loadFirebaseAuth().then(resolve, reject);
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
                  ? toAuthUserSummary(
                      firebaseUser,
                      useLanguageStore.getState().t.auth.guestDisplayName
                    )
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
    void AuthDialogModal.preload();
  }, [ensureAuthSubscribed]);

  const preloadAccountMenu = useCallback(() => {
    void AuthAccountMenu.preload();
    void GuestSignOutConfirmModal.preload();
    void DeleteAccountConfirmModal.preload();
    void AuthDialogModal.preload();
  }, []);

  // Lazily attach Firebase Auth only when a returning session exists or sign-in starts.
  useEffect(() => {
    let cancelled = false;
    mountedRef.current = true;

    if (hasSyncAuthSessionHint(getSafeLocalStorage())) {
      setIsResumingSession(true);
    }

    const handleResumeFailure = (err: unknown) => {
      console.error('Firebase auth resume error:', err);
      if (
        !cancelled &&
        !authUnsubRef.current &&
        !subscribePromiseRef.current
      ) {
        setIsResumingSession(false);
        useLinkStore
          .getState()
          .setErrorMessage(
            useLanguageStore.getState().t.auth.errSessionResumeFailed
          );
        void syncAuthUser(null);
      }
    };

    void detectSavedAuthSession()
      .then((hasSession) => {
        if (cancelled || authUnsubRef.current) {
          return;
        }
        if (hasSession) {
          setIsResumingSession(true);
          void ensureAuthSubscribed().catch(handleResumeFailure);
        } else {
          if (subscribePromiseRef.current) {
            return;
          }
          setIsResumingSession(false);
          void syncAuthUser(null);
        }
      })
      .catch(handleResumeFailure);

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
        const loadedFb = getLoadedFirebaseAuth();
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
    if (restoreFocus) {
      requestAnimationFrame(() => {
        menuTriggerRef.current?.focus();
      });
    }
  }, []);

  const handleCloseMenuFromBoundary = useCallback(() => {
    setHasOpenedMenu(false);
    closeMenu(true);
  }, [closeMenu]);

  const openModal = useCallback(
    (mode: AuthMode = 'login') => {
      if (!isModalOpen && document.querySelector('[role="dialog"]')) {
        return;
      }
      modalReturnFocusRef.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      preloadAuth();
      setModalInitialMode(mode);
      setModalInitialError(null);
      isModalOpenRef.current = true;
      setHasOpenedModal(true);
      setIsModalOpen(true);
    },
    [isModalOpen, preloadAuth]
  );

  const closeModal = useCallback((restoreFocus = true) => {
    modalCloseCountRef.current += 1;
    isModalOpenRef.current = false;
    setIsModalOpen(false);
    setModalInitialError(null);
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

  const abortModal = useCallback(() => {
    setHasOpenedModal(false);
    closeModal(true);
  }, [closeModal]);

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

  const abortGuestSignOutConfirm = useCallback(() => {
    setHasOpenedGuestSignOutConfirm(false);
    closeGuestSignOutConfirm(true);
  }, [closeGuestSignOutConfirm]);

  const closeDeleteAccountModal = useCallback((restoreFocus = true) => {
    setIsDeleteAccountOpen(false);
    const target = deleteAccountReturnFocusRef.current;
    deleteAccountReturnFocusRef.current = null;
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

  const abortDeleteAccountModal = useCallback(() => {
    setHasOpenedDeleteAccount(false);
    closeDeleteAccountModal(true);
  }, [closeDeleteAccountModal]);

  const handleDeleteAccountClick = useCallback(() => {
    deleteAccountReturnFocusRef.current =
      menuTriggerRef.current ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    setIsMenuOpen(false);
    setHasOpenedDeleteAccount(true);
    setIsDeleteAccountOpen(true);
  }, []);

  const handleGuestSignIn = useCallback(async () => {
    if (guestSubmittingRef.current) return;
    guestSubmittingRef.current = true;
    const startedInModal = isModalOpenRef.current;
    const closeCountAtStart = modalCloseCountRef.current;
    setIsGuestSubmitting(true);
    setModalInitialError(null);
    try {
      const fb = await ensureAuthSubscribed();
      const cred = await fb.signInAnonymously(fb.auth);
      if (!cred.user.displayName) {
        try {
          await fb.updateProfile(cred.user, {
            displayName: t.auth.guestDisplayName,
          });
        } catch {
          // Optional anonymous display name update.
        }
      }
      // onAuthStateChanged starts the session; syncing here too would race it.
      if (
        mountedRef.current &&
        isModalOpenRef.current &&
        modalCloseCountRef.current === closeCountAtStart
      ) {
        closeModal(false);
      }
    } catch (err: unknown) {
      if (
        !mountedRef.current ||
        (startedInModal && modalCloseCountRef.current !== closeCountAtStart)
      ) {
        return;
      }
      setModalInitialError(
        mapAuthError(err, t.auth, t.auth.errGenericAuth, { isGuest: true })
      );
      if (isModalOpenRef.current || !document.querySelector('[role="dialog"]')) {
        isModalOpenRef.current = true;
        setHasOpenedModal(true);
        setIsModalOpen(true);
      }
    } finally {
      guestSubmittingRef.current = false;
      if (mountedRef.current) {
        setIsGuestSubmitting(false);
      }
    }
  }, [ensureAuthSubscribed, closeModal, t.auth]);

  const performSignOut = useCallback(async () => {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setIsSigningOut(true);
    try {
      const fb = await ensureAuthSubscribed();
      await fb.signOut(fb.auth);
      setAuthSessionHint(getSafeLocalStorage(), false);
      if (mountedRef.current) {
        setIsMenuOpen(false);
      }
    } catch (err) {
      console.error('Sign out error:', err);
      useLinkStore
        .getState()
        .setErrorMessage(useLanguageStore.getState().t.auth.errSignOutFailed);
      if (mountedRef.current) {
        setIsMenuOpen(false);
      }
    } finally {
      signingOutRef.current = false;
      if (mountedRef.current) {
        setIsSigningOut(false);
      }
    }
  }, [ensureAuthSubscribed]);

  const handleSignOutClick = useCallback(async () => {
    if (authUser?.isAnonymous) {
      guestConfirmReturnFocusRef.current =
        menuTriggerRef.current ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null);
      setIsMenuOpen(false);
      setHasOpenedGuestSignOutConfirm(true);
      setIsGuestSignOutConfirmOpen(true);
      return;
    }
    await performSignOut();
  }, [authUser?.isAnonymous, performSignOut]);

  const userLabel = authUser?.isAnonymous
    ? t.auth.guestDisplayName
    : authUser?.displayName ||
      (authUser?.email ? authUser.email.split('@')[0] : t.auth.accountFallback);

  const showOfflinePill = !isOnline;
  const showPausedPill =
    !showOfflinePill && Boolean(authUser) && cloudSyncStatus === 'paused';
  const showPendingPill =
    !showOfflinePill &&
    !showPausedPill &&
    Boolean(authUser) &&
    (cloudSyncStatus === 'connecting' || hasPendingCloudWrites);

  return (
    <>
      <div className="flex items-center gap-1.5 xl:gap-2">
        {showOfflinePill && (
          <span
            role="status"
            aria-live="polite"
            data-testid="header-offline-pill"
            title={t.auth.offlineTooltip}
            className="inline-flex items-center gap-1.5 h-7 md:h-[var(--tf-ctl-sm)] px-2 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text-secondary)] tf-card-meta font-medium whitespace-nowrap shrink-0"
          >
            <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">{t.auth.offlineBadge}</span>
          </span>
        )}
        {showPausedPill && (
          <button
            type="button"
            data-testid="header-sync-paused-pill"
            onClick={() => void reconnectCloudSync()}
            title={t.auth.syncPausedTooltip}
            className="inline-flex items-center justify-center gap-1.5 min-w-[44px] sm:min-w-0 min-h-[44px] md:min-h-0 md:h-[var(--tf-ctl-sm)] touch:min-w-[44px] touch:min-h-[44px] px-2 rounded-[var(--tf-radius-md)] border border-[var(--tf-danger-border)] bg-[var(--tf-danger-soft)] text-[var(--tf-danger)] tf-card-meta font-medium whitespace-nowrap shrink-0 transition-colors tf-press"
          >
            <CloudOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">{t.auth.syncPausedBadge}</span>
          </button>
        )}
        {showPendingPill && (
          <span
            role="status"
            aria-live="polite"
            data-testid="header-sync-pending-pill"
            title={t.auth.syncPendingTooltip}
            className="inline-flex items-center gap-1.5 h-7 md:h-[var(--tf-ctl-sm)] px-2 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text-secondary)] tf-card-meta font-medium whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className="w-3 h-3 animate-spin text-[var(--tf-accent)] shrink-0"
              aria-hidden="true"
            />
            <span className="hidden lg:inline">{t.auth.syncPendingBadge}</span>
          </span>
        )}
        {isResumingSession && !authUser ? (
          <div
            role="status"
            aria-live="polite"
            aria-busy="true"
            className="min-h-[44px] md:min-h-0 md:h-[var(--tf-ctl-md)] touch:min-h-[44px] touch:h-11 px-3 inline-flex items-center gap-2 tf-text-sm text-[var(--tf-text-secondary)] whitespace-nowrap"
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
              aria-controls="auth-account-menu"
              onPointerEnter={preloadAccountMenu}
              onFocus={preloadAccountMenu}
              onClick={() => {
                setIsMenuOpen((prev) => {
                  const next = !prev;
                  if (next) {
                    setHasOpenedMenu(true);
                  }
                  return next;
                });
              }}
              className="min-h-[44px] md:min-h-0 md:h-[var(--tf-ctl-md)] touch:min-h-[44px] touch:h-11 pl-2 pr-2.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] flex items-center gap-2 tf-text-sm font-medium transition-colors tf-press"
              title={t.auth.accountSyncTitle}
            >
              {authUser.photoURL && failedAvatarUrl !== authUser.photoURL ? (
                <img
                  src={getSizedAvatarUrl(authUser.photoURL, 22)}
                  alt=""
                  width={22}
                  height={22}
                  loading="eager"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  onError={() => setFailedAvatarUrl(authUser.photoURL)}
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
              <span className="max-w-[72px] min-[380px]:max-w-[110px] md:max-w-[148px] truncate">
                {userLabel}
              </span>
              <ChevronDown
                className="w-3.5 h-3.5 text-[var(--tf-text-muted)] shrink-0"
                aria-hidden="true"
              />
            </button>

            {hasOpenedMenu && (
              <ModalErrorBoundary onClose={handleCloseMenuFromBoundary}>
                <AuthAccountMenu
                  isOpen={isMenuOpen}
                  authUser={authUser}
                  isSigningOut={isSigningOut}
                  userLabel={userLabel}
                  menuRef={menuRef}
                  ensureAuthSubscribed={ensureAuthSubscribed}
                  reconnectCloudSync={reconnectCloudSync}
                  onCloseMenu={closeMenu}
                  onOpenSwitchAccount={() => {
                    setIsMenuOpen(false);
                    openModal('login');
                  }}
                  onSignOutClick={handleSignOutClick}
                  onDeleteAccountClick={handleDeleteAccountClick}
                />
              </ModalErrorBoundary>
            )}
          </div>
        ) : (
          <div className="flex items-center gap-1.5 xl:gap-2">
            <button
              type="button"
              onPointerEnter={preloadAuth}
              onFocus={preloadAuth}
              onClick={handleGuestSignIn}
              disabled={isGuestSubmitting}
              aria-busy={isGuestSubmitting}
              aria-label={
                isGuestSubmitting ? t.auth.enteringGuest : t.auth.guestBtn
              }
              data-testid="header-guest-login-btn"
              className="min-w-[44px] min-h-[44px] sm:min-w-0 md:min-h-0 md:h-[var(--tf-ctl-md)] touch:min-w-[44px] touch:min-h-[44px] touch:h-11 px-0 sm:px-2.5 xl:px-3 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-transparent hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] tf-text-sm font-medium flex items-center justify-center gap-1.5 transition-colors tf-press shrink-0 whitespace-nowrap disabled:opacity-50"
              title={t.auth.guestBtnTitle}
            >
              <IconSwap
                active={isGuestSubmitting}
                className="w-3.5 h-3.5"
                idle={
                  <UserIcon
                    className="w-3.5 h-3.5 text-[var(--tf-text-secondary)]"
                    aria-hidden="true"
                  />
                }
                busy={
                  <Loader2
                    className={`w-3.5 h-3.5 ${
                      isGuestSubmitting ? 'animate-spin' : ''
                    }`}
                    aria-hidden="true"
                  />
                }
              />
              <span className="sr-only sm:not-sr-only md:hidden">
                {isGuestSubmitting ? t.auth.enteringGuest : t.auth.guestBtnMobile}
              </span>
              <span className="hidden md:inline">
                {isGuestSubmitting ? t.auth.enteringGuest : t.auth.guestBtn}
              </span>
            </button>

            <button
              type="button"
              onPointerEnter={preloadAuth}
              onFocus={preloadAuth}
              onClick={() => openModal('login')}
              className="min-h-[44px] md:min-h-0 md:h-[var(--tf-ctl-md)] touch:min-h-[44px] touch:h-11 px-2 sm:px-2.5 xl:px-3.5 rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] text-[var(--tf-text)] tf-text-sm font-medium flex items-center gap-1.5 transition-colors tf-press shrink-0 whitespace-nowrap"
              title={t.auth.signInBtnTitle}
            >
              <LogIn
                className="hidden min-[360px]:block w-3.5 h-3.5 text-[var(--tf-text-secondary)] shrink-0"
                aria-hidden="true"
              />
              <span className="md:hidden">{t.auth.signInBtnMobile}</span>
              <span className="hidden md:inline">{t.auth.signInBtn}</span>
            </button>
          </div>
        )}
      </div>

      {hasOpenedModal && (
        <ModalErrorBoundary onClose={abortModal} emitExternalModal>
          <AuthDialogModal
            isOpen={isModalOpen}
            initialMode={modalInitialMode}
            initialError={modalInitialError}
            isGuestSubmitting={isGuestSubmitting}
            isAuthSubscribed={isAuthSubscribed}
            ensureAuthSubscribed={ensureAuthSubscribed}
            syncAuthUser={syncAuthUser}
            onGuestSignIn={handleGuestSignIn}
            onPendingRegistrationNameChange={handlePendingRegistrationNameChange}
            onClose={closeModal}
          />
        </ModalErrorBoundary>
      )}

      {hasOpenedGuestSignOutConfirm && (
        <ModalErrorBoundary onClose={abortGuestSignOutConfirm} emitExternalModal>
          <GuestSignOutConfirmModal
            isOpen={isGuestSignOutConfirmOpen}
            isSigningOut={isSigningOut}
            onClose={closeGuestSignOutConfirm}
            onConfirmSignOut={performSignOut}
          />
        </ModalErrorBoundary>
      )}

      {hasOpenedDeleteAccount && authUser && (
        <ModalErrorBoundary onClose={abortDeleteAccountModal} emitExternalModal>
          <DeleteAccountConfirmModal
            isOpen={isDeleteAccountOpen}
            authUser={authUser}
            ensureAuthSubscribed={ensureAuthSubscribed}
            prepareForAccountDeletion={prepareForAccountDeletion}
            reconnectCloudSync={reconnectCloudSync}
            syncAuthUser={syncAuthUser}
            onClose={closeDeleteAccountModal}
          />
        </ModalErrorBoundary>
      )}
    </>
  );
}
