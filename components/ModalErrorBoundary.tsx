'use client';

import React, {
  Component,
  createContext,
  createElement,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Loader2, RefreshCw, X } from 'lucide-react';
import { getTranslations } from '@/lib/i18n';
import { useLanguageStore } from '@/store/useLanguageStore';

const FOCUSABLE_SELECTOR =
  'a[href]:not([tabindex="-1"]), button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';

const ModalCloseContext = createContext<(() => void) | undefined>(undefined);
const ModalRetryContext = createContext<number>(0);

export type ModalFallbackVariant = 'modal' | 'palette' | 'popover';

export interface ModalLoadingFallbackProps {
  label?: string;
  onClose?: () => void;
  variant?: ModalFallbackVariant;
}

export function ModalLoadingFallback({
  label,
  onClose,
  variant = 'modal',
}: ModalLoadingFallbackProps) {
  const inheritedOnClose = useContext(ModalCloseContext);
  const resolvedOnClose = onClose ?? inheritedOnClose;
  const lang = useLanguageStore((s) => s.lang);
  const t = getTranslations(lang);
  const resolvedLabel = label ?? t.errors.modalLoadingStatus;
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (variant === 'popover') return;
    const frame = requestAnimationFrame(() => {
      if (closeBtnRef.current) {
        closeBtnRef.current.focus();
      } else {
        containerRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [variant]);

  useEffect(() => {
    if (!resolvedOnClose) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        resolvedOnClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [resolvedOnClose]);

  if (variant === 'popover') {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        data-testid="modal-loading-fallback"
        className="fixed right-2.5 top-[3.75rem] sm:absolute sm:top-auto sm:right-0 sm:mt-1.5 w-72 max-w-[calc(100vw-1.25rem)] max-h-[calc(100dvh-5rem)] overflow-y-auto rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] tf-popover p-3.5 z-50 space-y-3 tf-pop-in origin-top-right"
      >
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 tf-text-sm font-medium text-[var(--tf-text-secondary)]">
            <Loader2
              className="w-3.5 h-3.5 animate-spin text-[var(--tf-accent)] shrink-0"
              aria-hidden="true"
            />
            <span>{resolvedLabel}</span>
          </span>
          {resolvedOnClose && (
            <button
              type="button"
              onClick={resolvedOnClose}
              aria-label={t.errors.modalCloseAria}
              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] -my-2 -mr-2 text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
        <div aria-hidden="true" className="space-y-2 animate-pulse">
          <div className="h-9 rounded-[var(--tf-radius-md)] bg-[var(--tf-card)]" />
          <div className="h-9 rounded-[var(--tf-radius-md)] bg-[var(--tf-card)]" />
        </div>
      </div>
    );
  }

  const isPalette = variant === 'palette';
  const overlay = (
    <div
      data-testid="modal-loading-fallback"
      onClick={(e) => {
        if (e.target === e.currentTarget && resolvedOnClose) {
          resolvedOnClose();
        }
      }}
      className={
        isPalette
          ? 'fixed inset-0 z-[70] flex items-start justify-center px-3 sm:px-4 pt-[6vh] sm:pt-[12vh] bg-[var(--tf-scrim)] tf-fade-in'
          : 'fixed inset-0 z-[70] flex items-center justify-center p-4 bg-[var(--tf-scrim)] tf-fade-in'
      }
    >
      <div
        ref={containerRef}
        tabIndex={-1}
        role="status"
        aria-live="polite"
        aria-busy="true"
        className={`w-full ${
          isPalette ? 'max-w-xl' : 'max-w-md'
        } rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden tf-pop-in`}
      >
        <div className="px-4 sm:px-5 py-3 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-2 min-w-0 tf-text-sm font-medium text-[var(--tf-text-secondary)]">
            <Loader2
              className="w-4 h-4 animate-spin text-[var(--tf-accent)] shrink-0"
              aria-hidden="true"
            />
            <span className="truncate">{resolvedLabel}</span>
          </span>
          {resolvedOnClose && (
            <button
              ref={closeBtnRef}
              type="button"
              onClick={resolvedOnClose}
              aria-label={t.errors.modalCloseAria}
              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <div aria-hidden="true" className="p-5 space-y-3 animate-pulse">
          <div className="h-10 rounded-[var(--tf-radius-md)] bg-[var(--tf-card)]" />
          <div className="h-10 rounded-[var(--tf-radius-md)] bg-[var(--tf-card)]" />
          {isPalette && (
            <div className="h-10 w-3/4 rounded-[var(--tf-radius-md)] bg-[var(--tf-card)]" />
          )}
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') {
    return overlay;
  }

  return createPortal(overlay, document.body);
}

interface ModalErrorDialogProps {
  onClose?: () => void;
  onRetry: () => void;
}

function ModalErrorDialog({ onClose, onRetry }: ModalErrorDialogProps) {
  const lang = useLanguageStore((s) => s.lang);
  const t = getTranslations(lang);
  const titleId = useId();
  const descId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const retryBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      retryBtnRef.current?.focus();
    });
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if (e.key === 'Escape' && onClose) {
        e.preventDefault();
        onClose();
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
      const isInside =
        activeEl instanceof HTMLElement && focusables.includes(activeEl);
      if (!isInside) {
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

  const content = (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={descId}
      data-testid="modal-error-dialog"
      onClick={(e) => {
        if (e.target === e.currentTarget && onClose) {
          onClose();
        }
      }}
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-[var(--tf-scrim)] tf-fade-in"
    >
      <div
        ref={dialogRef}
        className="w-full max-w-md rounded-[var(--tf-radius-lg)] border border-[var(--tf-border-control)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-modal-sheet overflow-hidden tf-pop-in"
      >
        <div className="px-5 py-3 border-b border-[var(--tf-border)] bg-[var(--tf-surface)] flex items-center justify-between gap-2">
          <h2
            id={titleId}
            className="tf-heading text-[var(--tf-text)] flex items-center gap-2 min-w-0"
          >
            <AlertTriangle
              className="w-4 h-4 text-[var(--tf-danger)] shrink-0"
              aria-hidden="true"
            />
            <span className="truncate">{t.errors.modalLoadErrorTitle}</span>
          </h2>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t.errors.modalCloseAria}
              className="inline-flex items-center justify-center min-w-[44px] min-h-[44px] text-[var(--tf-text-secondary)] hover:text-[var(--tf-text)] rounded-[var(--tf-radius-sm)] hover:bg-[var(--tf-card-hover)] transition-colors duration-150 tf-press shrink-0"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="p-5 space-y-4">
          <p
            id={descId}
            className="tf-text-body text-[var(--tf-text-secondary)] max-w-[46ch]"
          >
            {t.errors.modalLoadErrorDescription}
          </p>

          <div className="pt-1 flex flex-wrap items-center justify-end gap-2">
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 py-2 tf-text-sm font-medium rounded-[var(--tf-radius-md)] border border-[var(--tf-border-control)] bg-[var(--tf-card)] text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] hover:border-[var(--tf-border-strong)] transition-colors duration-150 tf-press whitespace-nowrap"
              >
                {t.errors.modalCloseBtn}
              </button>
            )}
            <button
              ref={retryBtnRef}
              type="button"
              onClick={onRetry}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 tf-text-sm font-semibold rounded-[var(--tf-radius-md)] bg-[var(--tf-accent)] text-[var(--tf-accent-fg)] hover:opacity-90 transition-opacity duration-150 tf-press whitespace-nowrap"
            >
              <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{t.errors.retryBtn}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  if (typeof document === 'undefined') {
    return content;
  }

  return createPortal(content, document.body);
}

export interface ModalErrorBoundaryProps {
  onClose?: () => void;
  onRetry?: () => void;
  resetKey?: string | number | boolean;
  children: React.ReactNode;
}

interface ModalErrorBoundaryState {
  hasError: boolean;
  retryAttempt: number;
}

export class ModalErrorBoundary extends Component<
  ModalErrorBoundaryProps,
  ModalErrorBoundaryState
> {
  state: ModalErrorBoundaryState = {
    hasError: false,
    retryAttempt: 0,
  };

  static getDerivedStateFromError(): Partial<ModalErrorBoundaryState> {
    return { hasError: true };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    console.error('Modal error boundary caught error:', error, errorInfo);
  }

  componentDidUpdate(prevProps: ModalErrorBoundaryProps): void {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  private handleRetry = (): void => {
    this.props.onRetry?.();
    this.setState((prev) => ({
      hasError: false,
      retryAttempt: prev.retryAttempt + 1,
    }));
  };

  private handleClose = (): void => {
    this.setState({ hasError: false });
    this.props.onClose?.();
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <ModalErrorDialog
          onClose={this.props.onClose ? this.handleClose : undefined}
          onRetry={this.handleRetry}
        />
      );
    }

    return (
      <ModalCloseContext.Provider value={this.props.onClose}>
        <ModalRetryContext.Provider value={this.state.retryAttempt}>
          <React.Fragment key={this.state.retryAttempt}>
            {this.props.children}
          </React.Fragment>
        </ModalRetryContext.Provider>
      </ModalCloseContext.Provider>
    );
  }
}

export interface RetryableModalOptions {
  variant?: ModalFallbackVariant;
  label?: string;
}

export type RetryableModalComponent<P extends object> = React.FC<P> & {
  preload: () => Promise<void>;
};

/**
 * Lazy modal wrapper that retries failed chunk imports cleanly,
 * so clicking Retry or reopening the modal after returning online recovers without a page reload.
 */
export function createRetryableModal<P extends object>(
  loader: () => Promise<{ default: React.ComponentType<P> }>,
  options?: RetryableModalOptions
): RetryableModalComponent<P> {
  let resolvedComponent: React.ComponentType<P> | null = null;
  let inflightPromise: Promise<{ default: React.ComponentType<P> }> | null = null;

  const loadModule = () => {
    if (resolvedComponent) {
      return Promise.resolve({ default: resolvedComponent });
    }
    if (!inflightPromise) {
      inflightPromise = loader().then(
        (mod) => {
          resolvedComponent = mod.default;
          inflightPromise = null;
          return mod;
        },
        (err) => {
          inflightPromise = null;
          throw err;
        }
      );
    }
    return inflightPromise;
  };

  const RetryableModal: RetryableModalComponent<P> = (props) => {
    const retryAttempt = useContext(ModalRetryContext);
    const [loaded, setLoaded] = useState<React.ComponentType<P> | null>(
      () => resolvedComponent
    );
    const [loadError, setLoadError] = useState<Error | null>(null);

    useEffect(() => {
      if (resolvedComponent) {
        setLoaded(() => resolvedComponent);
        setLoadError(null);
        return;
      }

      let cancelled = false;
      setLoadError(null);
      loadModule().then(
        (mod) => {
          if (!cancelled) {
            setLoaded(() => mod.default);
          }
        },
        (err: unknown) => {
          if (!cancelled) {
            setLoadError(err instanceof Error ? err : new Error(String(err)));
          }
        }
      );

      return () => {
        cancelled = true;
      };
    }, [retryAttempt]);

    if (typeof window === 'undefined') {
      return null;
    }

    if (loadError) {
      throw loadError;
    }

    if (!loaded) {
      return (
        <ModalLoadingFallback
          variant={options?.variant}
          label={options?.label}
        />
      );
    }

    return createElement(loaded, props);
  };

  RetryableModal.preload = () =>
    loadModule()
      .then(() => undefined)
      .catch(() => undefined);

  return RetryableModal;
}
