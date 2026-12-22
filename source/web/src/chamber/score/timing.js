const clamp = (x, low, high) => Math.min(high, Math.max(low, x));

// Replay the same pre-trajectory gesture with a candidate action. The tape
// records the original tick scale, including any tempo change by the user.
export function timeGap({ basis, secondsPerTick, ticks, final }, incoming, sequence) {
  let feel = basis;
  if (sequence) {
    const { action, v } = sequence;
    feel = {
      ...basis,
      ratio: clamp(basis.ratio * (1 - 0.045 * action[5]) * v.ratio, 0.66, 1.45),
      answer: clamp(basis.answer + 0.05 * action[6] + v.delay, 0.1, 0.84),
      gate: clamp(basis.gate - 0.04 * action[7] + v.gate, 0.04, 0.46),
    };
  }
  // Adjacent offsets cancel at a fixed tempo. Close the last gap at zero.
  const lag = final ? 0 : clamp(incoming * 0.46 + (feel.ratio - 1) * ticks * 0.84, -0.43, 0.43);
  const duration = secondsPerTick * (ticks + lag - incoming);
  return { basis, secondsPerTick, ticks, final, incoming, feel, lag, duration };
}
