// Adjacent zeros lose their constructive cross term when their relative
// phase has advanced by π/2. Take the geometric mean of these distances:
// all spacings participate and rescaling γ contracts the length inversely.
export function coherenceLength(sorted) {
  let log = 0, count = 0;
  for (let j = 1; j < sorted.length; j++) {
    const gap = sorted[j] - sorted[j - 1];
    if (gap > 0) {
      log += Math.log(Math.PI / (2 * gap));
      count++;
    }
  }
  return count ? Math.exp(log / count) : 0;
}
