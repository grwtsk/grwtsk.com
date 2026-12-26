# Zero Locus

The [Rust template](../../generator/templates/homepage.html) mounts one
`<zero-locus-app>` on the homepage. [main.js](main.js) registers native
custom elements. The artwork has no visible copy. The [app](components/zero-locus-app.js)
loads the spectrum and binds the logo to a single native play/pause button.
The [stage](components/locus-stage.js) mounts the canvas and its
[player](chamber/index.js). Disposal aborts listeners, cancels scheduled
work, terminates both workers and closes the audio context.

## Two topologies

Write $C=\{(p): p\text{ prime}\}$ for the closed points of the affine
scheme $\operatorname{Spec}(\mathbb Z)$. The generic point $(0)$ has dense
closure in the whole scheme and is excluded from $C$. For each integer $n$,
the [zero locus and principal open](domain/zariski.js) restrict to

$$
V(n)\cap C = \{(p)\in C:p\mid n\}, \qquad
D(n)\cap C = C\setminus V(n).
$$

For nonzero $n$ the first set is finite. Every finite set of closed points
occurs by taking the product of its labels, with the empty product giving
$V(1)=\varnothing$. Also $V(0)\cap C=C$. Thus the Zariski topology on $C$
is cofinite. A finite viewport has the discrete subspace topology.
For example, among 2, 3, 5 and 7 the zero locus of 12 contains 2 and 3.

A different space organizes computation. [dependency-space.js](domain/dependency-space.js)
takes edges from consumers to prerequisites and follows the finite construction
in [Reachability][reach], [Alexandrov][alex] and [Cardinality][count].
For a set of requested nodes $A$ and available nodes $B$,

$$
\operatorname{expand}(A)\subseteq B
\quad\Longleftrightarrow\quad
A\subseteq\operatorname{ready}(B).
$$

Expansion includes each seed and all its reachable prerequisites exactly
once. Readiness removes every consumer reaching a missing node. Reverse
reachability gives adherence, and its intersection with forward reachability
gives the mutually reachable component of a node. Dependency-closed sets
are the Alexandrov opens. These JavaScript operations have [finite tests](../test/dependency-space.test.mjs),
including every directed relation on three nodes. The Lean theorems describe
the model. They do not certify this implementation.

The [spectrum loader](domain/spectrum.js) expands the player request
to select its files. It recomputes readiness during the transfer and
signals loading through the logo opacity and the host's accessible busy
state. The [WebAssembly module](domain/affine.js) decodes the six streams.

## Browser state

The stage reserves zero external input slots. There is no pointer,
pressure, microphone or seek input. The read-only `inputState` getter
reports the cursor, current and next prime, selected height, full prefix
count, fractional bits, number of contributing modes and input count.
Reading `ranks` explicitly materializes the contiguous zero-based rank
range. Playback itself never builds this diagnostic array.
The worker receives a copy of the ordinates and a block address. Prefetch leaves the audible selection unchanged.
The [Rust evaluator](../../affine/README.md) also supports optional input
slots for independent uses outside this player.

## Numerical score

The analytic zeros of the Riemann zeta function supply frequencies. The
closed points above index musical events. The detector computes a signed
Bézier-weighted cosine sum at $\log n$ and accepts values above $2/3$
after normalization. Reference primes enter only the independent checks.

Only the frequency chunks ship with the site. The remaining three files serve as offline verification fixtures.

| Files in [public/spectrum](../public/spectrum/) | Encoding |
| --- | --- |
| `freq-00.bin` through `freq-05.bin` | Six million successive positive ordinate differences, little-endian unsigned 24-bit in units of $2^{-19}$. The cumulative sum continues across chunk boundaries |
| `scores.bin` | Signed 16-bit little-endian samples scaled by 24,000 for integer indices 0 through 830,000 |
| `cuts.bin` | Stable index per cell into [70 decreasing aperture heights](chamber/score/apertures.js) |
| `apertures.bin` | Two bytes per anchor, the narrowest successful tier and the first crossing distance measured there. A zero distance marks no crossing |

