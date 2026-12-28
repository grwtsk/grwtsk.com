# K-theory and the spectrum of ℤ

The [model](source/web/src/k-theory/README.md) starts with integer multiplicities
at prime ideals. Its support determines a closed set in Spec ℤ. The same
state can be restricted to an open set, inspected at a prime or projected
into a presentation.

[Spec Z: the prime spectrum of the ring of integers](https://grwtsk.com/spec-z-the-prime-spectrum-of-the-ring-of-integers/)
is the permanent destination of [the homepage](https://grwtsk.com/).
Each prime has its own address. For example, [the point (23)](https://grwtsk.com/spec-z-the-prime-spectrum-of-the-ring-of-integers/23/)
emphasizes the buds that sound 23. Each of the 1,890 terminal buds also
has its own [prime derived from its collision history](source/web/src/colonization/README.md#prime-identity-of-a-bud).
For example, [52374441367](https://grwtsk.com/spec-z-the-prime-spectrum-of-the-ring-of-integers/52374441367/)
opens facing a single tip. The [index](https://grwtsk.com/bud-primes.json)
lists all addresses and rest positions. Opening a point is silent and leaves shared memory unchanged.

The homepage projects this state into a [three-dimensional wire drawing](source/web/src/colonization/README.md).
The [numerical generator](source/web/src/colonization/README.md#generating-the-ordinates)
uses multiplicative prime terms and analytic continuation to approximate
six million positive zeta-zero heights. The stored catalogue and GUE spacing
benchmark enter only the tests. The generated heights determine a [common prime range](source/web/src/colonization/README.md#the-prime-range).
For every height, find two primes whose positive contributions straddle
the phase peak both here and at another height. The first prime range
that covers every height has 58 primes through 271. With these primes,
expand a closed arc around the
half-turn until it contains a phase on each side. All primes in the
arc participate. The observed sizes range from 2 to 23. Two distinct
zeros selecting the same prime collide there. When the same pair of
zeros shares two primes, it links those primes.

The [zero phases](source/web/src/colonization/README.md#how-the-zeros-drive-the-vortex)
locate the branch starts on a transparent circle through the center of
the volume. The mean direction of the zeros selecting each prime rotates
its [all-prime mark](source/web/src/colonization/README.md#angular-distribution-of-the-roots).
The signed motion from each zero to the next sets the speed along the
helix. The 58 transparent roots turn together once every 282.5
active seconds. All 3,306 targets resolve in 45 generations.

The 58 trees form one visible network. A [shared-zero connection](source/web/src/colonization/README.md#connections-between-trees)
joins the two branches that reach the reciprocal targets of a prime pair.
All 1,653 pairs connect. Stronger collisions draw clearer curves. Open a
[source prime](https://grwtsk.com/spec-z-the-prime-spectrum-of-the-ring-of-integers/23/)
to emphasize its 57 connections. Playing a bud highlights any connections
that meet it.

The three lowest positive modes of the [collision graph Laplacian](source/web/src/colonization/README.md#spatial-distribution-from-the-collision-laplacian)
give the axes. Each bud takes its position from the directed votes along
its path. Interior joints sit at the mean of their tree neighbors when at rest.

The branches are one CSS pixel wide. Opacity increases from 13% to 87%
with accumulated collision weight. A bud's volume is proportional to
the weight of the targets that drove its final step. The display converts
the additive RGB mixture to greyscale at rest.

**Move the mouse across the buds to play the upright piano.** Each
bud sounds once as you enter it. You can also click or tap a bud.
If the browser blocks sound, click once to enable it. The zeros that
selected the bud's source primes give it one combined piano note.
Their frequencies fold onto the 88 keys. Collision weights determine
how much each prime contributes to the sound. The bud's color comes
from the underlying collision counts and fades as the notes end.
The sound of the piano drives the fluid even with the microphone off.

**Play a bud to start a continuing piano response.** The
[predictor](source/web/src/colonization/README.md#predict-the-next-prime)
learns which primes you play together and how long you wait between
gestures. The predicted bud lights up before the note sounds. Each
piano sound follows its bud in three dimensions. The forecast pushes
on its bud, and the resulting motion affects both the next choice and
its timing. Stronger collision links hold a pattern longer. Viscosity
and relative motion between buds and fluid determine how fast it fades.
Play again to redirect it. Space stops the loop. On the live site,
everyone teaches the [same predictor](source/web/src/colonization/README.md#collective-memory).
Each player's own sequence contributes prime transitions and timing.
When everyone leaves, the fluid settles and the patterns fade.
The piano stays silent until you play a bud.

The vortex supplies the helical background flow. Manual orbit and
bud reactions perturb it through an incompressible Navier–Stokes solver.
A bud's collision-weighted volume determines its mass. The fluid and
each bud exchange equal and opposite drag impulses. The branches flex
between the moving buds and the roots on the circle.

The camera stays at 3.6× magnification. Drag with a mouse or finger
to orbit. A faster flick carries the view farther after release. The
arrow keys use the same acceleration and braking. The visible buds'
inertia and viscous drag determine how quickly the turn slows. Both axes allow
full turns. Press Space to pause. Double-click the background or press R to replay growth.

Press **M** or tap the footer logo to let ambient sound vibrate the
fluid. Repeat to switch it off. Microphone use requires permission.
The browser analyzes the full microphone spectrum locally and sends
no audio. Each bud responds most strongly at a frequency set by its
collision-weighted volume. Larger buds resonate lower. Pausing or
hiding the page stops capture.

Only the original logo and its fixed footer persist across presentations.
The arithmetic model can also run without a browser.

## Where to work

| Goal | Start here |
| --- | --- |
| Change the arithmetic or inspect an example | [K₀, support, restrictions and local coefficients](source/web/src/k-theory/README.md) |
| Mount or clear a presentation | [Mounting and teardown](source/web/src/README.md) |
| Change the wire drawing, target field or camera | [Space colonization](source/web/src/colonization/README.md) |
| Inspect the piano and optional helix source | [Spectral data, geometry and timing](source/web/src/chamber/README.md) |
| Change packed state or the WebAssembly projector | [Affine kernel](source/affine/README.md) |
| Inspect state over stdio, play through Logic or export MIDI | [Local tools](source/web/monitor/README.md) |
| Trace build and data boundaries | [Source map](source/README.md) |
| Run tests or check a release | [Verification](source/web/test/README.md) and [deployment](source/web/README.md#publish-and-verify) |

## Local development

After [toolchain setup](source/web/README.md#first-time-setup), run these
commands from the repository root.

```sh
npm --prefix source/web ci
npm --prefix source/web test
npm --prefix source/web run dev
```

The server uses one HTML shell for all points. Only `source/web/dist/` is deployed as static
content. The build computes the spectrum and sends the browser
a compact set of growth inputs. The piano loads samples on demand.
The raw heights, reference bank and optional helix stay outside the public bundle. The
[local monitor](source/web/monitor/README.md) builds separately.
A passing build checks the source. Verify the served revision separately.

## Correspondence

The [offline records](source/data/README.md) and the
[communications service](source/communications/README.md) are independent
of the public presentation. Keep the original letter and slug stable.
Record [sends](source/data/README.md#2-record-a-send) and
[responses](source/data/README.md#3-record-a-response) only after they happen.
Review [public records](source/data/README.md#4-attach-a-public-record)
before committing. Repository history may expose unpublished material.

[Software license](LICENSE) · [Writing review and operations](source/communications/README.md) · [Workflows](.github/workflows/README.md)
