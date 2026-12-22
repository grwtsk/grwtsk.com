"""Verify the player's comparison windows offline using only the six frequency chunks.

Run python3 scripts/verify-day.py from source/web with Node, NumPy and FINUFFT.
This checks the spectral decisions and score duration, not browser scheduling
or the lower-precision windows selected at runtime. No answer files are read.
"""

import json
from pathlib import Path
import runpy
import subprocess
from types import SimpleNamespace

import numpy as np


HERE = Path(__file__).resolve().parent
spectrum = SimpleNamespace(**runpy.run_path(str(HERE / "verify-spectrum.py")))
require = spectrum.require


def playback():
    """Get the actual ranges and comparison heights used by the JS player."""
    program = """
      import { playbackRange, comparisonTier, finishAt, limit, dayTicks }
        from './src/chamber/score/predictor.js';
      import { checkpoints } from './src/chamber/score/apertures.js';
      const blocks = [];
      for (let x = 2; x <= finishAt; x += 256) {
        const { base, first, last, end } = playbackRange(x);
        if (base !== x || first !== Math.max(2, x - 160) ||
            last !== Math.min(finishAt, x + 255) || end !== Math.min(limit, x + 255 + 320))
          throw new Error('Invalid playback block at ' + x);
        for (let y = x + 1; y <= last; ++y) {
          const r = playbackRange(y);
          if (r.base !== base || r.first !== first || r.last !== last || r.end !== end)
            throw new Error('Inconsistent playback range at ' + y);
        }
        blocks.push([base, first, last, end, comparisonTier(end)]);
      }
      console.log(JSON.stringify({ blocks, checkpoints, finishAt, limit, dayTicks }));
    """
    data = json.loads(subprocess.check_output(
        ["node", "--input-type=module", "-e", program], cwd=HERE.parent
    ))
    require((data["finishAt"], data["limit"], data["dayTicks"]) ==
            (827_969, spectrum.LIMIT, 480_004), "Unexpected playback constants")
    return data["blocks"], data["checkpoints"]


def ranges(blocks):
    """Compute each (cell, tier) only once. Keep overlaps across different tiers."""
    merged = []
    for _, first, _, end, tier in blocks:
        if merged and merged[-1][2] == tier and first <= merged[-1][1] + 1:
            merged[-1] = (merged[-1][0], end, tier)
        else:
            merged.append((first, end, tier))
    return merged


def main():
    blocks, checkpoints = playback()
    groups = ranges(blocks)
    print(f"{len(blocks):,} blocks, {len(groups)} comparison ranges", flush=True)
    ordinates = spectrum.read_ordinates()
    detected = np.zeros(blocks[-1][3] + 1, dtype=bool)
    previous_end = 1
    overlap = 0
    closest = (np.inf, None, None)
    for first, end, tier in groups:
        require(first <= previous_end + 1 and end > previous_end, "Gap in comparison coverage")
        height, count = checkpoints[tier]
        require(np.searchsorted(ordinates, height) == count, f"Invalid count at tier {tier}")
        cells = np.arange(first, end + 1)
        scores = spectrum.evaluate(ordinates[:count], cells, height)
        require(np.isfinite(scores).all(), f"Nonfinite scores at tier {tier}")
        margin = np.abs(scores - 2 / 3)
        i = margin.argmin()
        closest = min(closest, (margin[i], cells[i], tier))
        passes = scores > 2 / 3
        shared = previous_end - first + 1
        mismatches = cells[:shared][passes[:shared] != detected[first:previous_end + 1]]
        require(not mismatches.size, f"Conflicting overlap decisions at {mismatches[:10]}")
        overlap += shared
        detected[first:end + 1] = passes
        previous_end = end
    print(f"{overlap:,} cross-tier overlap decisions agree")
    print(f"Minimum threshold margin {closest[0]:.12g} at {closest[1]:,}, tier {closest[2]}")
    require(closest[0] > 0, "Comparison score exactly on the threshold")

    # Use only the core of each block for playback. Its lookbehind and
    # lookahead must include the two crossings needed across a boundary.
    parts = []
    for base, first, last, end, _ in blocks:
        points = np.flatnonzero(detected[first:end + 1]) + first
        require(base == 2 or points[0] < base, f"Missing previous crossing at {base}")
        require(points[-1] > last, f"Missing following crossing at {last}")
        parts.append(points[(points >= base) & (points <= last)])
    day = np.concatenate(parts)
    require(day[0] == 2 and day[-1] == blocks[-1][2], "Incorrect endpoint")
    require(spectrum.verify_day(day).size == day.size, "Extra crossings after the day")
    # Generate an independent sieve only after the spectral sequence is fixed.
    cells = np.arange(2, previous_end + 1)
    spectrum.verify_decisions(cells, detected[cells])


if __name__ == "__main__":
    main()
