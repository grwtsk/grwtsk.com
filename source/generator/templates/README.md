# Embedded HTML templates

The public build renders the homepage in the shared HTML shell. The
offline generator also supports article fixtures.

| File | Intent |
| --- | --- |
| [homepage.html](homepage.html) | Primary heading, contents, evidence status, traffic, tracking and copyright |
| [meaning.html](meaning.html) | Meaning of the heading, name association and Orthodox reflection |
| [communication.html](communication.html) | Clinical distinctions, functional anatomy, reading, comprehension and listener responsibilities |
| [comparison.html](comparison.html) | Tables for both wordings, assumptions, meaning and proposed communication profile |
| [preferences.html](preferences.html) | Settings dialog for reading mode, text size, spacing and line length |
| [appearance.html](appearance.html) | Reading preferences, dialog behavior, reading position and traffic refresh |
| [article.html](article.html) | Offline article fixture and return link |
| [full-article.html](full-article.html) | Timestamp, correspondence definition list, article title, rendered Markdown and response links in an offline fixture |
| [layout.html](layout.html) | Shared HTML document shell, language, title, canonical link, metadata, stylesheet, main landmark and copyright/footer |

MiniJinja embeds these files into the Rust binary using include_str!.
Rebuild after editing them. Do not create individual templates per article.
Do not insert correspondence directly into HTML templates.

## Where to change a visible element

- Edit `LIGHT_SYLLABLES` and `DARK_SYLLABLES` in the [generator](../src/main.rs) to change
  the statements. Mark syllables within a word with a middle dot, as in `doc·tor`. The generator
  removes these marks from the displayed statement. The imagery subtitle lives in
  [homepage.html](homepage.html). The analysis headings live in [comparison.html](comparison.html).
- Edit [full-article.html](full-article.html) for an article's timestamp, status, sends, responses and body.
- The return link lives in [article.html](article.html).
- The homepage reading ends with sources and evidence status, the traffic count and its counting method,
  the tracking disclosure and the copyright. The web server fills the
  `data-traffic-summary` span with the count and its Pacific date.
  The disclosure uses the same container ID as the tag loader in [layout.html](layout.html).
  The footer holds the grwtsk/math link and the logo button that opens the settings dialog.
- The [stylesheet](../assets/style.css) sets the homepage type size, footer position and sprite position for each color scheme.

## Illustrative speech-feature count

When either wording changes, update the consonant-cluster and place-change
annotations passed to `SpeechFeatures::new` in the [generator](../src/main.rs)
and the sound examples in [comparison.html](comparison.html). The syllable
count comes from the annotated text. The count sums syllables, onsets of
two or more consonants and changes of consonant place across a syllable
boundary. A period breaks the sequence. Features per syllable is the total
divided by the syllable count, rounded to two decimal places.
The examples assume a rhotic American English reading. [CMU Pronouncing Dictionary](https://github.com/cmusphinx/cmudict/blob/74790861f652b15e4ac49015a90074ad62a27690/cmudict.dict) · [IPA consonant chart](https://www.internationalphoneticassociation.org/IPAcharts/IPA_charts_EI/IPA_charts_EI.html)

| Edition | Syllables | Onset clusters | Adjacent consonants with a change of place | Points |
| --- | ---: | --- | --- | ---: |
| Light | 14 | /tr/ in *tried*, /fr/ in *from* | /k/ to /t/ in *doctor*, /t/ to /m/ in *out my*, /t/ to /p/ in *it poured*, /d/ to /f/ in *poured from* | 20 |
| Dark | 10 | /tr/ in *tried*, /bl/ in *bled* | /k/ to /t/ in *doctor*, /l/ to /m/ in *kill me* | 14 |

## Four-finger keyboard model

The generator scores the same text it displays, including capitalization, spaces and periods.
The four fingers start on D, F, J and K. On each letter row, the left middle finger
handles the first three columns, the left index the next two, the right index the
next two, and the right middle finger the rest. The right index strikes Space below J.
For capitals the opposite middle finger presses Shift.

Each finger stays at the last key it pressed. The score adds the total straight-line
travel in key-widths to one repositioning pause per syllable, including the first,
then rounds to the nearest whole point. The comparison table lists travel, assumed pauses and rounded points
separately. These are model units. The duration of a pause depends on the typist.
[Scoring implementation](../src/typing.rs) · [ANSI keyboard geometry](https://github.com/qmk/qmk_firmware/blob/master/layouts/default/60_ansi/info.json)

## Automatic reading

The generator compares each reading’s total speech features and rounded keyboard
points. Automatic uses the reading favored by these two measures and falls back
to light imagery if neither reading has an advantage across the pair.
For the current text, the direct reading has 14 speech features and 63 keyboard
points, compared with 20 and 107 for light imagery. Its automatic appearance is
dark. The counts describe the text and the modeled keyboard movements.

## Semantic and security rules

The primary heading carries `id="primary-header"`. The imagery subtitle and
seven main sections use h2 headings. The comparison uses h3 headings with
links back to the primary heading. The contents list links to the seven
sections. Skip links point to the main landmark and the comparison.

Both speech and keyboard tables have a caption, column headings for the two
wordings and a row heading for each measure. Meaning and the proposed
communication profile follow as prose and a definition list. An evidence
section identifies the role of testimony, published research, models and
observations. Use `external_link(url, label)` for external links in the
homepage essay. The macro announces the new window and sets
`rel="external noopener noreferrer"`.

Each page has one h1. Markdown section headings within an article begin at h2.
Keep the main and footer landmarks. Preserve the article and
header elements, meaningful link text, the correspondence definition list,
data elements, machine-readable timestamps and canonical URLs on article pages.

Normal dynamic values must remain escaped by MiniJinja. The two intentional
safe insertions are the validated C++ renderer output for article HTML and
the Rust raw-text-escaped JSON-LD in the document head. Never use the safe
filter on arbitrary metadata. Structured-data claims must describe the
document, not declare a legal or medical finding.

Do not add a script dependency to read the article. Use the
[stylesheet guide](../assets/README.md) for accessible appearance.
After template changes, run the full test suite and preview the homepage in each color scheme.

[Generator guide](../README.md).

## Identity and data signals

The homepage uses the browser title “GRWTSK” and a self-canonical URL.
The description and shared previews use theme-neutral copy. Its JSON-LD
graph identifies the WebSite and WebPage.

Each offline article fixture has its own self-canonical permalink and a stable `#article`
identifier. Its graph connects the WebSite, WebPage and Article, with incoming
responses linked as Message records through `subjectOf`. The HTML article
exposes its slug and normalized status as data attributes, and the visible
status is a data element. Machine-readable timestamps identify when a letter was
written or sent and when a response was received. The head includes publication
and modification times when recorded.

## Analytics

The shared document head installs the owner-supplied Google Tag Manager
container GTM-TMB9CVJW once per page. The dataLayer bootstrap is initialized
before the asynchronous loader. The homepage statement also works with JavaScript disabled.
No article body, correspondence metadata, visitor identifier or custom
tracking event is supplied by this implementation. The published GTM
container determines which tags and destinations actually run.

See the [web analytics guide](../../web/README.md#analytics) before changing
the container or bootstrap. The server authorizes each inline script by its exact CSP hash. Update the
corresponding hash when editing an inline script.
