import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const ticks = 2 ** 19;
const ranks = 6_000_000;
const turn = 2 * Math.PI;

// The 2×2 GUE Wigner surmise is a spacing benchmark only. See Herman et al.,
// https://arxiv.org/pdf/0707.1620#page=5, Eq. (14). Integrating its second
// moment by parts gives 3π/8. No model parameter is fitted to these numbers.
function spacingReport(histogram, sum, squares) {
  const gaps = ranks - 1;
  const density = s => 32 / Math.PI ** 2 * s ** 2 * Math.exp(-4 * s ** 2 / Math.PI);
  let mass = 0, observed = 0, gridDistance = 0;
  for (let i = 0; i < histogram.length; i++) {
    // Simpson integration on each 0.01-wide interval. The empirical CDF
    // counts all unfolded gaps below its right endpoint.
    mass += (density(i / 100) + 4 * density((i + 0.5) / 100) + density((i + 1) / 100)) / 600;
    observed += histogram[i];
    gridDistance = Math.max(gridDistance, Math.abs(observed / gaps - mass));
  }
  assert.ok(Math.abs(mass - 1) < 1e-12, 'check the benchmark quadrature');
  const mean = sum / gaps;
  return { gaps, mean, variance: squares / gaps - mean ** 2,
    wignerVariance: 3 * Math.PI / 8 - 1, gridDistance };
}

test('the independently generated ordinates match all six million reference ranks', t => {
  const generated = readFileSync(new URL('../.generated/prime-ordinates.bin', import.meta.url));
  assert.equal(generated.length, ranks * 3);
  const histogram = new Uint32Array(600); // Evaluate the CDF at 0.01, 0.02, …, 6.
  let rank = 0, predicted = 0, reference = 0, minGap = Infinity;
  let exact = 0, maxError = 0, worstRank = 0, total = 0, squared = 0;
  let last = 0, sum = 0, squares = 0;
  for (let i = 0; i < 6; i++) {
    const chunk = readFileSync(new URL('../public/spectrum/freq-0' + i + '.bin', import.meta.url));
    assert.equal(chunk.length, 3_000_000);
    for (let j = 0; j < chunk.length; j += 3) {
      const step = generated.readUIntLE(rank * 3, 3), gap = chunk.readUIntLE(j, 3);
      rank++;
      if (!step || !gap) assert.fail('Non-increasing ordinate at rank ' + rank);
      // All partial sums are exact integers since 6,000,000 × 2^24 < 2^53.
      predicted += step;
      reference += gap;
      const error = Math.abs(predicted - reference);
      if (!error) exact++;
      if (error > maxError) { maxError = error; worstRank = rank; }
      total += error;
      squared += error ** 2;

      // Unfold the generated spectrum alone by the leading smooth count.
      // The constant term cancels, including across reference file boundaries.
      const x = predicted / (ticks * turn), unfolded = x * (Math.log(x) - 1);
      if (rank > 1) {
        minGap = Math.min(minGap, gap);
        const s = unfolded - last;
        sum += s;
        squares += s * s;
        if (s < 6) histogram[Math.floor(100 * s)]++;
      }
      last = unfolded;
    }
  }
  assert.equal(rank, ranks);
  t.diagnostic('Packed comparison ' + JSON.stringify({ ranks, exact, maxErrorTicks: maxError,
    worstRank: worstRank || null, minGapTicks: minGap, maxError: maxError / ticks,
    meanAbsoluteError: total / (ranks * ticks), rmsError: Math.sqrt(squared / ranks) / ticks }));
  // Disjoint reference neighborhoods give unique rank matches. This checks
  // the two numerical streams only, without certifying analytic zero counts.
  assert.ok(2 * maxError < minGap,
    'Rank ' + worstRank + ' has error ' + maxError + ' ticks, minimum gap ' + minGap);
  assert.ok(maxError / ticks < 1e-4,
    'Absolute ordinate error reaches ' + maxError / ticks + ' at rank ' + worstRank);
  t.diagnostic('2×2 GUE surmise comparison ' + JSON.stringify(spacingReport(histogram, sum, squares)));
});
