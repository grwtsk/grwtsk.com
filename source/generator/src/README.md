# Generator implementation

[main.rs](main.rs) renders a neutral HTML shell shared by every public
presentation. The title, description and structured data describe the
underlying space. The [web build](../../web/vite.config.mjs) selects the
view that fills the host. Keep view state out of generator constants,
template variables and document attributes.

| Symbol | Responsibility |
| --- | --- |
| `SITE_TITLE`, `HOME_TITLE`, `HOME_DESCRIPTION`, `SPEC_PATH` | Site name, Spec Z page metadata and canonical path |
| `templates`, `render_site` | Register MiniJinja templates and render the document tree |
| `generate`, `main` | Select homepage or offline mode and write to a fresh directory |
| `Parsed`, `Heading`, `Link` | C++ parser JSON contract |
| `ArticleMeta`, `StatusMeta`, `Send`, `ResponseMeta` | Typed authored metadata |
| `Article`, `Response` | Validated records for offline templates |
| `parse`, `typed`, `slug`, `timestamp`, `public_url` | Decode and validate input |
| `responses`, `load_article`, `load_articles` | Assemble correspondence in chronological order |
| `website_schema`, `page_schema`, `article_schema`, `script_json` | Structured data and safe script serialization |

The [reading comparison](reading.rs) and [typing model](typing.rs) are
test fixtures. Their measurements and recommendations are independent of
the homepage. The generator can build and render without them.

## Extend the offline record

1. Decide whether a field is authored, extracted by the parser or derived during rendering.
2. For authored fields, update the serde structure and the [data contract](../../data/README.md).
   Define omission behavior and validate before rendering.
3. For parser output, change the C++ producer and Rust consumer together.
   Reject incompatible protocol versions.
4. Keep normal HTML escaping enabled and use validated slugs for permalinks.
5. Add a fixture and run the [verification suite](../../web/test/README.md).

Sort by the source instant. A file's existence alone gives no evidence that
it was sent or published.

[Generator guide](../README.md) · [Templates](../templates/README.md)
