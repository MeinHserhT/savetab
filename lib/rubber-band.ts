import type { Modifier } from '@dnd-kit/core';

/** Max distance (px) the drag overlay can be pulled past the viewport edge. */
export const RUBBER_BAND_LIMIT = 48;

/**
 * Dampened overflow: moves ~1:1 right at the edge (slope 1 at 0, so there is no
 * jump when the boundary is crossed) and approaches `limit` but never reaches it.
 */
export function rubberBand(overflow: number, limit = RUBBER_BAND_LIMIT): number {
  if (overflow === 0 || limit <= 0) return 0;
  const distance = Math.abs(overflow);
  return Math.sign(overflow) * limit * (1 - 1 / (distance / limit + 1));
}

function rubberBandAxis(
  start: number,
  end: number,
  boundStart: number,
  boundEnd: number,
  delta: number
): number {
  // Overflow the card already had when the drag started is allowed, so the overlay
  // never jumps at activation (card partly off-screen, or larger than the viewport).
  const lo = Math.min(boundStart, start);
  const hi = Math.max(boundEnd, end);
  const overStart = lo - (start + delta);
  if (overStart > 0) return delta + overStart - rubberBand(overStart);
  const overEnd = end + delta - hi;
  if (overEnd > 0) return delta - overEnd + rubberBand(overEnd);
  return delta;
}

/**
 * DragOverlay modifier: the dragged card resists being pulled past the viewport
 * edges instead of sliding off-screen. Only the overlay's visual transform changes;
 * collision detection still uses the pointer, so drop targeting is unaffected.
 */
export const rubberBandToWindow: Modifier = ({ transform, draggingNodeRect, windowRect }) => {
  if (!draggingNodeRect || !windowRect) return transform;
  return {
    ...transform,
    x: rubberBandAxis(
      draggingNodeRect.left,
      draggingNodeRect.right,
      windowRect.left,
      windowRect.left + windowRect.width,
      transform.x
    ),
    y: rubberBandAxis(
      draggingNodeRect.top,
      draggingNodeRect.bottom,
      windowRect.top,
      windowRect.top + windowRect.height,
      transform.y
    ),
  };
};
