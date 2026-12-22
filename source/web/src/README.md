# Zero Locus

The [Rust template](../../generator/templates/homepage.html) mounts one
`<zero-locus-app>` on the homepage. [main.js](main.js) registers native
custom elements. One canvas holds the full drawing. The centered logo
is a native button with an accessible Play or Pause label.
See the [controls](../README.md#controls).

## Components

| Element | Responsibility |
| --- | --- |
| [zero-locus-app](components/zero-locus-app.js) | Load the requested dependencies, own the score, route commands and dispose the host |
| [locus-stage](components/locus-stage.js) | Create a chamber for one canvas and release it on disconnect |

[createChamber](chamber/index.js) binds a single session. It accepts the
canvas, numerical banks, point labels, tick count and a frame callback.
The logo uses the same playback command as the space bar. Each
session owns its simulation state. Disposal aborts listeners, cancels
scheduled work, terminates the spectral worker and closes the audio context.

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
For example, on the labels 2, 3, 5, 7 the zero locus of 12 fills the nodes
2 and 3 and leaves 5 and 7 hollow. The counterpoint uses proper incidences
between the displayed sieve nodes and the intervening integer cells.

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

The [spectrum loader](domain/spectrum.js) expands the chamber request
to select its files. It recomputes readiness during the transfer. The logo
brightens as bytes arrive and becomes active on the first frame.
The [WebAssembly module](domain/affine.js) is a shared prerequisite for
decoding the frequency chunks and selecting closed points. The orbits
and zero locus share the score-derived closed points. The
Bézier surface additionally needs the frequency chunks and aperture indices.

## Browser state

Each stage and worker has its own instance of the [Rust evaluator](../../affine/README.md).
Readiness starts with the instantiated module. Closed points become ready
only after Rust validates the signed scores and both aperture tables and
constructs the point sequence. Decoding the six streams completes the
frequency dependency.

On a ready stage, the four built-in channels carry pointer X, pointer Y,
pressure and seek. The following example adds two adapter inputs. The
registered count includes the built-ins. Changing the count preserves
the surviving values. Six more bands follow the registered slots during
manual editing in the order `low, high, r1, h1, r2, h2`. Returning to
automatic mode releases them. The stage accepts 4–4,090 registered
inputs, leaving room for the handles within the kernel's 4,096 slots.

```js
const stage = document.querySelector('locus-stage')
stage.reserveInputs(6)
stage.setInput(4, 0.125)
const saved = structuredClone(stage.inputState)
stage.setInput(4, 0.875)
stage.restoreInputState(saved)
```

The snapshot contains the cursor, curve, input layout, control values,
eligible rank interval, logical address width and packed selection. The
`activity` array covers all bands in 32-bit words. `activeBands` exposes
the first word for existing clients. Use `null` to deactivate an adapter.
Restoring a stage pauses its transport and rebuilds the inspected window.
Live audio nodes, camera orientation and learned memory have separate
lifetimes. Input values remain local to the stage.

## Numerical score

The analytic zeros of the Riemann zeta function supply frequencies. The
closed points above index musical events. The detector computes a signed
Bézier-weighted cosine sum at $\log n$ and accepts values above $2/3$
after normalization. Reference primes enter only the independent checks.
The sieve chords and elliptic-curve comparison marks do not select the next event.

| Files in [public/spectrum](../public/spectrum/) | Encoding |
| --- | --- |
| `freq-00.bin` through `freq-05.bin` | Six million successive positive ordinate differences, little-endian unsigned 24-bit in units of $2^{-19}$. The cumulative sum continues across chunk boundaries |
| `scores.bin` | Signed 16-bit little-endian samples scaled by 24,000 for integer indices 0 through 830,000 |
| `cuts.bin` | Stable index per cell into [70 decreasing aperture heights](chamber/score/apertures.js) |
| `apertures.bin` | Two bytes per anchor, the narrowest successful tier and the first crossing distance measured there. A zero distance marks no crossing |

The prototype uses the first 2,001,052 ordinates from [Andrew Odlyzko's
zeros6 table](https://www-users.cse.umn.edu/~odlyzko/zeta_tables/zeros6.gz).
The rest were numerically reconstructed by sampling a Riemann–Siegel sum,
interpolating roots, reconciling the overlap and checking selected counts
and ordinates with FLINT. Individual root isolation is uncertified.

### Aperture selection and information cost

For an anchor $x$, let $y$ be the first cell above threshold in the full
signal. The [evaluator](../../affine/src/scheme.rs) keeps two measurements.

- The **minimum successful aperture** is the narrowest tested window with
  first crossing $y$. This drives the score. A failed trial does not end
  the search.
- The **minimum stable aperture** is the narrowest tested window for which
  this agreement also holds at every wider checkpoint. Its tier is the
  minimum stable index across cells $x+1$ through $y$.

After 97 the 204-zero window finds 101, the 166-zero window misses it and
the 14-zero window finds it again. On the day schedule 22,948 out of
66,021 transitions admit a smaller successful window. The median drops
from 914,749 to 545,241 ordinates. Intermediate untested windows may work.

**Answer identification** depends on the allowed observations. With only
independent yes/no queries at cells and no promise of a hit, identifying
a first hit at distance $g$ requires exactly $g$ answers. Omitting any
earlier negative allows an earlier hit. Omitting the positive allows a miss.
Testing in order achieves the bound. The evaluator records this conditional
count as `decisionCount`. The actual spectral decisions can be correlated.

A separate encoding model gives both parties the sorted dictionary of
distinct first crossings at one anchor over the 70 trials, including a
no-hit outcome when observed. With $m$ distinct outcomes, the minimum
fixed width to transmit any answer is $\lceil\log_2 m\rceil$. The
[verifier](../scripts/verify-spectrum.py) round-trips these indices and
counts 334,032 payload bits across the day, excluding the dictionaries,
anchors and framing. Neither model establishes an unrestricted minimum
for predicting a prime from spectral data alone.

### Computation and rendering

The browser recomputes small searches directly. The
[worker](chamber/score/spectral.worker.js) checks upcoming gaps in blocks
of 8,192 terms from the anchor and window alone. At its first crossing
it measures both the selected score and the six-million-term score.
The measured crossing table keeps navigation responsive during long
searches. The full signal supplies the independent reference for selecting
the window. Only the verification code consults a reference sieve.

The stage uses the [same Rust knots](../../affine/src/spectral.rs)
for the visible wave, sampled pitch energy and live ranks. At each
musical endpoint the scheduler uses the same knot selection, then
crossfades the voices while the surface moves between endpoints.
Windows of at most 640 ordinates are enumerated exactly once. Larger
ones use distinct pitch-stratified samples. In the interval from 58
to the final checkpoint at 61.41227936669114, ranks 13 and 14 are
the only inputs and the real component at 17 is approximately +0.216019.

The first gap takes one tick. Later gaps $g$ take $1+g/2$ ticks. The
default tick is $86{,}400/480{,}004$ seconds. Successive timing offsets
cancel and the last returns to zero. From 2 the score reaches 827,969
after 66,021 transitions and stops. Pausing, changing tempo or hiding the
tab changes wall-clock duration.

## Microphone input

[Microphone analysis](chamber/audio/microphone.js) starts on Play using
the browser permission prompt. Use localhost or HTTPS. Play starts the
analyser with the output closed. The microphone feeds only the analyser.
Pause, mute, tab hiding and disposal stop its tracks, including any
stream granted after the original request was cancelled.

The chamber requests a single audio track on a visible, top-level page
after a user gesture. It requires echo cancellation off and requests that
the browser also disable noise suppression and automatic gain control. If
the browser cannot confirm echo cancellation is off, the chamber stops
the stream and stays silent. Music reaches the
microphone acoustically. The player has no direct access to system audio.
Hardware and OS microphone processing can still affect the sound.

It uses a 4,096-sample FFT at up to 48 kHz and 8,192
samples at higher rates. It measures individual bins and also sums linear
power over the intervals bounded by 70, 250, 750, 2,200 and 8,000 Hz. The
logarithmic level spans −92 to −12 dB. A 60 ms envelope and a 240 ms
baseline estimate the trend. Each bin also keeps a one-second average.

Every 20 ms or more, the analyser predicts the normalized level in each
frequency bin 120 ms ahead. It compares that prediction once with the
fast envelope interpolated at the due time. Accuracy is one minus the
mean absolute error with a 0.5 second exponential time constant. Empty
endpoints do not earn accuracy. Scores expire after a second without a
comparison. Gaps over 160 ms discard pending comparisons and scores.

### Equalization by zero

The [equalizer](chamber/memory/zero-equalizer.js) uses the sampled active
zeros, up to 640 per window. It maps their heights linearly onto log
frequency from 70 to 8,000 Hz. Between two zeros, a bin contributes to both
neighbors with complementary triangular weights. Each zero takes its
strongest such contribution and interpolates between FFT bins when the
zeros are closer than the FFT resolution. It mixes 60% local detail with
40% support from the surrounding frequency band.

Each active point keeps its measured frequency, zero ordinate and
precision together. Angle follows the strongest live bin on a log scale.
Height follows the ordinate. The aperture width in cells is
`Δx = 2πx/H`, so a finer aperture gives a larger radial limit
`resolution = 1/(1 + Δx)`. The point covers a fraction of the available
radial distance given by its frequency's accuracy, initially one half
until the first comparison. For the strongest point in each pitch the
dashed segment shows the remaining distance to the limit. The spatial
voice follows the power-weighted center of that pitch's points in 3D.

Each occurrence keeps its original rank as the aperture changes. Its
state includes the 120 ms prediction `p` and a smoothed history `m` of
observed levels with a 1.2 second time constant. The bin average starts
a new rank's history. At most 4,096 recent ranks stay in session memory.
The term `a` is the learned modal power centered on 0.5, weighted by
forecast confidence and input level. It is zero before a motif recurs.
The gain rule is

```text
precision = resolution × (accuracy ?? 0.5)
contrast = 3 × (p − mean(p)) + 1.5 × (p − m) + a
gain = 2 ^ (1.6 × tanh(contrast × (0.5 + precision)))
```

This is a finite signed-height model of the Hilbert–Pólya operator.
For each occurrence the two diagonal entries of the height operator are
`+γ` and `−γ`. Both receive the same positive gain. The real cosine channel
represents this pair once. At fixed rank order and gains the filter is
bijective on the sampled coefficients. Divide by the saved gains to invert
it. The gain and its reciprocal are bounded by `2^1.6`. Sampling, measuring
a microphone spectrum and combining zeros into pitches each lose
information. The inverse applies only to the coefficient filter.

The wave, zero ticks, spatial positions and chord share this calculation.
For each pitch the amplitude ratio is the square root of equalized power
divided by original power, using the same phase weighting as the Rust
scan. The mixer normalizes the chord separately. [Anticipation](chamber/memory/anticipation.js)
projects the filtered modes to each scheduled onset and blends up to 45%
into a learned modal forecast. Already scheduled predictions stay fixed.
The detector, aperture choices and order of primes stay independent of
the microphone.

Playback requires a live measured bin with a positive forecast, positive
precision and nonzero weight on a sampled zero. With no such point, the
final gain after the limiter closes, including room reflections. The
transport cancels queued notes, holds its position and continues listening.
Memory alone cannot start it. Stopping capture clears the per-rank history.
Audio and microphone spectra stay out of the archive
and network. The existing browser memory can learn from the resulting
music and geometry.

## Feedback and memory

Three.js constructs the Bézier surface, vectors, camera and lathe.
[Projection](chamber/geometry/projection.js) emits canvas strokes and SVG.
[Pressure](chamber/geometry/pressure.js) drives the surface and three hoops,
which in turn change the spatial paths. This is a discrete acoustic model.
[Time shift](chamber/score/time-shift.js) uses the same signed distance in
prime gaps for ink and pitch. Past voices move toward red and lower pitches.
Future voices move toward blue and higher pitches.

The [audio worklet](chamber/audio/four-returns.worklet.js) scatters energy
across four delay lines and regulates each return. Its silent copies compare
candidate changes under the same excitation. [Motifs](chamber/memory/motifs.js)
learn from completed events. [Horizon](chamber/memory/horizon.js) compares
rehearsal forecasts with observed performance. The [archive](chamber/memory/archive.js)
uses version 10 records under the existing storage key `prime-cursor.chamber.v9`.
Records from versions 1–9 remain readable. The archive includes unfinished
echoes, recent motifs, the cooldown, a pending merge and the current and
target rest shapes. It resumes learned memory at a completed gap boundary.
Playback and silent rehearsal share the [tick and phase transition](chamber/score/timing.js),
including the final phase release. Live audio buffers and scheduler
reservations are recreated locally.
Storage belongs to the origin and browser profile. To carry memory from
a standalone file, export it with K and drop the JSON onto a fresh stage
before playing. The chamber does not upload this memory.

## Reproduce the checks

Run the [site tests](../test/README.md) for the browser, data and scheduling
checks. The optional [independent transform](../scripts/verify-spectrum.py)
uses Python 3, NumPy 2.3.5 and FINUFFT 2.6.0. From `source/web`, run

```sh
python3 scripts/verify-spectrum.py --cutoffs
```

It rebuilds the full signal from the six chunks, compares the signed samples
and both aperture decisions, and verifies primality only after spectral selection.
Use `--write-apertures` to regenerate `public/spectrum/apertures.bin` from
the same 70 trials.

[reach]: https://github.com/grwtsk/math/blob/c7cd4eb97d7e59c39b77504cf7f3168d8d093f47/GRWTSK/OrderLatticesOrderedAlgebraicStructures/OrderedSets/DependencySpace/Reachability/Reachability.lean
[alex]: https://github.com/grwtsk/math/blob/c7cd4eb97d7e59c39b77504cf7f3168d8d093f47/GRWTSK/OrderLatticesOrderedAlgebraicStructures/OrderedSets/DependencySpace/Alexandrov/Alexandrov.lean
[count]: https://github.com/grwtsk/math/blob/c7cd4eb97d7e59c39b77504cf7f3168d8d093f47/GRWTSK/OrderLatticesOrderedAlgebraicStructures/OrderedSets/DependencySpace/Cardinality/Cardinality.lean
