# K-theory and support on finite windows

The [state model](../web/src/k-theory/README.md) owns the additive data.
The Rust kernel answers membership questions about its support. A caller
can also use the [browser binding](../web/src/domain/affine.js) to decode
a spectral bank or pack a selection. No projection requires a renderer,
a clock or an audio device.

## Restricting to a window of Spec ℤ

Supply the labels of a finite window $W$. Label 0 denotes the generic
point $(0)$ and each positive prime $p$ denotes the closed point $(p)$.
The [binding](../web/src/domain/zariski.js) removes duplicate labels in
first-seen order. It sends chunks of up to 4,096 points to
[the Rust projector](src/scheme.rs) and returns a fresh array. Generators
and labels must be JavaScript safe integers. Invalid labels reject the
whole projection, even if they would be outside the requested subset.

```js
const W = [0, 2, 3, 5, 7];
affine.zeroLocus(12, W);       // [2, 3]
affine.principalOpen(12, W);   // [0, 5, 7]
affine.zeroLocus(0, W);        // [0, 2, 3, 5, 7]
affine.principalOpen(210, W);  // [0]
```

The [Zariski definition](https://stacks.math.columbia.edu/tag/00DY)
puts $(p)$ in $V(n)$ exactly when $p$ divides $n$, and $(0)$ in $V(n)$
exactly when $n=0$. On $W$, the principal open $D(n)$ is the complement
of that locus. Restricting successively to $D(a)$ and $D(b)$ gives the
same window as restricting once to $D(ab)$. Successive restriction also
works when the product exceeds the safe-integer range.

The distinction between support and multiplicity matters when changing
views. For example, the finite module $\mathbb Z/12$ has two simple
factors at 2 and one at 3. Its support equals that of $\mathbb Z/6$.
The two arrays returned by `zeroLocus` therefore agree. A view that needs
the multiplicities must read the additive state before projection.

To include the generic point, pass 0 explicitly. A window consisting only
of closed points has the discrete subspace topology. With the generic
point present, the nonempty opens are exactly the subsets containing it.
Each such subset comes from excluding finitely many closed points via
successive restrictions. The full spectrum still has infinitely many points.

Small-label validation uses a compile-time table for the frequently reused
windows below 1,024. Larger labels use the [nine prime bases of Jiang and
Deng](https://arxiv.org/abs/1207.0063) with exact widened products.
These checks belong solely to the topology operation.

## Spectral state

The [wire drawing](../web/src/colonization/README.md) decodes all six
frequency chunks at build time. The browser loads no WebAssembly module. The
[optional instrument](../web/src/chamber/README.md)
uses an instance to decode the bank and passes a copy of the ordinates
to its prediction worker. The instrument registers zero user inputs.
Other callers can reserve their own slots without modifying the scheme.

## Address width

Let $Z$ be the number of eligible zero inputs in the current open interval
and $U$ the number of registered user inputs, including inactive reservations.
The global address alphabet has $Z+U+1$ symbols. Its minimum uniform width is

$$
b=\lceil\log_2(Z+U+1)\rceil.
$$

[The encoder](src/state.rs) counts the significant bits of $Z+U$ using
integer arithmetic. The sole idle state needs zero bits. The logical address
0 denotes inactivity. It has no connection to the generic point of the scheme.
Control $i$ uses $i+1$. If $o$ ordinates precede the interval, global rank
$k$ uses $U+k-o$. Changing the interval or registration count changes the
logical address but preserves the one-based rank and all retained control values.

| Eligible zeros | User inputs | Logical inputs | Bits per address |
| ---: | ---: | ---: | ---: |
| 0 | 0 | 0 | 0 |
| 2 | 10 | 12 | 4 |
| 14 | 4 | 18 | 5 |
| 14 | 18 | 32 | 6 |
| 6,000,000 | 4 | 6,000,004 | 23 |

## Recoverable selection

Each of the 21 pitch bands can be idle or name one of its own $n_i$
eligible ranks. The [mixed-radix codec](src/codec.rs) assigns digit zero
to idle and the other digits in order of increasing global rank.
Pitch zero is the least significant digit. The integer is little-endian,
followed by one presence bit per registered control and zero padding in
the final byte. The width of the selection payload is

$$
B=\left\lceil\log_2\left(\prod_{i=0}^{20}(n_i+1)\right)\right\rceil+U.
$$

There are exactly $2^U\prod_i(n_i+1)$ combinations in this model.
Successive divisions by the radices recover the unique tuple. Fewer
fixed-length bits cannot distinguish all those tuples. The implementation
computes the bit length of the largest index without rounding a logarithm.
For six million ordinates and the shipped pitch boundaries, the spectral
digits take 247 bits or 31 bytes when no user slots are reserved.

This bound assumes the decoder has the same bank, pitch boundaries,
interval and registration layout. It excludes framing and control values.
The weighted selection rule may visit a smaller subset of all legal tuples.
A snapshot includes an array of finite numeric values or nulls. The
activity mask is derived from the selection. An active zero and an
inactive control remain distinct. Changing a pointer from 0.125 to 0.875
preserves its address and changes the value in the snapshot.

[The browser binding](../web/src/domain/affine.js) exposes
`reserveInputs(count)` for 0 through 4,096 slots. Resizing preserves the
common prefix and discards removed values. Growing again creates inactive
slots. `snapshot()` and `restore(state)` use structured-cloneable records.
The decoder checks the count, width, digit range, padding, flags and
numeric values before replacing the live input state. The optional stage
exposes a read-only `inputState` getter.

## Weighted dependencies

[Decoding](src/decode.rs) accepts interleaved 24-bit delta streams.
For a Bézier window, [the sampler](src/spectral.rs) uses both endpoints,
both handle pairs and the cursor. The interval is strict. A flat profile
produces silence. Each eligible occurrence contributes once when there
are at most 640. Larger windows use 640 distinct ranks with at least one
per nonempty pitch bin. A knot carries its global rank, ordinate, weight
and pitch. This bounds the size of the kernel's sample. The optional instrument
calculates its full spectral trace independently from the decoded prefix.

The [spectral predictor](../web/src/chamber/score/predictor.js) selects a
window and fractional precision. The Rust sampler applies the strict
cut to source ranks before rounding their ordinates for weights and
phases. The [direct probe](src/spectral.rs) provides an independent
check and yields after 8,192 terms. The [table detector](src/detector.rs)
produces offline crossing candidates from numerical fixtures. Synthetic
fixtures can produce composites. Keep candidate selection separate from
label validation so that an arithmetic check cannot pick a crossing.

## Verification

Run from the repository root.

```sh
cargo test --locked --manifest-path source/affine/Cargo.toml
npm --prefix source/web run generate
node --test source/web/test/dependency-space.test.mjs source/web/test/spectrum.test.mjs
```

The [topology tests](../web/test/dependency-space.test.mjs) exercise the
compiled module, including the generic point, invalid labels, restriction
and windows that cross chunk boundaries. They also check the distinct
[dependency space](../web/src/domain/dependency-space.js) used to model
prerequisites. The [spectral tests](../web/test/spectrum.test.mjs) check
recovery and compare numerical crossings to an independent sieve.
These checks cover finite inputs. The bit bound concerns the specified
codec and does not establish an optimal algorithm for all views.
