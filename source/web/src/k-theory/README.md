# K₀, support and local state

A view can answer “which points are present?” with a set. To answer
“which points changed, and by how much?” keep the signed class.

## 1. The additive invariant

Let $\mathcal A$ be the category of finite-length $\mathbb Z$-modules.
Its simple objects are the $\mathbb F_p$. The
[exact-sequence relation](https://stacks.math.columbia.edu/tag/02MT)
and [Jordan–Hölder multiplicities](https://sites.math.rutgers.edu/~weibel/Kbook/Kbook.II.pdf#page=57)
give

$$
K_0(\mathcal A)=\bigoplus_{p\ \mathrm{prime}} \mathbb Z[\mathbb F_p],
\qquad [B]=[A]+[C]\quad\text{for }0\to A\to B\to C\to0.
$$

A coefficient counts composition factors. For example, the class of
$\mathbb Z/12$ is $2[\mathbb F_2]+[\mathbb F_3]$. The split module with
those factors has the same class. Extension data has been forgotten.
The group here differs from $K_0(\mathbb Z)$ of finitely generated
projective modules, which records rank.

[k0.js](k0.js) stores sorted pairs `[prime, coefficient]` with no duplicate
or zero terms. The prime label is an unsigned 32-bit number. Signed
coefficients travel as decimal strings and arithmetic uses `BigInt`.
`pointClass` counts occurrences. `specZ` treats its window labels as a set.
A positive class represents an actual module up to this invariant. A
difference is a virtual class, and its support means nonzero coordinates.

## 2. Zariski topology and restriction

[Spec ℤ](https://stacks.math.columbia.edu/tag/00DY) has the generic point
$\eta=(0)$ and a closed point $(p)$ for every prime. The generic point
lies in $V(n)$ exactly for $n=0$. A closed point lies there exactly when
$p\mid n$. The complement is $D(n)$.

Every proper closed subset of the full spectrum is finite. Conversely a
finite collection of closed points is cut out by the product of its
labels. The empty product is 1. The intersection of principal opens
$D(a)\cap D(b)$ equals $D(ab)$. The union is $D(\gcd(a,b))$.

[spec-z.js](spec-z.js) restricts these rules to
$W=\{\eta\}\cup P$ for a finite set $P$ of closed points. Each nonempty
open in this window contains $\eta$, and every such subset is open.
In particular $\{\eta\}$ can be open in a finite window. In the full
spectrum it is dense and has empty interior. Omitting $\eta$ entirely
gives a discrete finite subspace. No finite window enumerates the whole
spectrum.

For a state $m:P\to\mathbb Z$, restriction to $D(n)$ drops coordinates
outside that open. Gluing checks that opens cover $W$ and coefficients
agree on every overlap, including implicit zero coefficients. The generic
point has no finite-length coordinate. This operation glues coordinate
data on the window. It makes no descent claim about arbitrary K-theory.

### Worked example

Run in an ES module from this directory.

```js
import { k0, pointClass, subtract } from './k0.js';
import { specZ, supportGenerator } from './spec-z.js';
import { prismaticCoordinates } from './prismatic.js';

const W = specZ([2, 3, 5, 7]);
const m = k0([[2, 2], [3, 1]]);
const delta = subtract(m, pointClass([2, 3]));
// delta = [[2, "1"]]. Both original supports were {2, 3}.

W.zeroLocus(supportGenerator(m));  // [2, 3]
W.principalOpen(12);               // [0, 5, 7]
W.closure([0]);                    // [0, 2, 3, 5, 7]
const pieces = [2, 3].map(generator => ({ generator, value: W.restrict(m, generator) }));
W.glue(pieces);                    // [[2, "2"], [3, "1"]]
prismaticCoordinates(m, 2);        // residues 2 mod 4 and 1 mod 9
```

## 3. What the prismatic calculation covers

At a single point $\operatorname{Spec}\mathbb F_p$, use the crystalline
prism $(\mathbb Z_p,(p))$. In this base case degree-zero relative
prismatic cohomology is $\mathbb Z_p$, the Frobenius lift is the identity
and the Nygaard filtration is $N^{\ge i}=p^i\mathbb Z_p$.
See Bhatt and Scholze, [Prisms and Prismatic Cohomology, sections 1, 4 and 12](https://people.mpim-bonn.mpg.de/scholze/prisms.pdf).

[prismaticCoordinates](prismatic.js) sends each integer coefficient
$m_p$ through the ordinary inclusion into $\mathbb Z_p$. At depth
$r$ from 1 through 64, it reports the least nonnegative residue modulo
$p^r$ and $\min(r,v_p(m_p))$. Depth is a precision budget. Order equal
to depth is a lower bound. At 2, the coefficient 8 looks like zero at
depth 3 and becomes visible at depth 4. Taking support after truncating
would erase the point. The exact class remains authoritative.

This adapter computes the stated local arithmetic only. Higher
cohomology, a general prismatic complex and a K-theory comparison map
are outside its scope.

## 4. State sources and cost

- [Incidence](incidence.js) provides a finite window that geometry and
  sound can share. The [Rust projector](../../../affine/README.md) returns $V(n)$
  and $D(n)$ for the current generator. The observed class assigns one
  copy to each **distinct** closed point of $V(n)$, without guessing
  multiplicity. A look-ahead request cannot change the current observation.
- [Decimal selection](selection.js) ranks a bounded set of primes for
  each frame and contributes one copy of each selected point. Repeating a
  frame adds its class again. Rounded decimal weights stay separate from
  multiplicity. The immutable result supports [inspection](inspect.js)
  and [MIDI](../score.js) independently.
- The [bank selector](../colonization/bank.js) ranks 168 primes at each
  of six million ordinates. Each ordinate contributes once to each of
  five primes, so the total class has length 30 million. A coefficient
  $m_p$ gives $m_p(m_p-1)/2$ pairs of distinct zeros selecting $p$.
  Each [root](../colonization/README.md#collision-groups-and-eligibility)
  collects zeros with the same largest number of neighbors at a prime
  pair. Its support is the union of their selections. Group membership
  is invariant under permutations of the rows.
  The individual rows also determine how many pairs of zeros selected
  both $p$ and $q$. These counts weight the [directed targets](../colonization/README.md#directed-targets).
  The total class determines the sum of the [three RGB channels](../colonization/README.md#how-shared-selections-determine-rgb)
  at each prime but loses the sizes of individual intersections.
- The [dependency graph](../domain/dependency-space.js) expands only
  requested prerequisites and visits each reachable vertex once. Its
  Alexandrov opens encode computation. They do not replace $D(n)$.

For $t$ input terms and $s$ distinct labels, normalization uses $O(t)$
map updates and $O(s\log s)$ comparisons, plus label checks and integer
arithmetic. It stores only nonzero output terms. A projection scans the
window. Gluing scans each open and its section, with a map of at most
$|W|$ coordinates. Decimal selection memoizes one row per distinct height
within a single request. The optional numerical predictor uses bounded
lookahead. Expanding a view changes its working set without changing
the algebra.

[Executable laws](../../test/k-theory.test.mjs) · [Presentation boundary](../README.md) · [Local inspection](../../monitor/README.md)
