export const ticksForGap = (gap) => (gap === 1 ? 1 : 1 + gap / 2);
export const detected = (sample) => sample > 16_000;

// The scrubber selects a point by rank. Its waveform summarizes the
// length of the prime gaps in each visible interval of ranks.
export function scoreMap(points) {
  if (points.length < 2) throw new RangeError('Incomplete day score');
  const gaps = new Uint32Array(points.length - 1);
  let ticks = 0;
  for (let i = 0; i < gaps.length; i++) {
    const gap = points[i + 1] - points[i];
    if (gap <= 0) throw new RangeError('Closed points must increase');
    gaps[i] = gap;
    ticks += ticksForGap(gap);
  }
  function rank(x) {
    let low = 0,
      high = points.length;
    while (low + 1 < high) {
      const mid = (low + high) >>> 1;
      if (points[mid] <= x) low = mid;
      else high = mid;
    }
    return low;
  }
  function waveform(samples) {
    const peaks = new Float32Array(samples);
    for (let i = 0; i < gaps.length; i++) {
      const k = Math.floor((i * samples) / gaps.length);
      peaks[k] = Math.max(peaks[k], gaps[i]);
    }
    const max = Math.max(1, ...peaks);
    return peaks.map((gap) => (gap / max) ** 1.8);
  }
  return { points, ticks, rank, waveform };
}
