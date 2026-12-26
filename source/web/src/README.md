# Zero Locus

The [Rust template](../../generator/templates/homepage.html) mounts one
`<zero-locus-app>` on the homepage. [main.js](main.js) registers native
custom elements. The canvas draws the spectrum as pure geometry. The [app](components/zero-locus-app.js)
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

The automatic score needs zero external affine input slots. Pointer and
keyboard [controls](../README.md#controls) and the optional
[paired client](chamber/instrument.js) send commands to the same
transport. Only the local Play gesture opens the audio device.
Once a frame is available, the stage’s read-only `inputState` getter
reports the following diagnostics.

| Fields | Meaning |
| --- | --- |
| `inputCount`, `running` | Number of external inputs and playback state |
| `mode`, `turn`, `progress` | Automatic `day` or solo `step`, camera turn at onset and fraction of the interval drawn |
| `geometry` | Renderer, viewport size, travel, roll and projected marks with prime, rank, centered CSS coordinates, view depth and strength |
| `cursor`, `prime`, `next` | Log-interpolated day position or fixed solo prime, current crossing and next crossing |
| `height`, `count`, `bits`, `modes` | Aperture height, packed prefix length, fractional precision and count of ranks strictly inside the aperture |
| `seconds`, `when`, `elapsed` | Local seconds since midnight, scheduled Web Audio onset and elapsed time relative to that onset |
| `primes`, `voiceCount` | Ordered detections for the current chord and number of piano voices |
| `levels` | Copy of the 88 measured key powers, starting with A0 |
| `traceCount`, `traceBins` | Number of ranks included in the display (equal to `modes`) and number of logarithmic bands (2,048) |
| `outsideCount` | Number of ranks beyond the keyboard used for timing, tempo and pitch bends |

For the complete data, `document.querySelector('locus-stage').inputState`
provides `ordinates` (every contributing γ in packed order) and `trace`
(the band counts, powers and complex sums). Both return independent
copies on request.

Reading `ranks` explicitly materializes the contiguous zero-based rank
range of the contributing ordinates. Each voice separately carries its
own `prime` and keyboard `rank` (the residue modulo 88). Playback itself
never builds the diagnostic array.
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
and switches windows when the first chord from the new scan becomes
audible. If a scan is late and the queue has 2.5 seconds or less left,
the previous replay can supply up to 160 additional cells. Its remaining
160 cells still cover the chord and the next crossing. An onset always
uses a single aperture for both the display and the audio. The opening
block supplies the first chord after midnight.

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

### Three-dimensional helix

The [spine](chamber/helix.js) is a circular helix of unit radius. Its
parameter $t$ counts turns. The pitch is $1/\varphi$ for the golden
ratio $\varphi=(1+\sqrt5)/2$.

$$
H(t)=\left(\sin(2\pi t),-\cos(2\pi t),t/\varphi\right).
$$

A prime $q$ lies at $t=(q\bmod88)/88-1/2$ on the current turn.
Band $k$ of turn $j$ lies at $t=j+(k+1/2)/2048-1/2$. The
[spectral lines](chamber/polar.js) extend along the local normal and
binormal. The [WebGL2 renderer](chamber/scene.js) draws depth-tested
segments, then the selectable marks. The Canvas 2D fallback and pointer
hit testing use the same perspective projection.

The camera looks obliquely down the axis. For turn $N$ and progress $u$,
it travels one pitch per interval and rolls by $2\pi(N+u)/88$ modulo
$2\pi$. A point on the spine has relative axial position $d=t+1/2-u$
in turns. Promoting the next turn subtracts one from both $t$ and $u$,
preserving the view across the onset. The fade $\varphi^{-1.6|d|}$
treats past and future symmetrically. Reduced motion fixes the camera.

The projection divides by view-space depth. With $D=3.7/\varphi$ the
focal length is $D\min(W,H)/(2\varphi)$ in CSS pixels. Resizing the
canvas above the footer recomputes it with the same scale for both axes.

The first available frame previews relative attack levels before Play
enables audio. The [transport](chamber/score/transport.js) estimates what
has reached the speakers from Web Audio’s output timestamp, falling back
to the context time minus output latency. That position drives the camera,
markers and meter together. Scheduling a future note leaves the current
turn in place. Pause holds the last levels and position.

The [meter](chamber/meter.js) measures each decoded sample in 12.5 ms
windows, averaging squared values over its channels. At display time it
integrates each voice's scheduled playback-rate ramps from its actual
start offset and reads the energy at that position. It applies the squared
gain envelope to the key selected by each prime. A bend changes the
sample cursor without lighting an unselected key. The meter sums power
per key without cross terms between voices. A fixed decibel scale lets
quiet tails fade naturally.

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
range to 4,400 Hz with the first frequency fixed.

Every rank enters both the [trace](chamber/trace.js) and the circular
convolution at its physical frequency. The trace divides the interval
from the first frequency up to $17H$ into 2,048 equal logarithmic bands.
Each stores the number of ranks, power $\sum A^2$ and the real and
imaginary parts of $\sum A e^{i\theta}$. Coincident ranks contribute
separately, even when their phase vectors cancel. The display therefore
summarizes all selected ranks at a fixed resolution. Each occupied band
has a thin line whose outward length and color encode logarithmic power.
The phase of the complex sum sets its inward length and binormal
displacement. Rank count controls opacity. The center turn shows the
current spectrum. Up to two prior and two queued spectra flank it.

Frequencies below A0 (27.5 Hz) or above C8 (about 4,186 Hz) also enter
the [shared expression](chamber/expression.js). It uses phase, angular
motion and the energy centroid of a Fourier sum to shape attack timing,
tempo and a five-point pitch bend for the chord. The
[nonuniform Fourier transform](chamber/additive.js) retains continuous
control frequencies. Its signal never goes to the speakers.

### Prime selection, circular convolution and piano

At a crossing $p$, [primeSet](chamber/convolution.js) takes the detected
points $q$ in $[p-44,p+44)$ within the score from 2 through 827,969.
Each must have a replayed score $s_q>2/3$. This includes $p$ and gives
distinct residues $j=q\bmod 88$ even across the keyboard seam. Each
detection supplies a [voice](chamber/voices.js) at MIDI $21+j$, from A0
at residue 0 to C8 at residue 87. Its initial contribution is
$c_q=s_q\varphi^{-|q-p|/11}$.

The [pitch convolver](chamber/convolution.js) maps a frequency $F$ to
$12\log_2(F/27.5)$ modulo 88. A semitone above C8 lands on A0 and a
semitone below A0 lands on C8. Fractional positions split linearly across
adjacent bins. Every rank deposits $A^2$ in a power array and
$A\sin\theta$ in a signed array. Both arrays have 88 entries regardless
of the aperture size.

At each crossing, the response kernel keeps three quarters of its weight
at zero shift and distributes the other quarter among selected residues
in proportion to $c_q$. For each array $X$ it computes

$$
Y_j=\sum_{k=0}^{87} K_k X_{(j-k)\bmod 88}.
$$

The kernel sums to one, preserving total folded power. Only the selected
residues sound. At each one, let $a$ be the square root of the convolved
power, $m$ the signed response and $r$ the square root of the mean power
across the 88 bins. Multiply $c_q$ by

$$
1+0.2\frac{a-r}{a+r}+0.1\tanh(m/a).
$$

The last term is zero when $a=0$. With zero total power the multiplier
is one. This changes each contribution by at most 30% while preserving
the chord's pitches and shared bend.

The strongest contribution sets velocity one. Three equal velocity
bands select soft, medium and strong recordings, with continuous gain
proportional to contribution and a combined gain budget of 0.8. All
voices share an onset. Each recording fades within its four-second
slot. On a mid-chord join the [sampler](chamber/piano.js) integrates the
pitch curve to recover the recording offset.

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

### Solo selection and timing

A marker, Right Arrow or [MCP command](../README.md#pair-an-mcp-client)
requests a crossing from the same live detector. The transport copies
only the selected voice from the full spectral frame and sets its gain
to 0.48 times its velocity. The trace, bend and timing retain the full
aperture. Invalid selections leave playback unchanged.

A paused selection cues the note silently. During playback, a valid solo
replaces future day attacks once the audible chord and buffered attacks
finish. Each solo advances the view for the scheduled life of the sample,
then holds until the next cue. Queued steps play in order and wrap from
827,969 to 2. Escape or `follow_day` cancels pending solos and rejoins the
local score with the current play or pause setting.

### Day timing and memory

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
continues at 2. After a daylight-saving transition or a wake from
sleep, the player rejoins local time.

The player checks the overlap of adjacent blocks before promoting the
prefetched successor. Up to eight frames queue within a six-second horizon.
On capable desktops a second frame worker can prepare one dense frame in
parallel. Without worker support the same computations run in short local
slices. If a frame takes longer than its interval, the transport uses the
measured delay to rejoin the day at a reachable crossing. A slow device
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
