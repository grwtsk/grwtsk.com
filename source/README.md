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
  B["Prime terms and analytic continuation"] --> F["Six million approximate ordinates"]
  F --> D["Balanced phase selections"]
  F --> A1["Initial root positions and background spin"]
  Q --> Gap["Phases and spacings per bud"]
  G --> Gap
  Gap --> Metric["Weak-field spacetime"]
  G --> Mass["Moving bud masses"]
  Mass --> Metric
  Metric --> Rays["Light deflection and brightness"]
  Metric --> Audio["Acoustic delay and gain"]
  Audio --> Fluid
  Metric --> Fluid
  Metric --> Roots["Root motion on the sphere"]
  A1 --> Fluid["Fluid vorticity"]
  Mass --> Fluid
  Fluid --> Roots
  B --> A2["All-prime reference marks"]
  A2 --> A1
  D --> K
  K --> M["Collision counts per prime"]
  M --> C
  D --> A1
  D --> C["Counts by intersection size"]
  D --> Q["Shared zero pairs per prime pair"]
  Q --> T["Directed targets"]
  C --> T
  A1 --> E["Nearest eligible roots"]
  T --> E
  E --> G["Growth trace with target votes"]
  C --> R["Collision sums at forks"]
  G --> R
  C --> H["Fixed share bounds"]
  H --> V["Greyscale contrast"]
  R --> V
  L["Local decimal selection"] --> K
  L --> MIDI["MIDI projection"]
  Ref["Stored reference bank"] --> W["Optional piano and helix"]
  Ref --> Check["Rank comparison"]
  F --> Check
```

## Responsibilities

| Layer | Owns | Boundary |
| --- | --- | --- |
| [K₀](web/src/k-theory/k0.js) | Exact signed lengths and support | No clock, DOM or device |
| [Zariski topology](web/src/k-theory/spec-z.js) | Generic point, closed points, opens, restriction and gluing | Arithmetic labels are independent of rendering order |
| [Local coefficients](web/src/k-theory/prismatic.js) | Finite residues and a capped filtration index | Exact multiplicities stay in the source class |
| [Affine kernel](affine/README.md) | Rust point validation, membership, spectral decoding and packing | The WebAssembly adapter copies outgoing records from its own instance |
| [Dependency space](web/src/domain/dependency-space.js) | Reachability and readiness for finite inputs | This graph has its own topology |
| [Space colonization](web/src/colonization/README.md) | Transparent roots, directed targets, growth and wire drawing | Generated phases initialize the roots. Shared selections drive branching. Fluid rotation and local clock rates move the roots. |
| [Presentation host](web/src/presentation.js) | One fresh shadow root and lifetime per mount | Each view owns its own inputs and cleanup |
| [Piano and optional helix](web/src/chamber/README.md) | Numerical predictor, geometry, timing and audio | The drawing shares the pitch scale. Only the helix uses the piano recordings. |
| [Local monitor](web/monitor/README.md) | MIDI projection, export, loopback transport | Separate build and process |
| [Generator](generator/README.md) | Static shell, metadata and offline document validation | Embedded templates, no application state |
| [Web delivery](web/README.md) | Asset build, HTTP, health and the independent traffic report | One public HTML route |

## Independent workflows

The generator uses `--homepage` to emit a neutral shell. [Vite](web/vite.config.mjs)
selects the [active entry](web/src/colonization/entry.js), which registers
`<spec-z-app>` and mounts the wire drawing. The logo and footer live
outside the mount. The verification build in `web/.shell/` exercises the
same host without a view.

The [web build](web/scripts/README.md) compiles the kernel for local use.
It [generates the spectrum](web/scripts/prime-ordinates.cpp) and counts
17,999,488 prime selections across the six million heights. The browser
receives compact growth inputs, pitch weights and [light profiles](web/src/colonization/README.md#light-from-shared-zeros).
It [synthesizes each note](web/src/colonization/README.md#one-note-per-bud) while a bud touches
the [invisible circle](web/src/colonization/README.md#play-a-bud) at the
center of the drawing. [Spherical focus](web/src/colonization/README.md#spherical-focus)
uses each bud's physical position before light deflection. Blur rises
from zero at the origin to 13% on the inner sphere and 87% on the sphere
of zeros. Beyond it, even a bud aligned with the screen center stays 87% blurred.
Raw heights, the reference bank, WebAssembly and workers stay separate.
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
`web/.monitor/`, `web/.shell/`, `web/.colonization/` and `web/dist/`. The build also writes `web/public/affine.wasm`.
Change the source and regenerate these outputs.

[Root guide](../README.md) · [Publication workflows](../.github/workflows/README.md)
