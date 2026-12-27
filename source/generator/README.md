# Document shell and offline articles

The [K-theory model](../web/src/README.md) defines the state a view can use.
The generator supplies an empty `<spec-z-app>` in the main landmark.
The fixed footer contains the original static `span.footer-logo`. Both
remain in place when a view is removed. The browser mounts the
[space colonization drawing](../web/src/colonization/README.md) in the
host. With scripts disabled, only the footer and logo are visible.

## Build and verify

Run from the repository root.

```sh
cargo test --locked --manifest-path source/generator/Cargo.toml
npm --prefix source/web run generate
npm --prefix source/web test
```

Generation invokes `site-generator --homepage <new-output-dir>` and stages
the shell in `source/web/.generated/`. This command accepts no authored
input. [Vite](../web/vite.config.mjs) selects the presentation and builds
`source/web/dist/`. Its `shell` mode builds the host alone for verification.
Keep generated output out of Git.

| Change | Source |
| --- | --- |
| State, projection or presentation | [Browser modules](../web/src/README.md) |
| Main landmark, footer or module entry | [Templates](templates/README.md) |
| Footer dimensions, safe area and logo | [Shell styles](assets/README.md) |
| Page metadata, validation and rendering | [Rust implementation](src/README.md) |
| Compiler dependencies | [Manifest](Cargo.toml) and Cargo.lock |

## Offline correspondence

To render a directory of fixtures, build the C++ parser and Rust generator,
then supply a fresh output path.

```sh
cargo build --locked --release --manifest-path source/generator/Cargo.toml
source/generator/target/release/site-generator \
  source/parser/build/markdown-parser \
  /path/to/offline-article-fixtures \
  /tmp/offline-article-render
```

The parser returns protocol-1 JSON. Rust rejects unknown fields, unsafe
response filenames and mismatched slugs. It validates RFC 3339 instants,
chronology and send status, then sorts articles by descending written time
with slug as the tie-breaker. Every page renders before output begins.

The offline WebPage and Article records use stable permalinks. The Article
identifier ends in `#article`. Incoming responses are Message records linked
through `subjectOf`. Publication and modification dates appear only when
supplied. Authorship, dispatch and receipt remain distinct events.

The production build never reads letters. A no-index directive cannot
protect a document placed in a public distribution. Review the
[data contract](../data/README.md) before editing source records.

[Architecture](../README.md) · [Verification](../web/test/README.md)
