# Zero Locus

The [Rust template](../../generator/templates/homepage.html) mounts one
`<zero-locus-app>` on the homepage. [main.js](main.js) registers native
custom elements. The artwork has no visible copy. The [app](components/zero-locus-app.js)
loads the spectrum and binds the logo to a single native play/pause button.
The [stage](components/locus-stage.js) mounts the canvas and its
[player](chamber/index.js). Disposal aborts listeners, cancels scheduled
work, terminates the workers and closes the audio context.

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
It also reports the local clock position, scheduled onset, elapsed audio
time, direct and wrapped voice counts, number of outside modes and an
88-element copy of the displayed key powers.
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

Only the six frequency chunks ship from this directory. The other files
provide offline verification and timing data for the build.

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

### Frequency clock

The [dial](chamber/polar.js) shows 24 hour marks, one local-time hand
and 88 piano levels. A0 starts at the top with C8 immediately to its
left. Its outer diameter is $\min(W,H)/\varphi$ for the canvas above the
fixed footer. Resize and orientation changes repaint the whole clock.
Reduced motion holds the bar lengths fixed and varies only their colors.

The dial starts as an empty clock while the spectrum downloads. The first
available chord previews the relative attack levels before Play enables
audio. During playback, the [transport](chamber/score/transport.js)
selects the event reaching the output device using the Web Audio output
timestamp when available. Prefetch never lights a future chord. In silent
tails the bars recede. Pause holds the last frame while the hand keeps time.

The [meter](chamber/meter.js) measures each decoded sample in 12.5 ms
windows, averaging squared values over its channels. At display time it
integrates each voice's scheduled playback-rate ramps from its actual
start offset and reads the energy at that position. It applies the squared
gain envelope and splits the resulting power between the two neighboring
key positions. This follows the notes' fundamentals, including fractional
pitches and bends. The meter sums voice power per key, without cross terms
between voices. A fixed decibel scale lets quiet tails fade naturally.

### Spectral contributions

The [detector worker](chamber/score/spectral.worker.js) returns the exact
packed bytes that passed replay. Each [frame worker](chamber/frame.worker.js)
decodes a block once. Every positive-weight rank contributes, including
coincident rounded ordinates. The aperture can select six million ranks.

For each crossing $p$, the [frame calculation](chamber/primitive.js)
uses $w=B(\gamma/H)$, initial phase $\theta=\gamma\log p+\pi$ and
contribution $A=17w(1+\cos\theta)/(\gamma f)$. The physical frequency
is $17\gamma$ Hz. The control frequency $f$ equals this until the top of
the window exceeds 4,400 Hz. Larger windows compress the logarithmic
range to 4,400 Hz with the first frequency fixed. The physical pitch
determines which of the following paths each rank enters.

- Frequencies from A0 (27.5 Hz) through C8 (about 4,186 Hz) each get
  a distinct [voice](chamber/voices.js). The supplied spectrum has 105
  ranks in this range. Their raw frequencies determine individual playback
  rates, even at unisons and between piano keys.
- Every outside rank contributes to both the circular pitch response
  and the [shared expression](chamber/expression.js). The latter uses
  phase, angular motion and the energy centroid of a Fourier sum to
  shape attack timing, tempo and a five-point pitch bend for the chord.
  The [nonuniform Fourier transform](chamber/additive.js) retains the
  continuous control frequencies. Its signal never goes to the speakers.

### Circular convolution and piano

The [pitch convolver](chamber/convolution.js) maps a frequency $F$ to
$12\log_2(F/27.5)$ modulo 88. A semitone above C8 lands on A0 and a
semitone below A0 lands on C8. Fractional positions split linearly across
adjacent bins. Each outside rank deposits $A^2$ in a power array and
$A\sin\theta$ in a signed array. Both arrays have 88 entries regardless
of the aperture size.

At each crossing, the response kernel keeps three quarters of its weight
at zero shift and distributes the other quarter according to the direct
chord's normalized contributions. With no direct contribution it is an
identity kernel. For each array $X$ it computes

$$
Y_j=\sum_{k=0}^{87} K_k X_{(j-k)\bmod 88}.
$$

Because the kernel sums to one, the total folded power is preserved.
Each occupied key contributes one piano voice at the square root of its
convolved power. Its signed response divided by that amplitude passes
through a hyperbolic tangent, modulating pitch by at most 15 cents in
addition to the shared bend. With a direct chord present the wrapped
voices use at most a quarter of the combined gain budget of 0.8.

The [sampler](chamber/piano.js) normalizes velocity to the strongest
contribution in each path. Three equal velocity bands select soft, medium
and strong recordings, with continuous gain within each band. All voices
share an onset. Each recording fades within its four-second slot. A
mid-chord join integrates the pitch curve to recover the recording offset.

All 23 [VSCO 2 CE upright piano](../public/piano/LICENSE.txt) roots load
alongside the frequency chunks. Four recordings decode at a time. The
32 kHz stereo buffers occupy about 67 MiB. On Play the transport waits up
to two seconds for the instrument. Any missing sample uses a quiet decaying
tone and the same pitch curve until another crossing.

The [source revision and license](../public/piano/LICENSE.txt) identify
the original recordings. To regenerate the MP3s from those WAVs, run
`python3 scripts/prepare-piano.py "/path/to/VSCO-2-CE/Keys/Upright Piano"`
from `source/web` with FFmpeg and libmp3lame installed. Deployment uses
the checked-in files.

### Timing and memory

The [transport](chamber/score/transport.js) anchors Web Audio to the
[browser's local time](chamber/score/time.js) on play and resume. Local
hours, minutes, seconds and milliseconds select a nominal block. Run
`node scripts/generate-clock.mjs` from `source/web` after a score change.
It derives one tick delta per block from the offline spectral reference.
The live detector still chooses the aperture and finds every crossing.

The first gap takes one tick and later gaps $g$ take $1+g/2$ ticks.
Each tick is $86{,}400/480{,}004$ seconds. The 66,021 gaps from 2 to
827,969 therefore occupy 24 hours of score time. A smoothed tempo change
moves each interior boundary by at most 15% of the shorter adjacent gap,
capped at 200 ms. The individual attack adds at most 18 ms either way.
A shift lengthens one interval and shortens the next by the same amount.
The first and final times stay fixed. Animation follows the same displaced
boundaries. The final interval ends at local midnight, when playback
continues at 2. A clock jump such as a daylight-saving transition, or a
device waking after sleep, causes the player to rejoin the local time.

The player checks the overlap of adjacent blocks before promoting the
prefetched successor. Up to eight frames queue within a six-second horizon.
On capable desktops a second frame worker can prepare one dense frame in
parallel. Without worker support the same computations run in short local
slices. If a frame takes longer than its interval, the transport uses the
measured delay to rejoin the clock at a reachable crossing. A slow device
may miss elapsed crossings. Pause fades the chord and holds its final levels.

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
