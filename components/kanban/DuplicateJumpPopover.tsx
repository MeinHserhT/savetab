'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Copy } from 'lucide-react';
import type { DuplicateLinkInfo } from '@/lib/duplicate-highlight';
import { useLanguageStore } from '@/store/useLanguageStore';
import { useAnimatedPresence } from '@/lib/usePresence';
import {
  computePopoverPosition,
  handleMenuListKeyDown,
  type PopoverPosition,
} from './popover-utils';

export interface DuplicateJumpPopoverProps {
  info: DuplicateLinkInfo;
  linkId: string;
  onJumpToLink: (peerLinkId: string, peerFolderId: string | null) => void;
  onBeforeOpen?: () => void;
}

export const DuplicateJumpPopover = React.memo(function DuplicateJumpPopover({
  info,
  linkId,
  onJumpToLink,
  onBeforeOpen,
}: DuplicateJumpPopoverProps) {
  const t = useLanguageStore((s) => s.t);
  const [isOpen, setIsOpen] = useState(false);
  const [coords, setCoords] = useState<PopoverPosition | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const presence = useAnimatedPresence(isOpen, 140);

  useLayoutEffect(() => {
    if (!isOpen || !triggerRef.current) return;
    setCoords(
      computePopoverPosition(triggerRef.current, 228, 160, { align: 'left' })
    );

    const frame = requestAnimationFrame(() => {
      if (triggerRef.current && popoverRef.current) {
        const popRect = popoverRef.current.getBoundingClientRect();
        if (popRect.width > 0 && popRect.height > 0) {
          setCoords(
            computePopoverPosition(
              triggerRef.current,
              popRect.width,
              popRect.height,
              { align: 'left' }
            )
          );
        }
      }
      const firstItem = popoverRef.current?.querySelector<HTMLButtonElement>(
        '[role="menuitem"]:not([disabled])'
      );
      firstItem?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (
        triggerRef.current?.contains(target) ||
        popoverRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        setIsOpen(false);
        return;
      }
      if (e.key === 'Escape') {
        if (document.querySelector('[role="dialog"]')) return;
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
        requestAnimationFrame(() => {
          if (triggerRef.current?.isConnected) {
            triggerRef.current.focus();
          }
        });
      } else if (e.key === 'Tab') {
        setIsOpen(false);
      }
    };
    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && popoverRef.current?.contains(target)) return;
      setIsOpen(false);
    };
    const onResize = () => setIsOpen(false);
    const onExternalModal = (e: Event) => {
      const delta = (e as CustomEvent<{ delta?: number }>).detail?.delta;
      if (typeof delta === 'number' && delta > 0) {
        setIsOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    window.addEventListener('tabflow:external-modal', onExternalModal);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('tabflow:external-modal', onExternalModal);
    };
  }, [isOpen]);

  const handleToggle = useCallback(
    (e: React.MouseEvent<HTMLButtonElement>) => {
      e.stopPropagation();
      e.preventDefault();
      onBeforeOpen?.();
      setIsOpen((prev) => !prev);
    },
    [onBeforeOpen]
  );

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        data-testid={`duplicate-badge-${linkId}`}
        data-dup-color={info.colorIndex}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        aria-label={t.duplicates.badgeAria(info.totalCopies)}
        title={t.duplicates.badgeTitle(info.totalCopies)}
        onPointerDown={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onClick={handleToggle}
        style={{
          color: info.cssVar,
          backgroundColor: info.softCssVar,
          borderColor: info.cssVar,
        }}
        className="inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded-full border tf-card-meta font-semibold tf-tabular whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity tf-press"
      >
        <Copy className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
        <span>×{info.totalCopies}</span>
      </button>

      {presence.shouldRender &&
        coords &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="menu"
            aria-label={t.duplicates.popoverTitle(info.totalCopies)}
            aria-hidden={presence.isClosing || undefined}
            inert={presence.isClosing}
            data-testid={`duplicate-popover-${linkId}`}
            data-state={presence.dataState}
            onAnimationEnd={presence.handleAnimationEnd}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={handleMenuListKeyDown}
            style={{
              position: 'fixed',
              left: `${coords.left}px`,
              ...(coords.placeAbove
                ? { bottom: `${coords.bottom}px` }
                : { top: `${coords.top}px` }),
              width: `${coords.width}px`,
              maxHeight: `${coords.maxHeight}px`,
            }}
            className={`z-40 flex flex-col rounded-[var(--tf-radius-md)] border border-[var(--tf-border-strong)] bg-[var(--tf-elevated)] text-[var(--tf-text)] tf-popover p-1.5 shadow-lg ${
              presence.isClosing
                ? 'tf-pop-out'
                : coords.placeAbove
                ? 'tf-pop-in origin-bottom'
                : 'tf-pop-in origin-top'
            }`}
          >
            <div className="shrink-0 px-2 py-1 flex items-center gap-1.5 border-b border-[var(--tf-border)] mb-1">
              <span
                aria-hidden="true"
                style={{ backgroundColor: info.cssVar }}
                className="w-2 h-2 rounded-full shrink-0"
              />
              <span className="tf-card-meta font-semibold text-[var(--tf-text-secondary)] truncate">
                {t.duplicates.popoverTitle(info.totalCopies)}
              </span>
            </div>
            <div className="min-h-0 flex-1 max-h-48 overflow-y-auto space-y-0.5">
              {info.peers.map((peer) => (
                <button
                  key={peer.linkId}
                  type="button"
                  role="menuitem"
                  data-testid={`duplicate-jump-peer-${peer.linkId}`}
                  aria-label={t.duplicates.jumpToCopyAria(peer.folderName)}
                  onClick={() => {
                    setIsOpen(false);
                    onJumpToLink(peer.linkId, peer.folderId);
                  }}
                  className="w-full min-h-[44px] md:min-h-[var(--tf-ctl-sm)] touch:min-h-[44px] px-2 py-1 rounded-[var(--tf-radius-sm)] flex items-center justify-between gap-2 text-left tf-text-sm font-medium text-[var(--tf-text)] hover:bg-[var(--tf-card-hover)] transition-colors"
                >
                  <span className="truncate">{peer.folderName}</span>
                  <ArrowUpRight
                    className="w-3.5 h-3.5 text-[var(--tf-text-muted)] shrink-0"
                    aria-hidden="true"
                  />
                </button>
              ))}
            </div>
          </div>,
          document.body
        )}
    </>
  );
});
