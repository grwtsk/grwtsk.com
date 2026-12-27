// Quotient C_N -> C_d, i -> i modulo d. Using a divisor makes the map
// well-defined on the cyclic group and puts exactly N/d zeros at each root.
export function perimeterOrder(ordinates) {
  if (!Number.isSafeInteger(ordinates) || ordinates < 1)
    throw new RangeError('Expected a positive number of ordinates');
  let d = Math.min(192, ordinates);
  while (ordinates % d) d--;
  return d;
}

// The generator advances one arc-length interval clockwise from the top
// midpoint. This is a translation on the perimeter, even for a rectangle.
export function perimeterPoint(index, count, width, height, inset = 0) {
  if (!Number.isSafeInteger(index) || !Number.isSafeInteger(count) || count < 1 ||
      ![width, height, inset].every(Number.isFinite) || inset < 0 ||
      Math.min(width, height) <= 2 * inset) throw new RangeError('Invalid perimeter');
  const w = width - 2 * inset, h = height - 2 * inset;
  const i = index % count;
  let s = 2 * (w + h) * (i < 0 ? i + count : i) / count;
  if (s <= w / 2) return [width / 2 + s, inset];
  s -= w / 2;
  if (s <= h) return [width - inset, inset + s];
  s -= h;
  if (s <= w) return [width - inset - s, height - inset];
  s -= w;
  if (s <= h) return [inset, height - inset - s];
  return [inset + s - h, inset];
}
