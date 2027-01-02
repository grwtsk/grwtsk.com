# K-theory and the spectrum of ℤ

The [model](source/web/src/k-theory/README.md) starts with integer multiplicities
at prime ideals. Its support determines a closed set in Spec ℤ. The same
state can be restricted to an open set, inspected at a prime or projected
into a presentation.

[Spec Z: the prime spectrum of the ring of integers](https://grwtsk.com/spec-z-the-prime-spectrum-of-the-ring-of-integers/)
is the permanent destination of [the homepage](https://grwtsk.com/).
Each prime has its own address. For example, [the point (23)](https://grwtsk.com/spec-z-the-prime-spectrum-of-the-ring-of-integers/23/)
emphasizes the buds of the tree rooted at 23. Each of the 1,890 terminal buds also
has its own [prime derived from its collision history](source/web/src/colonization/README.md#prime-identity-of-a-bud).
For example, [52374441367](https://grwtsk.com/spec-z-the-prime-spectrum-of-the-ring-of-integers/52374441367/)
opens facing a single tip. The [index](https://grwtsk.com/bud-primes.json)
lists all addresses and rest positions. Opening a point is silent and leaves shared memory unchanged.

The homepage projects this state into a [three-dimensional wire drawing](source/web/src/colonization/README.md).
The [numerical generator](source/web/src/colonization/README.md#generating-the-ordinates)
uses multiplicative prime terms and analytic continuation to approximate
six million positive zeta-zero heights. The stored catalogue and the limiting GUE spacing
law serve as independent checks. The generated heights determine a [common prime range](source/web/src/colonization/README.md#the-prime-range).
For every height, find two primes whose positive contributions straddle
the phase peak both here and at another height. The first prime range
that covers every height has 58 primes through 271. With these primes,
expand a closed arc around the
half-turn until it contains a phase on each side. All primes in the
arc participate. The observed sizes range from 2 to 23. Two distinct
zeros selecting the same prime collide there. When the same pair of
zeros shares two primes, it links those primes.

The translucent red [sphere](source/web/src/colonization/README.md#from-the-shadow-to-the-tree)
represents the generic point $(0)$ in Spec ℤ. Each of the 58 red points
marks a selected closed point $(p)$ and has zero physical volume.
The [phases of the zeros](source/web/src/colonization/README.md#how-the-zeros-drive-the-vortex)
that select each prime place its branch start. Phase concentration sets
the initial latitude and the mean phase rotates the
[all-prime mark](source/web/src/colonization/README.md#angular-distribution-of-the-roots).
The [rotational flow on the sphere](source/web/src/colonization/README.md#vortex-time-and-spherical-motion)
carries the points in both latitude and longitude. The red sphere stays
centered on the canvas through automatic and manual zoom. Its full silhouette
occupies $1/\varphi$ (about 61.8034%) of the viewport area before clipping.
All 3,306 targets resolve in 45 generations.

The 58 trees form one visible network. A red [shared-zero connection](source/web/src/colonization/README.md#connections-between-trees)
joins the two branches that reach the reciprocal targets of a prime pair.
All 1,653 pairs connect. Grey branches link each bud to its local
neighborhood. Stronger collisions draw clearer curves. Open a
[source prime](https://grwtsk.com/spec-z-the-prime-spectrum-of-the-ring-of-integers/23/)
to emphasize its 57 connections. Each bud casts a steady glow
on nearby buds and branches. Moving a bud through the center sends light toward the
root and across its connections. The [phases of the shared zeros](source/web/src/colonization/README.md#light-from-shared-zeros)
determine the positions, brightness and widths of the peaks along each
connection. Each peak becomes a Three.js point light as the glow reaches it.

The three lowest positive modes of the [collision graph Laplacian](source/web/src/colonization/README.md#spatial-distribution-from-the-collision-laplacian)
give the axes. Each bud takes its position from the directed votes along
its path. Interior joints sit at the mean of their tree neighbors when at rest.

Red and grey lines stay equally thin as the camera zooms. Each line is
at most half a CSS pixel and at most one physical pixel wide.
Both colors start at half their base opacity and fade further as the
camera pulls back. Buds stay opaque. A bud's volume is proportional to
the weight of the targets that drove its final step. Buds appear in shades
of grey determined by the underlying RGB mixture. The drawing is
silent and stays sharp at every depth.

**Buds brighten as they cross the center.** The blue
[contact circle](source/web/src/colonization/README.md#contact-circle)
is the silhouette of the focal sphere centered on the canvas. Both
spheres have 13% opacity. The focal sphere's radius in 3D
equals the zero sphere's radius divided by the square root of two.
When the bud leaves, the extra light fades back to its steady glow.
Drag or use the arrow keys to turn the camera.

Direct pointer hits on buds and arrow presses teach the
[local predictor](source/web/src/colonization/README.md#predict-the-next-prime).
A prediction highlights a bud touching the circle without pushing it.
Neither crossings nor predictions teach the model. Learned patterns
stay in the browser.

**Gravity drives accretion.** The cloud starts in its original 3D shape.
The prime phases and the signed current of the zeros set the buds'
[initial angular momentum](source/web/src/colonization/README.md#initial-angular-momentum).
The fluid starts at rest. The buds fall freely under their
[mutual gravity](source/web/src/colonization/mutual-gravity.js).
Nearby buds can exchange angular momentum with the rest of the cloud.
When two buds meet, their [contact](source/web/src/colonization/accretion.js)
slows the approach while preserving tangential motion. The branches
follow the buds without pulling them back. A rotating disk forms as
the cloud loses energy and redistributes angular momentum. Its shape
and rotation continue to evolve without a motor.

Each pair of shared observations adds one
[mass quantum](source/web/src/colonization/README.md#gravity-from-the-buds)
to a growing bud. Its mass sets its inertia and gravitational pull.
The gravity calculation smooths close encounters using the bud radius
and the distance viscosity spreads momentum in one relaxation time.
An incompressible Navier–Stokes solver moves the fluid on the resulting
curved spatial slices. The fluid and each bud exchange opposite drag
impulses. The branches flex between the moving buds and the roots.
Each bud has a [local curvature response](source/web/src/colonization/README.md#a-local-response-for-each-bud).
Its terminal connections select the shared zeros. Their relative phases
set the strength of the bud's contribution and their spacings set its
timing. The combined weak field steers the fluid, bends light and
changes its brightness.

The camera follows the buds' center of mass. By default it fits every
bud in view, including those that escape the disk. Scroll with two fingers
or pinch on a trackpad to take over zoom. The camera keeps following the
center at your chosen zoom until you press **0** to resume automatic zoom.
Each bud keeps its on-screen size as the camera moves. Its diameter still reflects its mass
and growth. Press with one finger or the primary mouse button to pause
motion, then drag to orbit. A faster
flick carries the view farther after release. Hold an arrow key or
slide and hold two fingers to turn the camera at a constant speed.
Shift or a third finger reverses the turn. Releasing the arrows stops
the turn immediately. Steering leaves the cloud's shape, radius and
physical motion unchanged.

The [frame controller](source/web/src/colonization/README.md#frame-pacing)
estimates the medium's light speed from browser refresh intervals and
sustainable rendering throughput. An embedded WebAssembly module skips
early frames before drawing. The visible buds' inertia and the reference
viscosity determine how quickly a pointer flick slows on release.
Both axes allow full turns. A four-finger tap or Space pauses the
simulation and preserves its momentum. Repeat to resume. Double-click
the drawing or press R to replay growth.

Only the original logo and its fixed footer persist across presentations.
The arithmetic model can also run without a browser.

## Where to work

| Goal | Start here |
| --- | --- |
| Change the arithmetic or inspect an example | [K₀, support, restrictions and local coefficients](source/web/src/k-theory/README.md) |
| Mount or clear a presentation | [Mounting and teardown](source/web/src/README.md) |
| Change the wire drawing, target field or camera | [Space colonization](source/web/src/colonization/README.md) |
| Inspect the optional helix and its sampled piano | [Spectral data, geometry and timing](source/web/src/chamber/README.md) |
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
compact growth, curvature and light data.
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
