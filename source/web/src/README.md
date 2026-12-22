# Zero Locus

The [Rust template](../../generator/templates/homepage.html) mounts one
`<zero-locus-app>` on the homepage. [main.js](main.js) registers native
custom elements. The artwork has no visible copy. The controls use native
buttons and a range input with accessible names. See the [controls](../README.md#controls).

## Components

| Element | Responsibility |
| --- | --- |
| [zero-locus-app](components/zero-locus-app.js) | Load the requested dependencies, own the score, route commands and dispose the host |
| [locus-stage](components/locus-stage.js) | Draw the loading lattice, create a chamber for one canvas and release it on disconnect |
| [score-transport](components/score-transport.js) | Play, mute and seek by integer. The timeline draws the signed wave from the displayed knots |
| [layer-controls](components/layer-controls.js) | Toggle the modular orbits, zero locus, radial projection and pressure cutaway |

[createChamber](chamber/index.js) binds a single session. It accepts the
canvas, decoded spectrum, evaluator and a frame callback.
The UI issues commands and seeks without managing audio nodes. Each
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
to select its files. It recomputes readiness during the transfer. The four
families of loading ellipses darken as their dependencies become available.
The [WebAssembly module](domain/affine.js) is a shared prerequisite for
decoding the frequency chunks and selecting closed points. Only the six ordinate streams enter the live predictor.

## Browser state

The stage owns the [Rust evaluator](../../affine/README.md). Once decoding
finishes, a module worker receives a copy of the ordinates. Each request
sets an integer anchor and a horizon in score ticks. The stage marks an
unresolved seek with `aria-busy`. A later seek supersedes the earlier one.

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

Only the frequency chunks ship with the site. The remaining three files serve as offline verification fixtures.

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

The [predictor](chamber/score/predictor.js) first measures a comparison
window at 19 fractional bits. It takes the first available height at
least $\max(330,2\pi n)$ for the right edge $n$, capped by the bank.
It includes the previous crossing, the anchor and enough following
crossings to cover the requested duration. Seeking asks for one tick.
Playback requests about 1.8 seconds of events. The calculation expands
its spatial range until it covers that interval or reaches the scan limit.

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

### Computation and rendering

The [worker](chamber/score/spectral.worker.js) yields between blocks.
When unavailable, the same generator runs on the main thread. The
cursor interpolates in log time. Each displayed phase is $\gamma\log x$
modulo $2\pi$, with ordinate as height and Bézier weight setting radius.
The precision marks count fractional bits. Unmeasured cells stay hollow.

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
cancel and the last returns to zero. In the offline reference, from 2 the score reaches 827,969
after 66,021 transitions and stops. Pausing, changing tempo or waiting for a new measurement changes wall-clock duration.

## Feedback and memory

Three.js constructs the Bézier surface, vectors, camera and lathe.
[Projection](chamber/geometry/projection.js) emits canvas strokes and SVG.
With B enabled, [pressure](chamber/geometry/pressure.js) drives the surface and three hoops,
which in turn change the spatial paths. This is a discrete acoustic model.
[Time shift](chamber/score/time-shift.js) colors the ring by signed logarithmic distance in units of the active period. Past voices move toward red and lower pitches.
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
checks. The optional offline [independent transform](../scripts/verify-spectrum.py)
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
