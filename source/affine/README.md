# Affine state in the browser

This crate builds a WebAssembly module with no imports. The [stage and
worker](../web/src/domain/affine.js) share the compiled module and create
separate instances. Each instance owns its memory. A worker result carries
the size of its own aperture, so computing a future chord cannot resize
the current state.

## Word size

Let $Z$ be the number of addressable zeros in the selected Bézier prefix
and $U=4$ the number of reserved user inputs. Each band selects one source
or idle. There are $Z+U+1$ choices, so the minimum fixed width for each
address within that frame is

$$
b = \lceil \log_2(Z+U+1) \rceil.
$$

[The encoder](src/state.rs) counts the significant bits of $Z+U$ using
integer operations. Width depends on the available inputs, including
reserved controls even when released. Pressing a control cannot renumber
a zero. The 24-bit frequency differences and the decoded ordinates retain
their precision across every change of width.

| Addressable zeros | User inputs | Bits per address | Bytes for 25 addresses |
| ---: | ---: | ---: | ---: |
| 0 | 4 | 3 | 10 |
| 14 | 4 | 5 | 16 |
| 27 | 4 | 5 | 16 |
| 28 | 4 | 6 | 19 |
| 6,000,000 | 4 | 23 | 72 |

## Band layout

- Address 0 means idle. It is distinct from the generic point $(0)$ of the scheme.
- Bands 0–20 hold spectral sources. Rank $k$ is one-based and uses address $k+4$.
- Bands 21–24 reserve addresses 1–4 for pointer X, pointer Y, pressure and seek respectively. The input values are stored separately as floating-point numbers. A pressure of zero can still be active.
- Band $i$ starts at bit $ib$, least significant bit first. Only the final byte may contain padding. A separate activity mask records all simultaneous sources.

Rust validates the spectral addresses and rejects worker writes to the user
bands or padding before changing the live state. It then writes the active
controls at the new width. The stage can read a copy of the packed bytes
without retaining a view across memory growth.

## Computation

[Decoding](src/decode.rs) accepts interleaved chunks. [The detector](src/scheme.rs)
reads the cached signed samples and aperture indices to drive the score.
It also computes the zero locus and principal open on supplied closed points.
[The worker scan](src/spectral.rs) evaluates the full cosine sum in blocks
of 8,192 zeros. It accumulates chord energy and the strongest contributing
rank per band within the selected prefix. An immediate preview uses up to
4,096 evenly stratified samples. Neither path consults a prime list.

The use of one-based ranks follows [ZetaMemory][rank]. The separation of
word width from numeric value follows [TensorWords][word]. The packed
format here is an application design. The [site tests](../web/test/README.md)
check the native code and the emitted WebAssembly independently.

[rank]: https://github.com/grwtsk/math/blob/c7cd4eb97d7e59c39b77504cf7f3168d8d093f47/GRWTSK/ComputerScience/TheoryOfData/DataStructures/ZetaMemory/README.md
[word]: https://github.com/grwtsk/math/blob/c7cd4eb97d7e59c39b77504cf7f3168d8d093f47/GRWTSK/OrderLatticesOrderedAlgebraicStructures/OrderedSets/DependencySpace/WeightedSelection/TensorWords/README.md
