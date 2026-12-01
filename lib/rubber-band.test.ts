import test from 'node:test';
import assert from 'node:assert/strict';
import type { ClientRect, Modifier } from '@dnd-kit/core';
import { RUBBER_BAND_LIMIT, rubberBand, rubberBandToWindow } from './rubber-band';

type ModifierArgs = Parameters<Modifier>[0];

function assertClose(actual: number, expected: number) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `expected ${actual} to be close to ${expected}`);
}

const CARD: ClientRect = { left: 100, right: 344, top: 100, bottom: 160, width: 244, height: 60 };
const WINDOW: ClientRect = { left: 0, right: 1000, top: 0, bottom: 800, width: 1000, height: 800 };

function applyTo(
  x: number,
  y: number,
  rects: { draggingNodeRect?: ClientRect | null; windowRect?: ClientRect | null } = {}
) {
  const args: ModifierArgs = {
    activatorEvent: null,
    active: null,
    activeNodeRect: null,
    draggingNodeRect: rects.draggingNodeRect === undefined ? CARD : rects.draggingNodeRect,
    containerNodeRect: null,
    over: null,
    overlayNodeRect: null,
    scrollableAncestors: [],
    scrollableAncestorRects: [],
    transform: { x, y, scaleX: 1, scaleY: 1 },
    windowRect: rects.windowRect === undefined ? WINDOW : rects.windowRect,
  };
  return { input: args.transform, output: rubberBandToWindow(args) };
}

test('rubberBand returns 0 for no overflow and for a non-positive limit', () => {
  assert.equal(rubberBand(0), 0);
  assert.equal(rubberBand(120, 0), 0);
  assert.equal(rubberBand(120, -5), 0);
});

test('rubberBand is odd-symmetric', () => {
  for (const x of [1, 10, 48, 300]) {
    assert.equal(rubberBand(-x), -rubberBand(x));
  }
});

test('rubberBand tracks ~1:1 near the edge so crossing it does not jump', () => {
  assert.ok(Math.abs(rubberBand(1) - 1) < 0.05);
});

test('rubberBand grows monotonically but never reaches the limit', () => {
  let previous = 0;
  for (const x of [1, 5, 20, 48, 100, 500, 5000]) {
    const value = rubberBand(x);
    assert.ok(value > previous, `rubberBand(${x}) should exceed rubberBand of a smaller overflow`);
    assert.ok(value < x, `rubberBand(${x}) should be dampened below the raw overflow`);
    previous = value;
  }
  assert.ok(rubberBand(1e6) < RUBBER_BAND_LIMIT);
  assert.ok(rubberBand(1e6) > RUBBER_BAND_LIMIT - 0.01);
  // Half the limit is reached when the overflow equals the limit.
  assert.equal(rubberBand(RUBBER_BAND_LIMIT), RUBBER_BAND_LIMIT / 2);
});

test('rubberBandToWindow leaves a transform that stays inside the window unchanged', () => {
  const { output } = applyTo(250, -50);
  assert.deepEqual(output, { x: 250, y: -50, scaleX: 1, scaleY: 1 });
});

test('rubberBandToWindow resists, but does not clamp, overflow past the left edge', () => {
  // Card left at 100; x = -200 would put it 100px past the left edge.
  const { output } = applyTo(-200, 0);
  assert.ok(output.x > -200, 'movement past the edge is dampened');
  assert.ok(output.x < -100, 'card still moves past the edge (no hard clamp)');
  assertClose(-100 - output.x, rubberBand(100));
  assert.equal(output.y, 0);
});

test('rubberBandToWindow resists overflow past the right and bottom edges', () => {
  // Card right at 344 -> 656px to the right edge; bottom 160 -> 640px to the bottom edge.
  const { output } = applyTo(656 + 80, 640 + 30);
  assertClose(output.x - 656, rubberBand(80));
  assertClose(output.y - 640, rubberBand(30));
});

test('rubberBandToWindow resists overflow past the top edge', () => {
  const { output } = applyTo(0, -160);
  assertClose(-100 - output.y, rubberBand(60));
});

