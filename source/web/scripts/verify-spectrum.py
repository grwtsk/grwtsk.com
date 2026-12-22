"""Check the chamber's published spectral data, or regenerate apertures.bin.

Run from source/web with Python 3 and NumPy + FINUFFT installed:
    python3 scripts/verify-spectrum.py
    python3 scripts/verify-spectrum.py --cutoffs
    python3 scripts/verify-spectrum.py --write-apertures

Tested with NumPy 2.3.5 and FINUFFT 2.6.0. The calculation uses the six
frequency chunks directly. It recomputes every full-aperture score before
reading scores.bin, then checks the resulting decisions against a sieve.
The second command verifies both aperture criteria at all 70 checkpoints.
The third recomputes the same results and writes the selected crossing bank.
These checks establish neither individual root certification nor unrestricted
minimality over all zeros or all possible descriptions of a prediction.
"""

import argparse
from math import isqrt
from pathlib import Path

import finufft
import numpy as np


BANK = Path(__file__).resolve().parents[1] / "public" / "spectrum"
LIMIT = 830_000
BATCH = 250_000
TIERS = 70
APERTURES = BANK / "apertures.bin"


def require(condition, message):
    if not condition:
        raise ValueError(message)


def read_ordinates():
    """Decode a continuous stream of positive little-endian uint24 deltas."""
    deltas = np.empty(6_000_000, dtype=np.int64)
    for index, part in enumerate(np.split(deltas, 6)):
        path = BANK / f"freq-{index:02d}.bin"
        raw = np.fromfile(path, dtype=np.uint8)
        require(raw.size == part.size * 3, f"Wrong length for {path.name}")
        part[:] = raw.reshape(-1, 3) @ np.array([1, 256, 65536], dtype=np.int64)
    require(np.all(deltas > 0), "Ordinates must increase strictly")
    return np.cumsum(deltas) / 524_288


def evaluate(ordinates, cells, height, *, progress=False):
    """Evaluate the Bézier-weighted cosine sum at every log integer."""
    t = np.linspace(0, 1, 65_537)
    s = 1 - t
    width = 3 * t * s * (1.19 * s + 0.845 * t)
    level = t * (3 * s * (0.065 * s + 0.555 * t) + t * t)
    area = 0.15 * (1.19 * 1.555 + 0.845 * 1.935)

    x = np.log(cells)
    midpoint = (x[0] + x[-1]) / 2
    targets = x - midpoint
    total = np.zeros_like(x)
    for start in range(0, len(ordinates), BATCH):
        block = ordinates[start:start + BATCH]
        center = (block[0] + block[-1]) / 2
        weights = np.interp(block / height, level, width)
        # Center both axes of the type-3 transform to limit its working grid.
        # The two phase factors restore the original phase gamma * log(n).
        values = finufft.nufft1d3(
            block - center,
            -weights * np.exp(1j * block * midpoint),
            targets,
            eps=1e-10,
            isign=1,
            nthreads=4,
        )
        total += (values * np.exp(1j * center * targets)).real
        if progress:
            print(f"Accumulated {start + len(block):,} ordinates", flush=True)
    return total * 2 * np.pi * np.sqrt(cells) / (area * height * x)


def verify_score(cells, signal, detected):
    scores = np.fromfile(BANK / "scores.bin", dtype="<i2")
    cuts = np.fromfile(BANK / "cuts.bin", dtype=np.uint8)
    require(scores.size == cuts.size == LIMIT + 1, "Wrong score or cutoff length")
    require(np.all(cuts < TIERS), "Cutoff outside the tested apertures")
    difference = np.max(np.abs(signal - scores[cells] / 24_000))
    print(f"Maximum absolute score difference {difference:.12g}")
    # Allow half a quantization step plus numerical transform error.
    require(difference < 0.000023, "Score exceeds quantization tolerance")
    require(np.array_equal(detected, scores[cells] > 16_000), "Score decisions differ")
    return cuts


def crossings(cells, passes):
    """First threshold crossing strictly after each anchor, or LIMIT + 1."""
    hits = np.where(passes, cells, LIMIT + 1)
    nearest = np.minimum.accumulate(hits[::-1])[::-1]
    return np.append(nearest[1:], LIMIT + 1)


