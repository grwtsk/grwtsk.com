# Embedded HTML templates

The site has exactly **two page templates**. The other two files are
shared components, not additional public pages.

| File | Intent |
| --- | --- |
| [homepage.html](homepage.html) | Homepage heading and footer information tooltip |
| [article.html](article.html) | One full article at its permanent URL, with a return link |
| [full-article.html](full-article.html) | Timestamp, correspondence definition list, article title, rendered Markdown and response links on each article permalink |
| [layout.html](layout.html) | Shared HTML document shell, language, title, canonical link, metadata, stylesheet, main landmark and copyright/footer |

MiniJinja embeds these files into the Rust binary using include_str!.
Rebuild after editing them. Do not create individual templates per article.
Do not insert correspondence directly into HTML templates.

## Where to change a visible element

- Edit `HOME_WORDS` in the [generator](../src/main.rs) to change the text of the homepage heading.
- Edit [full-article.html](full-article.html) for an article's timestamp, status, sends, responses and body.
- The return link lives in [article.html](article.html).
- The shared footer in [layout.html](layout.html) contains the copyright and grwtsk/math link.
  The homepage inserts the logo button and its plain-text tooltip through the `footer_mark` block.
- The [stylesheet](../assets/style.css) sets the homepage type size, footer position and sprite position for each color scheme.

## Semantic and security rules

Each page has one h1. Markdown section headings within an article begin at h2.
Keep the main and footer landmarks on both routes. Preserve the article and
header elements, meaningful link text, the correspondence definition list,
data elements, machine-readable timestamps and canonical URLs on article pages.

Normal dynamic values must remain escaped by MiniJinja. The two intentional
safe insertions are the validated C++ renderer output for article HTML and
the Rust raw-text-escaped JSON-LD in the document head. Never use the safe
filter on arbitrary metadata. Structured-data claims must describe the
document, not declare a legal or medical finding.

Do not add a script dependency to read the article. Use the
[stylesheet guide](../assets/README.md) for accessible appearance.
After template changes, run the full test suite and preview both routes.

[Generator guide](../README.md).

## Identity and data signals

The homepage keeps the browser title “Correspondence log” and a self-canonical
URL. Its description uses the homepage wording. Its JSON-LD graph identifies
the WebSite and WebPage.

Each article has its own self-canonical permalink and a stable `#article`
identifier. Its graph connects the WebSite, WebPage and Article, with incoming
responses linked as Message records through `subjectOf`. The HTML article
exposes its slug and normalized status as data attributes, and the visible
status is a data element. Machine-readable timestamps identify when a letter was
written or sent and when a response was received. The head includes publication
and modification times when recorded.

## Analytics

The shared document head installs the owner-supplied Google Tag Manager
container GTM-TMB9CVJW once per page. The dataLayer bootstrap is initialized
before the asynchronous loader; the letter remains readable without JavaScript.
No article body, correspondence metadata, visitor identifier or custom
tracking event is supplied by this implementation. The published GTM
container determines which tags and destinations actually run.

See the [web analytics guide](../../web/README.md#analytics) before changing
the container or bootstrap. The server authorizes each inline script by its exact CSP hash. Update the
corresponding hash when editing the analytics bootstrap or tooltip script.