test('rubberBandToWindow returns the same transform when rects are not measured yet', () => {
  const noCard = applyTo(-500, 0, { draggingNodeRect: null });
  assert.equal(noCard.output, noCard.input);
  const noWindow = applyTo(-500, 0, { windowRect: null });
  assert.equal(noWindow.output, noWindow.input);
});

function sweepX(card: ClientRect, windowRect: ClientRect, from: number, to: number, step = 0.5) {
  const outputs: number[] = [];
  for (let x = from; x <= to; x += step) {
    outputs.push(applyTo(x, 0, { draggingNodeRect: card, windowRect }).output.x);
  }
  return outputs;
}

function assertContinuousAndMonotonic(outputs: number[], step: number) {
  for (let i = 1; i < outputs.length; i += 1) {
    const diff = outputs[i] - outputs[i - 1];
    assert.ok(diff >= 0, `output must not move backwards (step ${i}: ${outputs[i - 1]} -> ${outputs[i]})`);
    assert.ok(diff <= step + 1e-9, `output must not jump (step ${i}: ${diff}px for a ${step}px input step)`);
  }
}

test('rubberBandToWindow does not move a card that starts partly off-screen at drag activation', () => {
  // Card in a lane clipped by the right window edge: 144px of it is already off-screen.
  const offRight: ClientRect = { left: 900, right: 1144, top: 100, bottom: 160, width: 244, height: 60 };
  // Card partly below the bottom edge.
  const offBottom: ClientRect = { left: 100, right: 344, top: 770, bottom: 830, width: 244, height: 60 };
  assert.deepEqual(applyTo(0, 0, { draggingNodeRect: offRight }).output, { x: 0, y: 0, scaleX: 1, scaleY: 1 });
  assert.deepEqual(applyTo(0, 0, { draggingNodeRect: offBottom }).output, { x: 0, y: 0, scaleX: 1, scaleY: 1 });

  // Moving back toward the viewport is free; pulling further out is resisted from the start position.
  assert.equal(applyTo(-40, 0, { draggingNodeRect: offRight }).output.x, -40);
  assertClose(applyTo(30, 0, { draggingNodeRect: offRight }).output.x, rubberBand(30));
  assertClose(applyTo(0, 25, { draggingNodeRect: offBottom }).output.y, rubberBand(25));

  assertContinuousAndMonotonic(sweepX(offRight, WINDOW, -1500, 1500), 0.5);
});

test('rubberBandToWindow does not move a card that starts partly off the left or top edge at drag activation', () => {
  // Card in a horizontally scrolled board: 100px past the left edge and 20px past the top edge.
  const offTopLeft: ClientRect = { left: -100, right: 144, top: -20, bottom: 40, width: 244, height: 60 };
  const card = { draggingNodeRect: offTopLeft };
  assert.deepEqual(applyTo(0, 0, card).output, { x: 0, y: 0, scaleX: 1, scaleY: 1 });

  // Moving back toward the viewport is free; pulling further out is resisted from the start position.
  assert.equal(applyTo(40, 30, card).output.x, 40);
  assert.equal(applyTo(40, 30, card).output.y, 30);
  assertClose(applyTo(-0.5, 0, card).output.x, -rubberBand(0.5));
  assertClose(applyTo(0, -25, card).output.y, -rubberBand(25));

  assertContinuousAndMonotonic(sweepX(offTopLeft, WINDOW, -1500, 1500), 0.5);
});

test('rubberBandToWindow stays continuous and monotonic when the overlay is wider than the viewport', () => {
  const narrowWindow: ClientRect = { left: 0, right: 200, top: 0, bottom: 600, width: 200, height: 600 };
  const wideCard: ClientRect = { left: 0, right: 244, top: 100, bottom: 160, width: 244, height: 60 };
  const card = { draggingNodeRect: wideCard, windowRect: narrowWindow };
  assert.equal(applyTo(0, 0, card).output.x, 0);
  assertClose(applyTo(-0.5, 0, card).output.x, -rubberBand(0.5));
  assertClose(applyTo(0.5, 0, card).output.x, rubberBand(0.5));

  const outputs = sweepX(wideCard, narrowWindow, -3000, 3000);
  assertContinuousAndMonotonic(outputs, 0.5);
  for (const x of outputs) assert.ok(Math.abs(x) < RUBBER_BAND_LIMIT);
});
