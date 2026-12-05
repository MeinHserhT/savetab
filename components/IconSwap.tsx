'use client';

import type { ReactNode } from 'react';

export interface IconSwapProps {
  active: boolean;
  idle: ReactNode;
  busy: ReactNode;
  className?: string;
}

export function IconSwap({
  active,
  idle,
  busy,
  className = '',
}: IconSwapProps) {
  return (
    <span
      aria-hidden="true"
      className={className ? `tf-icon-swap ${className}` : 'tf-icon-swap'}
    >
      <span
        className="tf-icon-swap-layer ui-ease"
        data-visible={active ? 'false' : 'true'}
      >
        {idle}
      </span>
      <span
        className="tf-icon-swap-layer ui-ease"
        data-visible={active ? 'true' : 'false'}
      >
        {busy}
      </span>
    </span>
  );
}
