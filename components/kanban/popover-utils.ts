'use client';

import type React from 'react';

export interface PopoverPosition {
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
  placeAbove: boolean;
}

export interface ComputePopoverPositionOptions {
  preferAbove?: boolean;
  align?: 'left' | 'right';
  gap?: number;
  margin?: number;
}

/**
 * Computes fixed-position popover coordinates clamped to the viewport,
 * supporting left/right alignment and automatic above/below flipping.
 */
export function computePopoverPosition(
  triggerEl: HTMLElement,
  estimatedWidth: number,
  estimatedHeight: number,
  options?: ComputePopoverPositionOptions
): PopoverPosition {
  const margin = options?.margin ?? 8;
  const gap = options?.gap ?? 6;
  const align = options?.align ?? 'right';
  const preferAbove = options?.preferAbove ?? false;

  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const rect = triggerEl.getBoundingClientRect();

  const maxAllowedWidth = Math.max(0, viewportW - margin * 2);
  const width = Math.min(estimatedWidth, maxAllowedWidth);
  const rawLeft = align === 'left' ? rect.left : rect.right - width;
  const left = Math.min(
    Math.max(margin, rawLeft),
    Math.max(margin, viewportW - width - margin)
  );

  const spaceBelow = Math.max(0, viewportH - rect.bottom - gap - margin);
  const spaceAbove = Math.max(0, rect.top - gap - margin);
  const placeAbove = preferAbove
    ? spaceAbove >= estimatedHeight || spaceAbove >= spaceBelow
    : spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

  const minUsableHeight = Math.min(100, Math.max(0, viewportH - margin * 2));

  if (placeAbove) {
    const bottom = Math.min(
      Math.max(margin, viewportH - rect.top + gap),
      Math.max(margin, viewportH - margin - minUsableHeight)
    );
    return {
      left,
      bottom,
      width,
      maxHeight: Math.max(
        minUsableHeight,
        Math.floor(viewportH - bottom - margin)
      ),
      placeAbove: true,
    };
  }

  const top = Math.min(
    Math.max(margin, rect.bottom + gap),
    Math.max(margin, viewportH - margin - minUsableHeight)
  );
  return {
    left,
    top,
    width,
    maxHeight: Math.max(minUsableHeight, Math.floor(viewportH - top - margin)),
    placeAbove: false,
  };
}

/**
 * Keyboard roving focus handler for `role="menu"` lists (`ArrowDown`, `ArrowUp`, `Home`, `End`).
 */
export function handleMenuListKeyDown(
  e: React.KeyboardEvent<HTMLElement>
): void {
  if (
    e.key !== 'ArrowDown' &&
    e.key !== 'ArrowUp' &&
    e.key !== 'Home' &&
    e.key !== 'End'
  ) {
    return;
  }
  const items = Array.from(
    e.currentTarget.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not([disabled]):not([aria-disabled="true"])'
    )
  );
  if (items.length === 0) return;
  e.preventDefault();

  const idx = items.indexOf(document.activeElement as HTMLElement);
  if (e.key === 'Home') {
    items[0].focus();
  } else if (e.key === 'End') {
    items[items.length - 1].focus();
  } else if (e.key === 'ArrowDown') {
    const nextIdx = idx === -1 ? 0 : (idx + 1) % items.length;
    items[nextIdx].focus();
  } else if (e.key === 'ArrowUp') {
    const prevIdx =
      idx === -1 ? items.length - 1 : (idx - 1 + items.length) % items.length;
    items[prevIdx].focus();
  }
}