def check_reentry(ordinates, height, tier, signal):
    """Independently evaluate the complete 97 → 101 interval by direct sum."""
    # A failure at the 166-zero checkpoint is followed by a success at 14.
    expected = {57: (204, 0.787412), 58: (166, 0.640125), 69: (14, 0.860534)}
    if tier not in expected:
        return
    count, rounded = expected[tier]
    require(len(ordinates) == count, "Unexpected aperture count at 97")
    lo = np.zeros(count)
    hi = np.ones(count)
    for _ in range(48):
        t = (lo + hi) / 2
        s = 1 - t
        level = t * (3 * s * (0.065 * s + 0.555 * t) + t * t)
        lower = level < ordinates / height
        lo[lower] = t[lower]
        hi[~lower] = t[~lower]
    weights = 3 * t * s * (1.19 * s + 0.845 * t)
    interval = np.arange(98, 102)
    area = 0.15 * (1.19 * 1.555 + 0.845 * 1.935)
    direct = -np.cos(np.outer(np.log(interval), ordinates)) @ weights
    direct *= 2 * np.pi * np.sqrt(interval) / (area * height * np.log(interval))
    require(np.allclose(signal[interval - 2], direct, atol=1e-7, rtol=0),
            f"Direct and transformed scores differ at tier {tier}")
    require(abs(direct[-1] - rounded) < 5e-7, f"Unexpected score for 101 at tier {tier}")
    require(not np.any(direct[:3] > 2 / 3) and (direct[-1] > 2 / 3) == (tier != 58),
            f"Unexpected threshold crossing after 97 at tier {tier}")
    print(f"After 97 at {count} zeros, score(101) = {direct[-1]:.6f}")


