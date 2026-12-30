import assert from 'node:assert/strict';
import test from 'node:test';
import { shadowRadius } from '../src/colonization/circle.js';
import { circleRadius } from '../src/colonization/circular-contact.js';
import { focusAmount, focusBounds } from '../src/colonization/focus.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} differs from ${b}`);

test('focus stays sharp through the contact circle and retains 13% detail from the sphere rim out', () => {
  for (const t of [-1, -0.1, 0]) assert.equal(focusAmount(t), 0);
  // Halfway through the annulus the smoothstep input is only 1/16.
  near(focusAmount(0.5), 0.87 * 23 / 2048);
  near(focusAmount(2 ** (-1 / 4)), 0.87 / 2);
  for (const t of [1, 1.01, 2]) near(focusAmount(t), 0.87);
});

test('the blur fraction grows monotonically and joins both flat regions smoothly', () => {
  let previous = focusAmount(0);
  for (let i = 1; i <= 256; i++) {
    const current = focusAmount(i / 256);
    assert.ok(current > previous && current <= 0.87);
    previous = current;
  }
  const h = 1e-6;
  for (const edge of [0, 1]) {
    const slope = (focusAmount(edge + h) - focusAmount(edge - h)) / (2 * h);
    assert.ok(Math.abs(slope) < 1e-4);
  }
});

test('focus follows the trigger and projected sphere in device pixels across resize and pixel density', () => {
  for (const [width, height] of [[1440, 810], [393, 852], [700, 700]]) {
    for (const ratio of [1, 1.5, 2]) {
      const frame = { width, height, ratio };
      const { inner, outer } = focusBounds(frame);
      near(inner, circleRadius(frame) * ratio);
      near(outer, shadowRadius(width, height) * ratio);
      assert.equal(focusAmount(-inner / (outer - inner)), 0, 'canvas center');
    }
  }
});

test('a cropped canvas keeps its own trigger but uses the full viewport silhouette for focus', () => {
  const frame = { width: 1280, height: 612, ratio: 2, silhouette: shadowRadius(1280, 720) };
  const { inner, outer } = focusBounds(frame);
  near(inner, circleRadius(frame) * frame.ratio);
  near(outer, frame.silhouette * frame.ratio);
  assert.ok(outer > shadowRadius(frame.width, frame.height) * frame.ratio);
});
