# Affine state in the browser

The [stage](../web/src/components/locus-stage.js) owns a Rust WebAssembly
instance for decoding. The JavaScript prediction
worker receives a copy of the ordinates. The player registers zero user
inputs. The kernel supports additional slots for independent callers.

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
For six million ordinates and the test pitch boundaries, the spectral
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
numeric values before replacing the live input state. The mounted stage
exposes a [read-only snapshot](../web/src/README.md#browser-state).

## Weighted dependencies

[Decoding](src/decode.rs) accepts interleaved 24-bit delta streams.
For a Bézier window, [the sampler](src/spectral.rs) uses both endpoints,
both handle pairs and the cursor. The interval is strict. A flat profile
produces silence. Each eligible occurrence contributes once when there
are at most 640. Larger windows use 640 distinct ranks with at least one
per nonempty pitch bin. A knot carries its global rank, ordinate, weight
and pitch. This API remains available for independent kernel tests.
The [player](../web/src/chamber/primitive.js) uses every positive-weight
rank of the replayed prefix for both its arcs and tones. The independent
kernel sampler does not participate in playback.

The [live predictor](../web/src/chamber/score/predictor.js) selects a
window and fractional precision. The Rust sampler applies the strict
cut to source ranks before rounding their ordinates for weights and
phases. The [direct probe](src/spectral.rs) provides an independent
check and yields after 8,192 terms. The [table detector](src/scheme.rs)
remains available for offline fixture checks. The tables do not select live events.

## Scope of the mathematical results

One-based rank addresses follow [ZetaMemory][rank] and explicit word widths
follow [TensorWords][word]. The [description-cost results][cost] motivate
specifying which data a decoder already knows. Their binary height-pair
test bound has no established transfer to these spectral states. The
[Schur construction][schur] indexes occurrences with multiplicity. The
sampler preserves the occurrence indices in its input, so filling unused
display positions cannot introduce extra copies.

The [site tests](../web/test/README.md) check the native code and the
emitted WebAssembly. The linked Lean proofs do not certify this program.

[rank]: https://github.com/grwtsk/math/blob/c7cd4eb97d7e59c39b77504cf7f3168d8d093f47/GRWTSK/ComputerScience/TheoryOfData/DataStructures/ZetaMemory/README.md
[word]: https://github.com/grwtsk/math/blob/c7cd4eb97d7e59c39b77504cf7f3168d8d093f47/GRWTSK/OrderLatticesOrderedAlgebraicStructures/OrderedSets/DependencySpace/WeightedSelection/TensorWords/README.md
[cost]: https://github.com/grwtsk/math/commit/d534ed7ce3461cc8496d7eabe21772b5130a8bce
[schur]: https://github.com/grwtsk/math/commit/ba52256b82055be15c8a651cfda3dd6cc220aedc
