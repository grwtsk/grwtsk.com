"""Rebuild the CC0 upright with Python 3 and FFmpeg (libmp3lame).

Run python3 scripts/prepare-piano.py "/path/to/VSCO-2-CE/Keys/Upright Piano"
from source/web. The source revision and credits are in public/piano/LICENSE.txt.
"""

import argparse
from array import array
from pathlib import Path
import subprocess
import sys

RATE = 32_000
SECONDS = 4
FORMAT = "f32le" if sys.byteorder == "little" else "f32be"


def strike(source):
    # Remove subsonic offsets. Taper before the next slot, padding short treble
    # notes with silence. Keep left and right linked when matching levels.
    pcm = subprocess.check_output([
        "ffmpeg", "-v", "error", "-i", str(source), "-af",
        "highpass=f=16,aresample=32000,apad,atrim=end=4,afade=t=out:st=3.4:d=0.5",
        "-ac", "2", "-f", FORMAT, "-",
    ])
    samples = array("f", pcm)
    if len(samples) != 2 * RATE * SECONDS:
        raise ValueError(f"Unexpected note length in {source}")
    peak = max(map(abs, samples))
    rms = (sum(x * x for x in samples[:RATE]) / RATE) ** 0.5
    gain = min(0.70 / peak, 0.14 / rms)
    return array("f", (x * gain for x in samples)).tobytes()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    directory = parser.parse_args().source
    output = Path(__file__).resolve().parents[1] / "public" / "piano"
    output.mkdir(parents=True, exist_ok=True)
    # Only even indices are included in CE. MappingChart puts 044 at C8.
    for index in range(0, 45, 2):
        root = min(108, 21 + 2 * index)
        layers = [strike(directory / f"Player_dyn{layer}_rr1_{index:03}.wav")
                  for layer in (1, 2, 3)]
        subprocess.run([
            "ffmpeg", "-v", "error", "-y", "-f", FORMAT, "-ar", str(RATE),
            "-ac", "2", "-i", "-", "-map_metadata", "-1", "-c:a", "libmp3lame",
            "-b:a", "112k", str(output / f"{root}.mp3"),
        ], input=b"".join(layers), check=True)


if __name__ == "__main__":
    main()
