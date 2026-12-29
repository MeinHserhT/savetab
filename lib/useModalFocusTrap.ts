'use client';

import { useEffect, useRef } from 'react';
import type React from 'react';

export const FOCUSABLE_SELECTOR =
  'a[href]:not([tabindex="-1"]), button:not(:disabled):not([tabindex="-1"]), input:not(:disabled):not([tabindex="-1"]):not([type="hidden"]), select:not(:disabled):not([tabindex="-1"]), textarea:not(:disabled):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"]):not(:disabled)';

function isFocusableElement(el: HTMLElement): boolean {
  if (el.hasAttribute('disabled') || el.tabIndex < 0) {
    return false;
  }
  if (el.hidden || el.closest('[hidden], [inert]')) {
    return false;
  }
  if (
    typeof window !== 'undefined' &&
    typeof window.getComputedStyle === 'function'
  ) {
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    if (el.offsetParent === null && style.position !== 'fixed') {
      return false;
    }
    if (style.position === 'fixed' && el.getClientRects().length === 0) {
      return false;
    }
  } else if (el.offsetParent === null) {
    return false;
  }
  return true;
}

export interface UseModalFocusTrapOptions {
  isOpen: boolean;
  dialogRef: React.RefObject<HTMLElement | null>;
  onClose?: () => void;
  emitExternalModal?: boolean;
}

const activeTrapStack: symbol[] = [];

export function useModalFocusTrap({
  isOpen,
  dialogRef,
  onClose,
  emitExternalModal = false,
}: UseModalFocusTrapOptions): void {
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen || !emitExternalModal) return;
    window.dispatchEvent(
      new CustomEvent('tabflow:external-modal', { detail: { delta: 1 } })
    );
    return () => {
      window.dispatchEvent(
        new CustomEvent('tabflow:external-modal', { detail: { delta: -1 } })
      );
    };
  }, [isOpen, emitExternalModal]);

  useEffect(() => {
    if (!isOpen) return;
    const trapId = Symbol('modal-focus-trap');
    activeTrapStack.push(trapId);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (activeTrapStack[activeTrapStack.length - 1] !== trapId) return;
      if (e.isComposing) return;
      if (e.key === 'Escape' && onCloseRef.current) {
        if (e.defaultPrevented) return;
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusables = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
      ).filter(isFocusableElement);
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
      window.removeEventListener('keydown', handleKeyDown);
      const idx = activeTrapStack.lastIndexOf(trapId);
      if (idx !== -1) {
        activeTrapStack.splice(idx, 1);
      }
    };
  }, [isOpen, dialogRef]);
}
