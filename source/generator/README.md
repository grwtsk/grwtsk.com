# Rust static generator

The production command renders the Zero Locus HTML shell from embedded
templates and styles. The homepage contains the skip link, the
`<zero-locus-app>` host and a fallback footer. The title and description
come from `HOME_TITLE` and `HOME_DESCRIPTION` in [main.rs](src/main.rs).
A separate offline command validates and renders synthetic article fixtures
using protocol-1 JSON from the C++ parser.

## Build and run

Run from the repository root:

```sh
cargo build --locked --release --manifest-path source/generator/Cargo.toml
npm --prefix source/web run generate
```

The npm command invokes `site-generator --homepage <new-output-dir>` and
promotes the generated homepage and assets to `source/web/.generated/`.
This mode takes no article input. Run `npm --prefix source/web run build`
to bundle the [browser application](../web/src/README.md) and spectral files
with the generated shell. Serve `source/web/dist/` for a working instrument.

To exercise the offline article renderer, build the C++ parser and pass its
executable, an explicit fixture directory, and a fresh output directory.

```sh
source/generator/target/release/site-generator \
  source/parser/build/markdown-parser \
  /path/to/offline-article-fixtures \
  /tmp/grwtsk-offline-render
```

The three-argument command reads fixtures supplied by the caller. The
web build always uses `--homepage`.

## Offline correspondence rendering

- Strict typed metadata; unknown fields are rejected.
- Directory names equal the validated slugs; response filenames are safe.
- RFC 3339 timestamps are interpreted as absolute instants; chronology
  and the status/send relationship are validated.
- All articles are ordered newest written instant first, with slug
  tie-breaking. The offline renderer can write an article page for each fixture.
- All pages are rendered before the first output file is written.
  The web wrapper uses a temporary staging directory to retain the
  previous generated site when generation fails.
- MiniJinja embeds templates at compile time and escapes normal HTML
  values. The C++ safe-rendered body is the only authored HTML trusted
  by the template. JSON-LD is separately escaped for script context.

The homepage graph identifies the WebSite and WebPage. An offline article
graph also includes Article and links its response references through subjectOf. The shared stable article ID
resolves to the permalink's #article.
Dates, author, category, tags, citations and word count come from the
validated model or parsed document. It does not assert the article's
allegations are verified findings.

The author and written time are distinct from publication/modification
times. Optional published_at and modified_at are emitted only when supplied.
The current no-index directive is a site policy, not access control.

## Where to make changes

- [src](src/README.md): typed model, validation, chronology and rendering.
- [templates](templates/README.md): HTML markup and reusable components.
- [assets](assets/README.md) contains base styles, the fallback logo and offline article styles.
- Cargo.toml and Cargo.lock: Rust dependency manifest and locked resolution.
  Do not hand-edit the lockfile. Use Cargo deliberately when updating
  dependencies and verify the result.

Run the unit tests with:

```sh
cargo test --locked --manifest-path source/generator/Cargo.toml
```

Run `npm --prefix source/web test` for the complete native-to-HTTP
verification. The generated site is not source code.

[Back to architecture](../README.md).
