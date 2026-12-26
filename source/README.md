# Source architecture

## Intent

The Rust generator writes a single HTML document. Vite bundles the
[Zero Locus components](web/src/README.md) and copies the spectral files
into the distribution. The browser runs the [affine evaluator](affine/README.md)
in WebAssembly. Canvas and Web Audio share one spectral frame.
The Markdown parser and correspondence renderer support a
separate offline workflow.

## Source layout

```text
source/
├── README.md
├── affine/  (Rust spectral and closed-point state for the browser)
├── communications/  (headless service; see its README)
├── data/
│   ├── README.md
│   ├── articles/  (offline file format)
│   ├── addressees/  (sector/function/individual addressee JSON leaves)
│   ├── writing-themes.json
│   └── OFFLINE-WRITING.md  (proposal only)
├── parser/
│   ├── README.md
│   ├── CMakeLists.txt
│   └── src/
│       ├── README.md
│       └── main.cpp
├── generator/
│   ├── README.md
│   ├── Cargo.toml
│   ├── Cargo.lock
│   ├── src/
│   │   ├── README.md
│   │   ├── main.rs
│   │   └── typing.rs
│   ├── assets/
│   │   ├── README.md
│   │   ├── GRWTSK Logo Sprite.webp
│   │   ├── google-sans-flex-latin-400-normal.woff2
│   │   ├── Google-Sans-Flex-OFL.txt
│   │   ├── common.css
│   │   ├── article.css  (offline article renderer)
│   │   └── style.css  (homepage)
│   └── templates/
│       ├── README.md
│       ├── homepage.html
│       ├── meaning.html
│       ├── communication.html
│       ├── comparison.html
│       ├── preferences.html
│       ├── appearance.html
│       ├── article.html
│       ├── full-article.html
│       └── layout.html
└── web/
    ├── README.md
    ├── package.json
    ├── package-lock.json
    ├── src/  (Zero Locus application and component library)
    ├── public/spectrum/  (binary spectral data)
    ├── vite.config.mjs
    ├── server.mjs
    ├── daily-traffic.mjs
    ├── traffic-snapshot.json
    ├── scripts/
    │   ├── README.md
    │   ├── com.grwtsk.traffic.plist
    │   ├── generate.mjs
    │   ├── install-traffic-publisher.sh
    │   └── publish-traffic.mjs
    └── test/
        ├── README.md
        ├── additive.test.mjs
        ├── layout.browser.mjs
        ├── dependency-space.test.mjs
        ├── day-transport.test.mjs
        ├── live-predictor.test.mjs
        ├── ordinate-memory.test.mjs
        ├── polar.test.mjs
        ├── primitive.test.mjs
        ├── sweep.test.mjs
        ├── spectrum.test.mjs
        ├── daily-traffic.test.mjs
        ├── traffic-http.test.mjs
        ├── traffic-publisher.test.mjs
        └── site.test.mjs
```

## Public build

```mermaid
flowchart TD
    T["Embedded templates and styles"] --> R["Rust homepage generator"]
    R --> V["Vite"]
    A["Zero Locus components"] --> V
    B["Spectral files"] --> V
    V --> D["dist"]
    D --> S["Node server"]
    J["Daily traffic snapshot"] --> S
    S --> H["Homepage and assets"]
    S --> P["/traffic.json"]
```

The only public HTML entry point is `/`. The server exposes daily traffic
as JSON and health at `/healthz`. Unpublished paths return HTTP 404.
The [traffic publisher](web/README.md#daily-traffic) updates the snapshot
independently of the player.

| Component | Owns | Does not own |
| --- | --- | --- |
| [communications](communications/README.md) | Headless intake, protected archive, general writing review and recovery | Static site or deferred healthcare tracking |
| [data](data/README.md) | Authored text, actual dates, status, sends, responses, addressee data | Layout or application logic |
| [parser](parser/README.md) | YAML conversion, Markdown AST, extraction and safe renderer output | Article ordering, publication state, templates |
| [generator](generator/README.md) | Typed model, timestamp ordering, path validation, templates, JSON-LD | Reimplementing Markdown or serving HTTP |
| [Zero Locus](web/src/README.md) | Components, spectrum, polar geometry and playback | Rendering correspondence or collecting traffic |
| [web](web/README.md) | Build orchestration, Vite, static delivery, HTTP checks | Editing correspondence or interpreting its meaning |

The parser emits protocol version 1. Rust fails closed if the version or
typed schema is invalid. There is no shared-memory C++/Rust coupling or
foreign-function interface. Process exit status, JSON stdout and diagnostic
stderr are the cross-language contract. Explicit process boundaries also
keep the C++ library details out of the Rust generator.

The separate three-argument generator command accepts an explicit Markdown
fixture directory for offline rendering. The production command takes only
an output directory and renders the homepage.

## Find the right source file

| Change | File or guide |
| --- | --- |
| Manage the headless communication system | [Operations #6](https://github.com/grwtsk/grwtsk.com/issues/6) and [communications](communications/README.md) |
| Inspect the offline correspondence format | [data/README.md](data/README.md) |
| Add a metadata field | [generator/src/README.md](generator/src/README.md) (typed model first, then template and tests) |
| Change Markdown handling | [parser/src/README.md](parser/src/README.md) |
| Change offline article chronology | [generator/src/main.rs](generator/src/main.rs) |
| Change HTML semantics | [generator/templates/README.md](generator/templates/README.md) |
| Change the player, controls or audio | [web/src/README.md](web/src/README.md) |
| Change fallback or article styles | [generator/assets/README.md](generator/assets/README.md) |
| Change generation or delivery | [web/scripts/README.md](web/scripts/README.md) and [web/README.md](web/README.md) |
| Verify behavior | [web/test/README.md](web/test/README.md) |

## Generated files are disposable

The following directories are created by tools and ignored by Git:
`parser/build/`, `generator/target/`, `web/node_modules/`,
`web/.generated/`, `web/.generation-*/` and `web/dist/`.
All are relative to this source directory. Do not put authored data there.
A fresh checkout and the locked build should recreate them. If a build fails,
repair the source or toolchain, not the generated output.

See the [root guide](../README.md) for the daily operating instructions.