The bank uses the first 2,001,052 ordinates from [Andrew Odlyzko's
zeros6 table](https://www-users.cse.umn.edu/~odlyzko/zeta_tables/zeros6.gz).
The rest were numerically reconstructed by sampling a Riemann–Siegel sum,
interpolating roots, reconciling the overlap and checking selected counts
and ordinates with FLINT. Individual root isolation is uncertified.

### Aperture selection and information cost

The [predictor](chamber/score/predictor.js) first measures a comparison
window at 19 fractional bits. It takes the first available height at
least $\max(330,2\pi n)$ for the right edge $n$, capped by the bank.
Each block owns 256 consecutive integer anchors, truncated at the score
endpoint. The worker measures another 160 cells on the left and 320 on
the right, within the bank's domain. This covers the moving 160-cell
view and the next crossing even across the longest observed gap of 114.
The player checks every classification shared by consecutive blocks
and switches windows when the first new anchor becomes audible.

Candidates use 6, 9, 13 or 19 fractional bits. Up to 8,192 ranks the
search tests all available heights through the comparison height. Above
that it takes every fourth checkpoint relative to the comparison.
For $N$ ordinates and precision $b$ the [encoding](chamber/score/ordinate-memory.js)
costs $11+N(5+b)$ bits before byte padding. The header identifies the
checkpoint and precision. Absolute ordinates are rounded before differencing.
The cost excludes the source bank, working arrays and cursor coordinates.

The cheapest tested candidate must reproduce every threshold decision
between the two ends, including intervening misses. The worker packs it,
decodes it and [recomputes](chamber/score/sweep.js) the events from that
payload. Large sums use local frequency bins with a direct evaluation
near the threshold. Agreement is empirical. Neither global minimality
nor primality follows from matching a finite comparison.

### One spectral frame for both outputs

The [detector worker](chamber/score/spectral.worker.js) returns the exact
packed bytes that passed replay. The [frame worker](chamber/frame.worker.js)
decodes them once per block. For each crossing $p$, [one loop](chamber/primitive.js)
sends every rank with positive Bézier weight to the image and sound.
Equal rounded positions contribute once per occurrence. An ordinate that
rounds to or past the strict cutoff has zero weight in all three calculations.
The aperture can include all six million source ranks.

The two outputs share $w=B(\gamma/H)$ and the initial phase $\phi=\gamma\log p+\pi$.
The half turn accounts for the negative cosine in the detector.

- The rim shows prime crossings in a moving interval of 160 integer cells.
  Positions are fixed modulo 160. Red marks the active point.
- An [arc](chamber/polar.js) spans $2\pi w$ and ends at the phase measured
  clockwise from the top. Up to 2,048 arcs, the canvas draws individual
  paths and each tip follows the shorter turn. Above that density, the
  worker accumulates every arc and tip in polar coordinates at both
  crossings. Between them the renderer blends the two images using the
  mean angular motion of each row. Overlapping marks share pixels.
  Reduced motion holds the first image until the next crossing.
- Each arc has a corresponding cosine partial. Its frequency is
  $f=17\gamma$ Hz for small windows. Above 4,400 Hz the mapping compresses
  the logarithmic range, keeping the first frequency fixed and mapping the
  aperture height to 4,400 Hz. Radius uses the same frequency scale.
- The initial phase is $\phi$ and the relative amplitude is
  $17w(1+\cos\phi)/(\gamma f)$. The player applies a common attack and
  release and normalizes the result to a peak of 0.32. This waveform
  is used only to control the piano. It never goes to the speakers.
- Hue expresses each amplitude relative to the current mean. For a mode
  of amplitude $A$ and frame mean $M$, the palette coordinate is $A/(A+M)$,
  ranging from violet through blue at the mean to turquoise at the strong end.
  Dense fields average contributions by ramp coverage for arcs and by
  occurrence count for tips. Empty pixels do not dilute the colors.

The [synthesizer](chamber/additive.js) sums complex amplitudes at their
continuous frequencies with a nonuniform Fourier transform. It retains
sub-bin offsets through polynomial moments, spreads the sums with a
Kaiser–Bessel kernel and compensates for the kernel after the inverse FFT.
The frequency grid sets numerical precision. Its size depends on the gap
duration and imposes no limit on the number of partials.

### Upright piano

Every partial with amplitude $A$ also contributes to the piano pitch.
In the same pass, the worker sums $A\sin\phi$ and $A^2$. Dividing
the first sum by the square root of the second gives a signed displacement
$d$ relative to the energy of the aperture. Zero energy gives zero displacement.
The strike is on the nearest MIDI key to $64.5 + 43.5\tanh(d/2)$.
Only this acoustic layer uses the keyboard grid. The full continuous
frequency sum and the polar image retain every contributing rank.

The [sampler](chamber/piano.js) uses Simon Dalzell's [VSCO 2 CE upright
piano](../public/piano/LICENSE.txt). Gaps up to 4 select the soft strike,
6 through 12 the medium strike and larger gaps the strong strike. Each
of the 23 stereo files holds three four-second slots. Playback shifts the
nearest root by at most two semitones before applying a pitch bend.
The recording fades within its slot. Long gaps can include a silent tail.

