# Space colonization in three dimensions

Each of 14 observed zeta-zero ordinates supplies a root. Each root selects
five primes. A pair of distinct roots choosing the same prime counts as
one **collision** at that prime. These shared selections shape the growth.

Each wire connects a parent to its child. Points mark the roots, and
colored buds mark the terminal nodes. Each bud records which prime
targets drove its final growth step. Larger buds carry more weight.
Follow an edge toward a root to see colors merge at every fork.

The targets guide growth invisibly. A target can attract a root or
its descendants only if that root selected its prime. The same rule
governs capture.
The drawing has no visible labels or controls. Its background matches
the [logo](../../../generator/assets/mark.webp) in light mode
(`#ffffff`) and dark mode (`#1e1e1e`).

## Explore the model

From the repository root, after [setup](../../README.md#first-time-setup),
run `npm --prefix source/web run dev` and open the address Vite prints.
For a portable copy, run `npm --prefix source/web run export:colonization`
and open `source/web/.colonization/Space-Colonization.html` directly in
a browser. The file embeds the renderer, spectral prefix, styles, logo
and dependency licenses.

| Action | Pointer | Keyboard with the drawing focused |
| --- | --- | --- |
| Orbit | Drag | Arrow keys |
| Zoom | Scroll | Plus or minus |
| Pause or resume | Hold a drag to suspend automatic motion | Space |
| Replay from the roots | Double-click | R |

The [camera](camera.js) opens 74% of the way through the recorded
generations. The remaining growth takes 12 seconds of animation time.
Rotation continues after growth ends. Replay rewinds for 1.5 seconds,
then shows the whole trace over 12 seconds. Damped motion smooths
changes in orbit and zoom. With reduced motion enabled the drawing opens
fully grown, holds still and responds directly to camera input.

## From zero ordinates to roots and prime targets

1. The [build](../../vite.config.mjs) embeds the first 42 bytes of
   `freq-00.bin`. The [decoder](../domain/spectral-prefix.js) accumulates
   14 packed differences and expresses each resulting height as an exact
   decimal string at the bank's precision.
2. For each height `h`, [selection](../k-theory/selection.js) ranks the primes
   through 97 by `−cos(h log p)` at 15 significant digits. The first five
   each contribute one copy of their closed point to the
   [additive class](../k-theory/README.md). Across all frames, the sum
   of multiplicities is 70.
3. The [field](field.js) places each root at `(0, y, 0)`. It maps the
   lowest ordinate to `y = −1` and the highest to `y = −0.75`. Linear
   interpolation preserves their relative spacing. Each descendant
   inherits its root's selections.
4. The field partitions the unit ball into azimuthal sectors in prime
   order. For cumulative multiplicity `m`, the angular boundary is `m / 70`
   of a turn and the cumulative target count is `floor(3800 × m / 70)`.
   The angle is independent of rounding the sample count. Radical
   inverses in bases 2, 3 and 5 distribute the 3,800 targets through
   their assigned sectors.

## How collisions affect growth

Let $S_p$ be the set of roots that selected $p$. Its size $m_p$ is the
coefficient of $[\mathbb F_p]$ in the total K₀ class. There are
$m_p(m_p-1)/2$ unordered pairs of distinct roots at that prime. Summing
over primes gives **76 collisions** for this prefix. A pair sharing
more than one prime contributes once at each shared prime.

A target votes at its nearest eligible node within 0.30 units. Its
weight includes one base contribution and one for each of the other
$m_p-1$ roots that selected the same prime. If $s_p$ is the mean score
over those $m_p$ selections, the weight is $m_p(1+s_p)$. This determines
the target's influence relative to other targets voting at the same node.
Each growth step spans 0.032 units. An eligible node captures a target
within 0.05 units, including the boundary.

For example, numbering ordinates from one, roots 1, 7, 10 and 13 select
the prime 2. Its sector receives 217 targets. These four roots give
six unordered pairs, and each target in the sector votes with weight
$4(1+s_2)$. A node descended from any other root can pass within the
capture radius and leave the target active.

The total class supplies multiplicities. The frame records preserve
which roots made each selection and the associated scores. The spatial
layout is a choice of this presentation. Changing it leaves the class
and its support in Spec ℤ intact.

## Read a bud and trace its color

The midpoint of a prime's angular sector determines its hue. The
[color calculation](signals.js) converts it to a linear RGB vector $c_p$
whose channels sum to one. For each terminal node $v$, use the targets
$T_v$ that voted to create it. Each target $t$ supplies the color of
its prime $p(t)$ and the same weight $w_t$ it used to steer growth.

$$
W_v=\sum_{t\in T_v} w_t,\qquad
C_v=\sum_{t\in T_v} w_t c_{p(t)}.
$$

At a fixed magnification, the bud's area is proportional to $W_v$.
Doubling the weight multiplies its diameter by $\sqrt{2}$. If several
primes contributed, the bud carries their combined color.

Visit the nodes in reverse birth order. A single child passes its
color straight through. At a fork, the edge toward the root carries
the sum of the color vectors from all the children. Each terminal
vote contributes once along that path. Only the display step normalizes
the accumulated channels for contrast against the current background.

## Supply a different point cloud

The [solver](model.js) accepts arbitrary Cartesian positions and multiple
roots. It has no dependency on Three.js, a spectral bank, or a browser.

```js
import { createColony } from './model.js';

const colony = createColony({
  roots: [[0, 0, 0]],
  attractors: [
    { position: [0, 0.3, 0] },
    { position: [0.3, 0.5, -0.1], weight: 0.8 },
    { position: [-0.2, 0.6, 0.2], weight: 1.2 },
  ],
  influence: 0.5,
  step: 0.04,
  kill: 0.06,
  inertia: 0.2,
  maxSteps: 64,
  maxNodes: 256,
});
while (!colony.done) colony.advance();
```

Each generation assigns every active target within the influence radius
to its nearest eligible node. Supply `eligible` on a target to restrict
it to a list of zero-based root indices. Omitting it admits every root.
An empty list admits none. Equal distances favor the older node index.

A node averages the unit directions of its assigned targets by positive
weight, adds optional inertia along its incoming tangent and a bias
vector, then takes one fixed step along that result. All parents vote
before any child enters the next generation. The kill radius includes
its boundary. A spatial grid updates nearest distances only where a new
node can improve them. This works because existing nodes never move.

Read `nodes` in birth order. Each node holds its position, parent index
and birth generation. A parent index of −1 denotes a root. `active` uses
the input order, and `remaining` counts unresolved targets. The stopping
reason distinguishes complete capture, a stall, and either resource limit.

Supply `onGrowth(childIndex, voterIndices)` to record the input targets
that voted for each accepted child. A target can help create a child and
remain active after that step. Capture and voting are distinct events.

## Draw a recorded generation

[The trace](trace.js) runs the solver once. For a node at index `i`,
`trace.votes[i]` refers to the targets that drove its creation. Roots
have empty vote lists. The trace also records each node's birth and each
target's capture generation. Uncaptured targets retain an infinite capture
time. The last birth sets the end of the animation, even if the solver
takes another iteration to detect a stall.

For the current 42-byte prefix and default field, one of the 3,800 targets
is captured at generation zero. All 14 roots grow. The final birth occurs
in generation 76 and the solver detects a stall at iteration 77. The
drawing then contains 8,794 nodes, including the 14 roots, joined by
8,780 segments. Its 1,595 terminal buds represent all 25 selected primes.
Of those buds, 29 combine votes from multiple primes. The solver leaves
240 targets active. The last birth and the collision count happen to
share the number 76. They measure different things.

To reproduce the counts from `source/web/` after installing dependencies,
run the following command.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import { prefixState, treeField } from './src/colonization/field.js';
import { growthTrace } from './src/colonization/trace.js';
import { branchSignals } from './src/colonization/signals.js';

const bytes = readFileSync('public/spectrum/freq-00.bin').subarray(0, 42);
const field = treeField(prefixState(bytes));
const trace = growthTrace(field);
const buds = branchSignals(trace).flatMap(({ leaf }, i) =>
  leaf && i >= trace.roots ? [trace.votes[i].map(t => t.label)] : []);
console.log({
  roots: trace.roots, collisions: field.collisions,
  initialCaptures: trace.targets.filter(t => t.death === 0).length,
  nodes: trace.nodes.length, segments: trace.limbs.length,
  buds: buds.length, primes: new Set(buds.flat()).size,
  mixedBuds: buds.filter(labels => new Set(labels).size > 1).length,
  active: trace.remaining, lastBirth: trace.duration,
  iterations: trace.iteration, reason: trace.reason,
});
JS
```

`visibleAt(trace, time)` selects completed edges, the fraction of the
next generation to draw and the number of captured targets. During a
step, a child advances along the straight segment from its recorded
parent to its recorded endpoint. Easing at the ends of the step changes
only the speed along that line.

[Rendering](render.js) uses Three.js line segments for the edges and
points for the roots and terminal buds. Each edge already carries its
inherited color when it appears. A bud grows as the final segment
completes. Seeking restores the previous partial edges before
interpolating the new ones. The Canvas2D fallback projects the same
vertices through the same perspective camera.

## Replace or remove the view

The [entry](entry.js) passes the selected state to [presentColony](view.js).
Pass `{ stylesheet, field }` as its third argument to supply another
field function. The function receives the state and settings and returns
solver inputs. To select an entirely different presentation, change the
default target in [Vite](../../vite.config.mjs). The `shell` mode builds
a bare host in `.shell/` for verification.

`host.clear()` releases the scene, GPU resources, observers, scheduled
frames, input handlers and shadow stylesheet. The
[canvas lifetime](../components/canvas-stage.js) also handles resize
and cleanup for the optional helix. The logo and footer live outside
every view.

[Verification](../../test/README.md) · [K₀ and support](../k-theory/README.md)