def check_description_cost(candidates, target, day_anchors):
    """Minimum uniform answer width given each anchor's shared dictionary.

    The dictionary is the sorted set of first crossings from all 70 trials.
    LIMIT + 1 is a distinct no-crossing answer when a trial has no hit.
    The decoder knows the dictionary but not which trial supplied an answer.
    This conditional code excludes the cost of assembling the dictionary,
    specifying the anchor, and identifying the correct answer independently.
    """
    widths = np.empty(len(target), dtype=np.uint8)
    bits = np.array([0] + [(k - 1).bit_length() for k in range(1, TIERS + 1)])
    for start in range(0, len(target), 32_768):
        rows = candidates[start:start + 32_768]
        expected = target[start:start + len(rows)]
        rows.sort(axis=1)
        distinct = np.ones(rows.shape, dtype=bool)
        distinct[:, 1:] = rows[:, 1:] != rows[:, :-1]
        size = distinct.sum(axis=1)
        width = bits[size]
        capacity = 1 << width
        require(np.all((capacity // 2 < size) & (size <= capacity)), "Nonminimal code width")
        widths[start:start + len(rows)] = width

        # Index the distinct answers in sorted order. A singleton needs
        # no payload bits. Decode solely from these bits and the dictionary.
        index = np.sum(distinct & (rows < expected[:, None]), axis=1)
        code = index & (capacity - 1)
        require(np.all(code < size), "Index outside the answer dictionary")
        ranks = np.cumsum(distinct, axis=1, dtype=np.uint8) - 1
        column = np.argmax(ranks == code[:, None], axis=1)
        recovered = rows[np.arange(len(rows)), column]
        require(np.array_equal(expected, recovered), "Answer code failed to round-trip")
    scheduled = widths[day_anchors[:-1] - 2]
    counts = np.bincount(scheduled)
    require(counts.sum() == len(day_anchors) - 1, "Missing scheduled answers")
    print(f"Verified {len(widths):,} conditional dictionary round-trips")
    print("Scheduled answer widths given the distinct first crossings at each anchor")
    for width, count in enumerate(counts):
        if count:
            print(f"  {width} bits for {count:,} transitions")
    print(f"Scheduled payload {scheduled.sum():,} bits, excluding dictionaries and framing")


def verify_cutoffs(ordinates, height, cells, detected, cuts, day_anchors, analyze):
    """Re-evaluate every cell, including re-entry after a disagreement."""
    target = crossings(cells, detected)
    stable = np.full(cells.size, TIERS - 1, dtype=np.uint8)
    selected = np.zeros((LIMIT + 1, 2), dtype=np.uint8)
    counts = np.empty(TIERS, dtype=np.int64)
    if analyze:
        candidates = np.empty((cells.size, TIERS), dtype=np.int32)
    for tier in range(TIERS):
        aperture = height * 1.17 ** -tier
        counts[tier] = np.searchsorted(ordinates, aperture)
        if tier == 0:
            trial = target
        else:
            block = ordinates[:counts[tier]]
            signal = evaluate(block, cells, aperture)
            check_reentry(block, aperture, tier, signal)
            passes = signal > 2 / 3
            stable[(stable == TIERS - 1) & (passes != detected)] = tier - 1
            trial = crossings(cells, passes)
        if analyze:
            candidates[:, tier] = trial

        # The trial first crossing is derived from this aperture's own
        # threshold decisions, including every intervening integer. Keep
        # the last successful trial as heights decrease, even after misses.
        success = (trial == target) & (trial <= LIMIT)
        anchors = cells[success]
        distance = trial[success] - anchors
        require(np.all((0 < distance) & (distance <= 255)), "Gap exceeds byte capacity")
        selected[anchors, 0] = tier
        selected[anchors, 1] = distance
        if tier and tier % 10 == 0:
            print(f"Checked through tier {tier}", flush=True)

    misses = cells[stable != cuts[cells]]
    require(not misses.size, f"Stable cutoff mismatches at {misses[:10]}")
    require(np.all(np.diff(counts) < 0), "Checkpoint counts do not decrease")
    require(tuple(selected[97]) == (69, 4) and min(cuts[98:102]) == 57,
            "97 must select tier 69 with stable tier 57")
    # Reduce the per-cell stable tiers over each complete scheduled gap.
    stable_tiers = np.minimum.reduceat(cuts, day_anchors + 1)[:-1]
    old = counts[stable_tiers]
    new = counts[selected[day_anchors[:-1], 0]]
    require(np.all(new <= old), "Successful count exceeds stable count")
    print(f"{np.sum(new < old):,} transitions use a smaller successful aperture, "
          f"{np.sum(2 * new < old):,} use less than half")
    print(f"Median counts {np.median(old):,.0f} stable and {np.median(new):,.0f} successful, "
          f"largest ratio {np.max(old / new):,.2f}")
    if analyze:
        check_description_cost(candidates, target, day_anchors)
    return selected.tobytes()


def verify_day(points):
    gaps = np.diff(points)
    require(np.all(gaps > 0), "Non-increasing score")
    ticks = np.cumsum(np.where(gaps == 1, 1, 1 + gaps / 2))
    end = np.searchsorted(ticks, 480_000)
    require(end < ticks.size, "Insufficient transitions for one day")
    count = end + 1
    longest = gaps[:count].max()
    print(f"{count:,} transitions up to {points[count]:,}, "
          f"{ticks[end]:,.0f} ticks, longest gap {longest}")
    require((count, points[count], ticks[end], longest) == (66_021, 827_969, 480_004, 114),
            "Unexpected day schedule")
    return points[:count + 1]


def verify_decisions(cells, detected):
    reference = np.ones(LIMIT + 1, dtype=bool)
    reference[:2] = False
    for p in range(2, isqrt(LIMIT) + 1):
        if reference[p]:
            reference[p * p::p] = False
    misses = cells[detected != reference[cells]]
    print(f"{misses.size:,} errors across {cells.size:,} integers")
    require(not misses.size, f"First mismatches at {misses[:10]}")


def main():
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--cutoffs", action="store_true",
                        help="verify stable and successful tiers and measure conditional answer widths")
    parser.add_argument("--write-apertures", action="store_true",
                        help="recompute all tiers and regenerate apertures.bin")
    options = parser.parse_args()
    ordinates = read_ordinates()
    height = ordinates[-1] + 0.15
    cells = np.arange(2, LIMIT + 1)
    signal = evaluate(ordinates, cells, height, progress=True)
    detected = signal > 2 / 3
    points = cells[detected]
    cuts = verify_score(cells, signal, detected)
    day = verify_day(points)
    if options.cutoffs or options.write_apertures:
        data = verify_cutoffs(ordinates, height, cells, detected, cuts, day, options.cutoffs)
        if options.write_apertures:
            APERTURES.write_bytes(data)
        require(data == APERTURES.read_bytes(), "Selected crossing bank mismatch")
        print(f"Both cutoff criteria agree across all {TIERS} tested apertures")
    # Construct the verification sieve only after fixing the entire sequence.
    verify_decisions(cells, detected)


if __name__ == "__main__":
    main()