[Expression](chamber/expression.js) uses the phase and angular motion
of each frequency the keyboard cannot reproduce exactly. Before frequency
compression, modes outside A0–C8 contribute their full amplitude to that
calculation. Inside, the scale runs from zero at an exact semitone to one
halfway between keys. The whole aperture also determines the continuous
strike pitch and the time centroid of the spectral energy. Every note
has five pitch targets, from an initial bend of up to 22 cents to the
unbent key. Web Audio interpolates playback rate between these points.
Resuming integrates the elapsed segments of this curve to recover both
the recording offset and the instantaneous pitch.

The browser fetches four opening recordings alongside the spectrum and
requests the other 19 on first play. It decodes four files at a time.
The 32 kHz stereo buffers occupy about 67 MiB.
The transport waits up to two seconds for the instrument, then uses
available recordings at future boundaries. If a recording is missing,
a quiet decaying tone follows the same pitch curve until the next
crossing. Each crossing schedules only one source.

The [source revision and license](../public/piano/LICENSE.txt) identify
the original recordings. To regenerate the MP3s from those WAVs, run
`python3 scripts/prepare-piano.py "/path/to/VSCO-2-CE/Keys/Upright Piano"`
from `source/web` with FFmpeg and libmp3lame installed. Deployment uses
the checked-in files.

### Timing and memory

The [transport](chamber/score/transport.js) uses the Web Audio clock.
The first gap takes one tick and later gaps $g$ take $1+g/2$ ticks.
Each tick is $86{,}400/480{,}004$ seconds. The 66,021 gaps from 2 to
827,969 therefore occupy 24 hours of score time. A smoothed tempo change
moves each interior boundary by at most 15% of the shorter adjacent gap,
capped at 200 ms. The individual attack adds at most 18 ms either way.
A shift lengthens one interval and shortens the next by the same amount.
The first and final times stay fixed. Animation follows the same displaced
boundaries. Playback stops on the last crossing. The next explicit play
starts at 2.

The player prepares one successor block while its predecessor plays.
It checks the complete overlap before accepting a successor and changes
the displayed aperture when that block becomes audible. A second worker
prepares the image and PCM for up to eight queued events, requesting a
successor when the queue has at most six seconds left. If either worker
is unavailable, the same computation runs locally in chunks. Pausing preserves the current
offset, fading the output before the audio device goes idle. Hiding the
page pauses it. If a block or frame is late, the player waits at the boundary.

## Reproduce the checks

Run the [site tests](../test/README.md) for the browser, data and scheduling
checks. The optional offline [independent transform](../scripts/verify-spectrum.py)
uses Python 3, NumPy 2.3.5 and FINUFFT 2.6.0. From `source/web`, run

```sh
python3 scripts/verify-spectrum.py --cutoffs
```

[verify-day.py](../scripts/verify-day.py) independently recomputes the
19-bit comparison ranges from the six chunks, checks overlaps, then
compares the decisions with a sieve. Run it with the same dependencies
and Node available.

```sh
python3 scripts/verify-day.py
```

The first script checks the offline reference and both aperture decisions.
Use `--write-apertures` to regenerate `public/spectrum/apertures.bin` from
the same 70 trials.

[reach]: https://github.com/grwtsk/math/blob/c7cd4eb97d7e59c39b77504cf7f3168d8d093f47/GRWTSK/OrderLatticesOrderedAlgebraicStructures/OrderedSets/DependencySpace/Reachability/Reachability.lean
[alex]: https://github.com/grwtsk/math/blob/c7cd4eb97d7e59c39b77504cf7f3168d8d093f47/GRWTSK/OrderLatticesOrderedAlgebraicStructures/OrderedSets/DependencySpace/Alexandrov/Alexandrov.lean
[count]: https://github.com/grwtsk/math/blob/c7cd4eb97d7e59c39b77504cf7f3168d8d093f47/GRWTSK/OrderLatticesOrderedAlgebraicStructures/OrderedSets/DependencySpace/Cardinality/Cardinality.lean
