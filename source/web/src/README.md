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
| [score-transport](components/score-transport.js) | Play, mute and seek by closed-point rank. Each bar shows the largest gap in a group of ranks |
| [layer-controls](components/layer-controls.js) | Toggle the modular orbits, zero locus, radial projection and pressure cutaway |

[createChamber](chamber/index.js) binds a single session. It accepts the
canvas, numerical banks, point labels, tick count and a frame callback.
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
decoding the frequency chunks and selecting closed points. The orbits
and zero locus share the score-derived closed points. The
Bézier surface additionally needs the frequency chunks and aperture indices.

## Browser state

Each stage and worker has its own instance of the [Rust evaluator](../../affine/README.md).
The stage selects the inspected cell or the current musical event. Its
21 pitch bands store the strongest contributing zero per pitch. Four more
bands hold horizontal position, vertical position, pressure and seek.
Across aperture changes Rust resizes the packed addresses and preserves
live input values. Worker previews cannot write those controls.

Reading `document.querySelector('locus-stage').inputState` after startup
returns a snapshot with the zero count, reserved input count, word width,
activity mask and a copy of the packed bytes. No labels are drawn.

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
| `cuts.bin` | One index per cell into [70 decreasing aperture heights](chamber/score/apertures.js) |

The prototype uses the first 2,001,052 ordinates from [Andrew Odlyzko's
zeros6 table](https://www-users.cse.umn.edu/~odlyzko/zeta_tables/zeros6.gz).
The rest were numerically reconstructed by sampling a Riemann–Siegel sum,
interpolating roots, reconciling the overlap and checking selected counts
and ordinates with FLINT. Individual root isolation is uncertified.

The [closed-point evaluator](../../affine/src/scheme.rs) selects the
lowest tested aperture that agrees at every larger checkpoint for the
cells through the next event. Individual zeros between checkpoints may
give smaller cutoffs. The [worker](chamber/score/spectral.worker.js) runs
the [Rust spectral scan](../../affine/src/spectral.rs) over
the six million terms for upcoming events in blocks of 8,192 and yields
after 32 blocks. A late scan can fall back to sampled chord energy.
The 3D view samples up to 640 knots. It uses the full cached integer signal
for the automatic profile and a sampled preview for hand-edited profiles.

The first gap takes one tick. Later gaps $g$ take $1+g/2$ ticks. The
default tick is $86{,}400/480{,}004$ seconds. Successive timing offsets
cancel and the last returns to zero. From 2 the score reaches 827,969
after 66,021 transitions and stops. Pausing, changing tempo or hiding the
tab changes wall-clock duration.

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
keeps the prototype's versioned local storage key, `prime-cursor.chamber.v9`.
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
and aperture decisions, and verifies primality only after spectral selection.

[reach]: https://github.com/grwtsk/math/blob/c7cd4eb97d7e59c39b77504cf7f3168d8d093f47/GRWTSK/OrderLatticesOrderedAlgebraicStructures/OrderedSets/DependencySpace/Reachability/Reachability.lean
[alex]: https://github.com/grwtsk/math/blob/c7cd4eb97d7e59c39b77504cf7f3168d8d093f47/GRWTSK/OrderLatticesOrderedAlgebraicStructures/OrderedSets/DependencySpace/Alexandrov/Alexandrov.lean
[count]: https://github.com/grwtsk/math/blob/c7cd4eb97d7e59c39b77504cf7f3168d8d093f47/GRWTSK/OrderLatticesOrderedAlgebraicStructures/OrderedSets/DependencySpace/Cardinality/Cardinality.lean
