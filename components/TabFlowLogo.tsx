'use client';

import { useId } from 'react';

export interface TabFlowLogoProps {
  className?: string;
  variant?: 'brand' | 'mono';
  title?: string;
}

const CROWN_PATH =
  'M16 22 A6 6 0 0 1 22 16 L51.34 16 A4 4 0 0 1 54.17 17.17 L62.83 25.83 A4 4 0 0 0 65.66 27 L107 27 A5 5 0 0 1 112 32 L112 37 A3 3 0 0 1 109 40 L19 40 A3 3 0 0 1 16 37 Z';
const LEFT_LANE_PATH =
  'M16 55 A3 3 0 0 1 19 52 L37 52 A3 3 0 0 1 40 55 L40 109 A3 3 0 0 1 37 112 L22 112 A6 6 0 0 1 16 106 Z';
const MIDDLE_LANE_PATH =
  'M52 55 A3 3 0 0 1 55 52 L73 52 A3 3 0 0 1 76 55 L76 95 A3 3 0 0 1 73 98 L55 98 A3 3 0 0 1 52 95 Z';
const RIGHT_LANE_PATH =
  'M88 55 A3 3 0 0 1 91 52 L109 52 A3 3 0 0 1 112 55 L112 71.76 A3 3 0 0 1 111.12 73.88 L101.88 83.12 A3 3 0 0 1 99.76 84 L91 84 A3 3 0 0 1 88 81 Z';

/**
 * TabFlow C1-A ("Monolith 3-Lane") vector logo mark.
 * Brand fills resolve through CSS custom properties in app/globals.css so
 * dark/light theme swaps occur in pure CSS without hydration mismatch or FOUC.
 */
export function TabFlowLogo({
  className,
  variant = 'brand',
  title,
}: TabFlowLogoProps) {
  const id = useId();
  const isMono = variant === 'mono';
  const tealGradientId = `${id}-teal`;
  const inkGradientId = `${id}-ink`;
  const accessibleLabel = title?.trim();

  const accessibleProps = accessibleLabel
    ? { role: 'img' as const, 'aria-label': accessibleLabel }
    : { 'aria-hidden': true as const, focusable: 'false' as const };

  return (
    <svg
      viewBox="0 0 128 128"
      fill="none"
      className={className}
      {...accessibleProps}
    >
      {!isMono && (
        <defs>
          <linearGradient
            id={tealGradientId}
            x1="16"
            y1="16"
            x2="112"
            y2="84"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="var(--tf-logo-teal-start)" />
            <stop offset="100%" stopColor="var(--tf-logo-teal-end)" />
          </linearGradient>
          <linearGradient
            id={inkGradientId}
            x1="52"
            y1="52"
            x2="76"
            y2="98"
            gradientUnits="userSpaceOnUse"
          >
            <stop offset="0%" stopColor="var(--tf-logo-ink-start)" />
            <stop offset="100%" stopColor="var(--tf-logo-ink-end)" />
          </linearGradient>
        </defs>
      )}
      <path
        d={CROWN_PATH}
        fill={isMono ? 'currentColor' : `url(#${tealGradientId})`}
      />
      <path
        d={LEFT_LANE_PATH}
        fill={isMono ? 'currentColor' : 'var(--tf-logo-stone)'}
      />
      <path
        d={MIDDLE_LANE_PATH}
        fill={isMono ? 'currentColor' : `url(#${inkGradientId})`}
      />
      <path
        d={RIGHT_LANE_PATH}
        fill={isMono ? 'currentColor' : `url(#${tealGradientId})`}
      />
    </svg>
  );
}
