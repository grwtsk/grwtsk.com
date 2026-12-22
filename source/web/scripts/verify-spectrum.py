"""Optional, read-only check of the chamber's published spectral data.

Run from source/web with Python 3 and NumPy + FINUFFT installed:
    python3 scripts/verify-spectrum.py
    python3 scripts/verify-spectrum.py --cutoffs

Tested with NumPy 2.3.5 and FINUFFT 2.6.0. The calculation uses the six
frequency chunks directly. It recomputes every full-aperture score before
reading scores.bin, then checks the resulting decisions against a sieve.
The second command also verifies the cutoff at all 70 tested apertures.
Neither check certifies the roots or proves minimality over individual zeros.
"""

import argparse
from math import isqrt
from pathlib import Path

import finufft
import numpy as np


BANK = Path(__file__).resolve().parents[1] / "public" / "spectrum"
LIMIT = 830_000
BATCH = 250_000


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
    require(np.all(cuts < 70), "Cutoff outside the 70 tested apertures")
    difference = np.max(np.abs(signal - scores[cells] / 24_000))
    print(f"Maximum absolute score difference {difference:.12g}")
    # Allow half a quantization step plus numerical transform error.
    require(difference < 0.000023, "Score exceeds quantization tolerance")
    require(np.array_equal(detected, scores[cells] > 16_000), "Score decisions differ")
    return cuts


def verify_cutoffs(ordinates, height, cells, detected, cuts):
    """Stop following each cell on its first disagreement with the full sum."""
    for tier in range(1, 70):
        aperture = height * 1.17 ** -tier
        block = ordinates[:np.searchsorted(ordinates, aperture)]
        signal = evaluate(block, cells, aperture)
        agrees = (signal > 2 / 3) == detected
        misses = cells[agrees != (cuts[cells] >= tier)]
        require(not misses.size, f"Cutoff mismatches at tier {tier} for {misses[:10]}")
        cells = cells[agrees]
        detected = detected[agrees]
        if tier % 10 == 0:
            print(f"Checked through tier {tier}", flush=True)
        if not cells.size:
            break
    print("All cutoff indices agree with the 70 tested apertures")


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
                        help="also recompute the lower apertures to verify cuts.bin")
    options = parser.parse_args()
    ordinates = read_ordinates()
    height = ordinates[-1] + 0.15
    cells = np.arange(2, LIMIT + 1)
    signal = evaluate(ordinates, cells, height, progress=True)
    detected = signal > 2 / 3
    points = cells[detected]
    cuts = verify_score(cells, signal, detected)
    verify_day(points)
    if options.cutoffs:
        verify_cutoffs(ordinates, height, cells, detected, cuts)
    # Construct the verification sieve only after fixing the entire sequence.
    verify_decisions(cells, detected)


if __name__ == "__main__":
    main()
