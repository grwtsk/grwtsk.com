# Space colonization in three dimensions

All six million stored zeta-zero ordinates contribute to the drawing.
Each ordinate selects five primes. A pair of distinct zeros choosing
the same prime counts as one **collision** at that prime. These
collisions determine where growth starts, where it goes and how
strongly each target attracts a branch.

Each cubic Bézier curve connects a parent to its child. Points mark
the retained surface roots. Grey buds mark terminal nodes. Each bud records which prime
targets drove its final growth step. Area reflects the strength of those
votes. Each fork adds the raw RGB counts of its children. The display
uses the luminance of the mixture to draw the tree in greyscale.

The targets guide growth invisibly. Each target has a source prime.
Only a root whose selections include that prime, or one of its
descendants, can receive the target's vote or capture it.

The drawing has no visible labels or controls. Its background matches
the [logo](../../../generator/assets/mark.webp) in light mode
(`#ffffff`) and dark mode (`#1e1e1e`).

## Explore the model

From the repository root, after [setup](../../README.md#first-time-setup),
run `npm --prefix source/web run dev` and open the address Vite prints.
For a portable copy, run `npm --prefix source/web run export:colonization`
and open `source/web/.colonization/Space-Colonization.html` directly in
a browser. The file embeds the renderer, growth inputs, styles, logo
and dependency licenses.

| Action | Pointer | Keyboard with the drawing focused |
| --- | --- | --- |
| Orbit | Drag | Arrow keys |
| Pause or resume | Hold a drag to suspend automatic motion | Space |
| Replay from the roots | Double-click | R |

The [camera](camera.js) holds a centered 3.6× close-up, including
during orbit, resize and replay. The edges of the tree extend beyond
the frame. The view opens 74% of the way through the recorded
generations. The remaining growth takes 12 seconds of animation time.
Rotation continues after growth ends. Replay rewinds for 1.5 seconds,
then shows the whole trace over 12 seconds. Damped motion smooths
the orbit. With reduced motion enabled the drawing opens
fully grown, holds still and responds directly to camera input.

## From zero ordinates to roots and prime targets

1. The [build script](../../scripts/compile-colony.mjs) reads `freq-00.bin` through
   `freq-05.bin` as one stream. The [decoder](bank.js) accumulates
   positive unsigned 24-bit differences in little-endian order, each in
   units of $2^{-19}$. The [bank notes](../chamber/README.md#numerical-score)
   describe the source table and the numerically reconstructed ordinates.
2. For each height $h$, `selectBank` ranks all 168 primes through 1,000
   by $-\cos(h\log p)$. It compares distances from half turns, resolving
   close comparisons with decimal arithmetic. The five highest scores
   supply five [closed points](../k-theory/README.md). After selection,
   the spatial model uses only the incidence of zeros and primes.
   Heights and scores have no further role in positioning or weighting.

There are **30 million selections** in total. Let $P_i$ denote the
primes selected by zero $i$, and let $S_p$ be the set of zeros that
selected $p$. Its size $m_p$ is the coefficient of $[\mathbb F_p]$ in
the total K₀ class. The number of unordered pairs of distinct zeros
selecting $p$ is $M_p=\binom{m_p}{2}$. Each pair contributes once at
each shared prime. Across all 168 primes, this gives
**2,679,165,916,128 collisions**.

The [small reference field](../../test/colonization-field.test.mjs)
uses the first 14 ordinates and primes through 97 to check the model
independently.

## How shared selections determine RGB

The [collision counts](collisions.js) use all six million rows before
the compiler projects the roots. For each pair of distinct zeros
$i<j$, form their common selection $I_{ij}=P_i\cap P_j$. For every
$p\in I_{ij}$, add one to exactly one category of that prime.

| Count | What the pair shared | Count across all primes |
| --- | --- | ---: |
| $R_p$ | Only $p$ | 2,429,328,678,287 |
| $G_p$ | $p$ and exactly one other prime | 242,988,786,316 |
| $B_p$ | $p$ and at least two other primes | 6,848,451,525 |

Writing $[A]$ for 1 when $A$ holds and 0 otherwise gives

$$
C_p=(R_p,G_p,B_p)=
\sum_{\substack{i<j\\p\in I_{ij}}}
\left([|I_{ij}|=1], [|I_{ij}|=2], [|I_{ij}|\ge 3]\right).
$$

Thus $R_p+G_p+B_p=\binom{m_p}{2}$. For example, a pair sharing exactly
2 and 5 increments both $G_2$ and $G_5$. The compiled
prime data and each target's `color` store these raw counts as
`[r, g, b]`.

### Count shared subsets at full scale

The small reference field uses `collisionColors` to compare pairs
directly. For the full bank, `bankCollisions` counts subsets of the five
primes in each row. Let $n(S)$ be the number of rows that contain $S$.
For $k=1,\ldots,5$, define

$$
M_k(p)=\sum_{\substack{S\ni p\\ |S|=k}}\binom{n(S)}{2}.
$$

A pair sharing $p$ and $t$ other primes contributes $\binom{t}{k-1}$
times to $M_k(p)$. Binomial inversion separates the three cases.
With the argument $p$ implicit,

$$
\begin{aligned}
R &= M_1-M_2+M_3-M_4+M_5,\\
G &= M_2-2M_3+3M_4-4M_5,\\
B &= M_1-R-G.
\end{aligned}
$$

For sizes one through four, each new occurrence of a subset forms a
pair with every previous occurrence in its counter table. For size
five, the compiler packs each sorted row into a 40-bit code. It sorts
the codes and counts pairs in each run of identical rows.

## How collisions affect growth

### Directed targets

For distinct primes $p,q$, count pairs of zeros that selected both.

$$
W_{pq}=\binom{|S_p\cap S_q|}{2}.
$$

Whenever $W_{pq}>0$, [collisionTargets](space.js) creates both $p\to q$ and
$q\to p$ with weight $W_{pq}$. The six-million-row bank produces
**14,028 unordered prime pairs and 28,056 directed targets**.
A target $p\to q$ carries the label and collision counts of $p$. Its root
needs to include $p$ among its selections. The partner $q$ affects
the target's weight and position.

The horizontal coordinates compare the shares for exactly two and at
least three primes. The vertical coordinate measures the overlap of
the two collision sets.

$$
a_{pq}=\left(
\frac{G_p}{M_p}-\frac{G_q}{M_q},\quad
\frac{W_{pq}}{M_p+M_q-W_{pq}},\quad
\frac{B_p}{M_p}-\frac{B_q}{M_q}
\right).
$$

If $M_p>0$ but $p$ has no partner with a positive shared count, give
it one target at raw $(0,0,0)$ with weight $M_p$. A prime with
$M_p=0$ contributes no target.

For each axis, subtract the mean over the targets and divide by the
population standard deviation. Set a constant axis to zero. For the
resulting vector $v$, the target position is $v/\sqrt{1+\lVert v\rVert^2}$
inside the unit ball. Reversing a pair mirrors the $x$ and $z$ coordinates
and preserves $y$. The construction uses no ordering of the prime labels.

### Root levels and eligibility

Each zero has a collision level $\ell_i=\sum_{p\in P_i}M_p$ and a
vertical coordinate $y_i$ on the unit sphere. Compute the minimum $a$,
mean $\mu$ and maximum $b$ over all six million rows before combining
coincident levels. Normalize each side of the mean separately.

$$
t_i=\begin{cases}
(\ell_i-\mu)/(\mu-a) & \ell_i<\mu,\\
0 & \ell_i=\mu,\\
(\ell_i-\mu)/(b-\mu) & \ell_i>\mu.
\end{cases}
$$

The two halves generally have different lengths in collision units.
To center the mean of the positions as well, [sourceAxis](space.js)
computes a correction that vanishes at both poles and at the mean.

$$
g(t)=|t|(1-|t|),\qquad
c=\frac{\sum_i t_i}{\sum_i g(t_i)},\qquad
y_i=t_i-c\,g(t_i).
$$

Here $c$ is about $-0.560102$. The map preserves order and sends
$a,\mu,b$ to $-1,0,1$. The sum of the corrected heights vanishes.
For other banks, if the denominator is zero or $|c|\ge 1$, use $c=0$
to preserve the three anchors and ordering. A single level sits at zero.

The longitude advances by the golden angle per unit of collision
mass. Put $\tau=(3-\sqrt{5})/2$, $\theta_i=2\pi\{\tau(\ell_i-a)\}$
and $u_i=(\cos\theta_i,\sin\theta_i)$. Braces denote fractional part.
The radius of the corresponding parallel is $r_i=\sqrt{1-y_i^2}$.
To center both horizontal coordinates, solve for the weighted geometric
median $o$ of the directions.

$$
\sum_i r_i\frac{u_i-o}{\lVert u_i-o\rVert}=0,\qquad
(x_i,z_i)=r_i\frac{u_i-o}{\lVert u_i-o\rVert}.
$$

The full population has centroid zero and each root has radius one.
The poles have $x=z=0$. Both height and longitude depend on collision
mass, so changing prime labels or row order leaves positions unchanged.
If a small fixture cannot balance, the original directions remain.
A constant level has no preferred direction and collapses to the origin.

Zeros at the same level share a root and pool their selected primes.
For each directed target the [compiler](compile.js) searches the sorted
levels eligible for its source prime. The closest surface root to a
nonzero target is also closest to its unit direction. The search starts
at the latitude of that direction and scans both ways until the vertical
gap alone exceeds the best chord length. Equal distances favor the lower
level. A losing root cannot win later because the original winner stays
fixed and new nodes can only reduce the minimum distance.

The browser retains the winning levels and both poles. The centering
calculation includes all six million rows before this reduction.

The [build](../../vite.config.mjs) embeds `.generated/colony.json` in the drawing.
The [browser](field.js) reconstructs each level from five one-byte
column indices and the per-prime collision counts. It reads the 37
levels with multiple distinct selections from a separate table. The
14,028 shared counts use ten bits each after subtracting their common
minimum.

The influence radius is 2, the diameter of the ball. Every target can
reach its nearest eligible root from the start. Each solver chord spans 0.05
units and the capture radius is 0.075.

### When the mean step is blocked

A group of targets can pull in different directions while their weighted
mean repeats a step that the parent already took. If a whole generation
produces no new node, the collision field enables `splitOnStall`. Each
parent with several votes tries a step toward each distinct direction
among its own voters. Coincident proposals at that parent carry their
votes together. A voter can contribute to only one such branch in that
generation. Once growth resumes, the usual weighted means apply again.

For a voter at distance $d>0.075$, a step on its own ray reduces the
distance to $d-0.05$. The endpoint must still be unoccupied. The same eligibility
and capture tests apply to the new node. No extra roots, target positions
or random directions enter the calculation.

## Read a bud and trace its color

Let $T_v$ be the targets that voted to create a terminal node $v$.
Each target $t$ contributes its growth weight $w_t$ to bud size and its
prime's [collision counts](signals.js) directly to the sum.

$$
W_v=\sum_{t\in T_v}w_t,\qquad
C_v=\sum_{t\in T_v}C_{p(t)}.
$$

A missing, null or all-zero vector contributes no counts. The area scale
divides the bud's growth weight by `weightUnit`, the mean target weight.
At fixed magnification, doubling the growth weight multiplies the
diameter by $\sqrt{2}$.

Visit the nodes in reverse birth order. A single child passes its
counts straight through. At a fork, sum the children's integer vectors
component by component. Each terminal vote contributes once along its path
to its root. These sums remain raw integers throughout the tree.

### Branch width and opacity

An edge carries its child's weight. At a fork the child weights add,
so each branch carries the collision weight of all terminal votes
above it. Let $W_{\min}$ and $W_{\max}$ be the smallest and largest
edge weights across the complete trace. For an edge of weight $W$,

$$
u=\frac{W-W_{\min}}{W_{\max}-W_{\min}},\qquad
\text{width in CSS pixels}=1+3u,\qquad
\alpha=0.13+0.74u.
$$

If all weights coincide, use $u=0.5$. Both endpoints of each edge
have the same width and opacity. These values stay fixed during growth,
replay, orbit and theme changes. Roots and buds stay opaque.
Overlapping lines can appear denser as they blend.

### Make small differences visible

Single-prime overlaps account for about 90.7% of all counts. To make
small differences visible, stretch each channel separately after mixing.
Divide the accumulated RGB counts by their sum. For each channel, map
the smallest and largest shares over all primes with positive counts
to 0 and 1. Clamp roundoff to that interval and leave constant shares
unchanged. These three scales stay fixed through growth and replay.

For the resulting linear RGB values $(r,g,b)$, compute luminance

$$
Y=0.2126r+0.7152g+0.0722b.
$$

On charcoal the display intensity is $0.18+0.82Y$. On white it is
$0.24-(0.24-F)Y$, where $F$ is the linear intensity of `#1e1e1e`.
All three displayed channels receive this same intensity. A node with
no counts uses the contrasting logo ink. The conversion affects neither
the original counts nor the geometry or bud sizes.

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
its boundary. Only new nodes can improve nearest distances. The solver
groups targets that share an eligibility list and uses a spatial grid
for unrestricted targets.

Read `nodes` in birth order. Each node holds its position, parent index
and birth generation. A parent index of −1 denotes a root. `active` uses
the input order, and `remaining` counts unresolved targets. The stopping
reason distinguishes complete capture, a stall, and either resource limit.
The general solver defaults to `splitOnStall: false`. Even with splitting
enabled, targets with no eligible parent or with every permitted endpoint
occupied can remain active.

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

The surface projection retains 24,268 root levels. Of these, 21,760
grow branches. The roots directly capture 2,720 targets. At generation
20, 83 targets remain. The next six generations leave 83, 83, 82, 12,
2 and finally zero.

The complete trace contains 86,303 curves, 433 forks and 22,249 buds.
All 168 primes reach terminal buds and 93 buds combine multiple primes.
The run ends with `exhausted` at generation 26 with 110,571 nodes,
within the limits of 320 generations and 160,000 nodes.

After running `npm --prefix source/web run generate` at the repository
root, reproduce the counts from `source/web/`.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
import { treeField } from './src/colonization/field.js';
import { growthTrace } from './src/colonization/trace.js';
import { branchSignals } from './src/colonization/signals.js';

const state = JSON.parse(readFileSync('.generated/colony.json', 'utf8'));
const field = treeField(state);
const trace = growthTrace(field);
const buds = branchSignals(trace).flatMap(({ leaf }, i) =>
  leaf && i >= trace.roots ? [trace.votes[i].map(t => t.label)] : []);
console.log({
  ordinates: state.ordinates, selections: state.ordinates * state.count,
  selectedPrimes: state.primes.length, targets: field.attractors.length,
  roots: trace.roots, collisions: field.collisions,
  growingRoots: new Set(trace.nodes.map(n => n.parent)
    .filter(i => i >= 0 && i < trace.roots)).size,
  initialCaptures: trace.targets.filter(t => t.death === 0).length,
  nodes: trace.nodes.length, segments: trace.limbs.length,
  buds: buds.length, primesAtBuds: new Set(buds.flat()).size,
  mixedBuds: buds.filter(labels => new Set(labels).size > 1).length,
  active: trace.remaining, lastBirth: trace.duration,
  iterations: trace.iteration, reason: trace.reason,
});
JS
```

`visibleAt(trace, time)` selects completed edges, the fraction of the
next generation to draw and the number of captured targets. The solver fixes the
positions and the capture clock before interpolation.

### Fibonacci joints

Each surface root starts with an inward unit tangent. For each child,
bisect the parent's tangent and the unit direction of the new chord.
An exact reversal uses the chord direction. A joint at depth $d$ has
tangent $T_d$, solver step $s$ and handle vector

$$
H_d=\frac{s}{2}\frac{F_{d+1}}{F_{d+2}}T_d,\qquad F_1=F_2=1.
$$

The ratios start at $1,1/2,2/3,3/5,5/8$. Depth counts parent links,
including branches born after a stalled step. For an edge from $P$ to
$Q$, the cubic has controls $P,P+H_P,Q-H_Q,Q$. Both endpoints stay at
their collision coordinates. Every incident curve has derivative $3H$
at the joint, including at forks. Handle lengths follow the ratios.
The resulting arc lengths depend on the shape of each turn. The complete
control hull lies in the unit ball on the production bank. Later turns
can follow targets toward the surface after the initial inward step.

[Rendering](render.js) uses de Casteljau subdivision to reveal a growing
curve. The bud follows the exact tip. WebGL evaluates each cubic at six
parameter values and draws a strip perpendicular to its projected tangent.
Canvas 2D uses a screen cubic with matching projected endpoint derivatives.
The two renderers share widths, opacities, point positions and the camera.
Replay restores the previous partial curves before evaluating a new cut.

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
