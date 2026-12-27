# Space colonization in three dimensions

All six million stored zeta-zero ordinates contribute to the drawing.
Each root selects five primes. A pair of distinct roots choosing the
same prime counts as one **collision** at that prime. These shared
selections shape the growth.

Each wire connects a parent to its child. Points mark the participating
roots. Colored buds mark terminal nodes. Each bud records which prime
targets drove its final growth step. Area reflects the strength of those
votes. Color shows differences in how often pairs of zeros shared one,
two or more primes. A fixed scale for each channel makes small differences
visible. The raw counts add at every fork on the way back to the roots.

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
a browser. The file embeds the renderer, growth inputs, styles, logo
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

1. The [build script](../../scripts/compile-colony.mjs) reads `freq-00.bin` through
   `freq-05.bin` as one stream. The [decoder](bank.js) accumulates
   positive unsigned 24-bit differences in little-endian order, each in
   units of $2^{-19}$. The [bank notes](../chamber/README.md#numerical-score)
   describe the source table and the numerically reconstructed ordinates.
2. For each height $h$, `selectBank` ranks all 168 primes through 1,000
   by $-\cos(h\log p)$. It compares distances from half turns, resolving
   close comparisons with decimal arithmetic. The five highest scores
   supply five [closed points](../k-theory/README.md). The selector keeps
   the full row, integer counts and compensated score sums. There are
   **30 million selections** in total.
3. The [field](field.js) places every root on the vertical axis, mapping
   the smallest ordinate to $y=-1$ and the largest to $y=-0.75$ by linear
   interpolation. Each descendant inherits its root's five selections.
4. The field divides a unit ball into azimuthal sectors in prime order.
   With $N=15{,}200$ targets and cumulative multiplicity $m$, the boundary is
   $m/30{,}000{,}000$ of a turn. The cumulative target quota is the
   integer part of $Nm/30{,}000{,}000$. Radical inverses in bases 2, 3
   and 5 distribute the targets through their sectors.

### Which roots reach the browser

For a target $(x,y,z)$, every root at $(0,y_i,0)$ shares the same
$x^2+z^2$ term in the squared distance. The [compiler](compile.js)
uses binary search to locate the target's height. It checks the nearest
eligible root on each side, favoring the earlier ordinate on a tie.
It retains the winner only if its distance is at most 0.30.

A root that loses every comparison cannot win a target later. The closer
root stays fixed, and any target outside the influence radius stays out
of range of that root. Eligible descendants can still reach such targets.

The [build](../../vite.config.mjs) embeds the resulting
`.generated/colony.json` in the drawing. It contains 303 roots in rank
order, each with its original index, height and five primes. Sector sizes,
weights and collision counts use the totals from all six million roots.
Changing the target budget requires a new projection.

The [small reference field](../../test/colonization-field.test.mjs)
uses the first 14 ordinates and primes through 97 to check the model
independently.

## How collisions affect growth

Let $S_p$ be the set of roots that selected $p$. Its size $m_p$ is the
coefficient of $[\mathbb F_p]$ in the total K₀ class. There are
$m_p(m_p-1)/2$ unordered pairs of distinct roots at that prime. A pair
sharing more than one prime contributes once at each shared prime.
Summing across the 168 primes gives **2,679,165,916,128 collisions**.

A target votes at its nearest eligible node within 0.30 units. Its
weight includes one base contribution and one for each of the other
$m_p-1$ roots that selected the same prime. If $s_p$ is the mean score
over those $m_p$ selections, the weight is $m_p(1+s_p)$. This determines
the target's influence relative to other targets voting at the same node.
Each growth step spans 0.032 units. An eligible node captures a target
within 0.05 units, including the boundary.

## How shared selections determine RGB

The [collision counts](collisions.js) use all six million rows before
the compiler projects the roots. Let $P_i$ be the five primes selected
by zero $i$. For each pair of distinct zeros $i<j$, form their common
selection $I_{ij}=P_i\cap P_j$. For every $p\in I_{ij}$, add one to
exactly one channel of that prime.

| Channel | What the pair shared | Count across all primes |
| --- | --- | ---: |
| Red | Only $p$ | 2,429,328,678,287 |
| Green | $p$ and exactly one other prime | 242,988,786,316 |
| Blue | $p$ and at least two other primes | 6,848,451,525 |

Writing $[A]$ for 1 when $A$ holds and 0 otherwise gives

$$
C_p=(R_p,G_p,B_p)=
\sum_{\substack{i<j\\p\in I_{ij}}}
\left([|I_{ij}|=1], [|I_{ij}|=2], [|I_{ij}|\ge 3]\right).
$$

Thus $R_p+G_p+B_p=\binom{m_p}{2}$. For example, a pair sharing exactly
2 and 5 adds one green count to each of those primes. The fourth
column of each `primes` row in `colony.json` and the corresponding
`target.color` store the raw integer array `[r, g, b]`.

### Count shared subsets at full scale

The small reference field uses `collisionColors` to compare pairs
directly. For the full bank, `bankColors` counts subsets of the five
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

## Read a bud and trace its color

Let $T_v$ be the targets that voted to create a terminal node $v$.
Each target $t$ contributes its growth weight $w_t$ to bud size and its
prime's [RGB counts](signals.js) directly to the color sum.

$$
W_v=\sum_{t\in T_v}w_t,\qquad
C_v=\sum_{t\in T_v}C_{p(t)}.
$$

A missing, null or all-zero vector adds no light. The area scale divides
each bud's growth weight by the mean multiplicity across selected primes,
$30{,}000{,}000/168$. At fixed magnification, doubling the growth weight
multiplies the diameter by $\sqrt{2}$.

Visit the nodes in reverse birth order. A single child passes its
color straight through. At a fork, sum the children's integer vectors
channel by channel. Each terminal vote contributes once along its path
to the zero. These sums remain raw integers throughout the tree.

### Make small differences visible

Single-prime overlaps account for about 90.7% of all counts. Without
stretching, the channel proportions of all 168 primes round to the same
8-bit display color. The renderer therefore stretches each channel
linearly **after** adding the counts.

Before pruning the roots, take every selected prime with a positive
total $T_p=R_p+G_p+B_p$. For each channel $c$, find the lowest and
highest shares $f_{p,c}=C_{p,c}/T_p$ across those primes. Keep these
bounds $L_c,H_c$ fixed through growth, orbit and replay.

For a node with accumulated vector $S$ and positive total $t=\sum_c S_c$,
the displayed channel starts from

$$
u_c=\begin{cases}
\dfrac{S_c/t-L_c}{H_c-L_c} & H_c>L_c,\\
S_c/t & H_c=L_c.
\end{cases}
$$

Clamp roundoff to $[0,1]$, then apply the usual peak normalization and
contrast adjustment for the current background. A node with zero total
uses the contrasting logo ink. The stretch affects only the displayed
color. Growth, bud area and the data passed to each parent stay unchanged.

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

Of the 303 initial roots, 297 grow branches. Eight targets are captured
at generation zero. Growth ends with 38,433 nodes, including the roots,
and 38,130 edges. All 168 primes from 2 through 997 contribute to the
6,070 buds, of which 198 combine votes from several primes. The final
birth occurs at generation 75. The solver stalls at iteration 76 with
686 unresolved targets, within the limits of 320 steps and 65,000 nodes.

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
