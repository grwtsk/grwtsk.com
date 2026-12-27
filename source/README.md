# Source map

Start at the [Grothendieck group](web/src/k-theory/README.md). Add or
subtract signed classes before taking their support. Once you discard
multiplicities, no renderer can recover them from the set of points.

```mermaid
flowchart TD
  K["K₀ of finite-length modules"] --> S["Closed support"]
  K --> P["Local coefficients"]
  S --> Z["Spec ℤ window"]
  Z --> A["Incidence for an optional projection"]
  Z --> I["Headless inspection"]
  P --> I
  D["Decimal selection"] --> K
  D --> M["MIDI projection"]
  B["Spectral bank"] --> W["Optional piano and helix"]
```

## Responsibilities

| Layer | Owns | Boundary |
| --- | --- | --- |
| [K₀](web/src/k-theory/k0.js) | Exact signed lengths and support | No clock, DOM or device |
| [Zariski topology](web/src/k-theory/spec-z.js) | Generic point, closed points, opens, restriction and gluing | Arithmetic labels are independent of rendering order |
| [Local coefficients](web/src/k-theory/prismatic.js) | Finite residues and a capped filtration index | Exact multiplicities stay in the source class |
| [Affine kernel](affine/README.md) | Rust point validation, membership, spectral decoding and packing | The WebAssembly adapter copies outgoing records from its own instance |
| [Dependency space](web/src/domain/dependency-space.js) | Reachability and readiness for finite inputs | This graph has its own topology |
| [Presentation host](web/src/presentation.js) | Empty on boot, one fresh root and lifetime per mount | Each view owns its own controls and cleanup |
| [Optional piano and helix](web/src/chamber/README.md) | Numerical predictor, geometry, timing and audio | Available in source and tests only |
| [Local monitor](web/monitor/README.md) | MIDI projection, export, loopback transport | Separate build and process |
| [Generator](generator/README.md) | Static shell, metadata and offline document validation | Embedded templates, no application state |
| [Web delivery](web/README.md) | Asset build, HTTP, health and the independent traffic report | One public HTML route |

## Independent workflows

The public generator uses `--homepage`. The [entry](web/src/main.js)
registers an empty `<spec-z-app>`. Only the original static logo and its fixed
footer remain visible. No presentation, input handler or analytics loads.
The [web build](web/scripts/README.md) compiles the kernel for local use.
The public distribution omits it, the spectral bank, workers and piano samples.
The [Docker build](../Dockerfile) skips the offline parser and local monitor.
The [verification suite](web/test/README.md) exercises those boundaries.

For [correspondence](data/README.md), the [C++ parser](parser/README.md)
emits protocol version 1 as JSON on stdout. A nonzero exit and diagnostics
on stderr report failure. The [typed Rust generator](generator/src/README.md)
checks the schema, paths, dates and chronology before rendering offline
fixtures. The [article directories](data/articles/README.md) and
[addressee taxonomy](data/addressees/README.md) are separate inputs.
[Offline writing](data/OFFLINE-WRITING.md) is a proposal.

The [communications service](communications/README.md) handles protected
intake, review and recovery. It has a separate deployment and test suite.
Neither service supplies data to the arithmetic model.

## Generated directories

Keep authored material out of `parser/build/`, `generator/target/`,
`affine/target/`, `web/node_modules/`, `web/.generation-*/`, `web/.generated/`,
`web/.monitor/` and `web/dist/`. The build also writes `web/public/affine.wasm`.
Change the source and regenerate these outputs.

[Root guide](../README.md) · [Publication workflows](../.github/workflows/README.md)
