# Embedded HTML templates

The public build renders the homepage in the shared HTML shell. The
offline generator also supports article fixtures.

| File | Intent |
| --- | --- |
| [homepage.html](homepage.html) | Homepage reading, traffic disclosure and appearance controls |
| [article.html](article.html) | Offline article fixture and return link |
| [full-article.html](full-article.html) | Timestamp, correspondence definition list, article title, rendered Markdown and response links in an offline fixture |
| [layout.html](layout.html) | Shared HTML document shell, language, title, canonical link, metadata, stylesheet, main landmark and copyright/footer |

MiniJinja embeds these files into the Rust binary using include_str!.
Rebuild after editing them. Do not create individual templates per article.
Do not insert correspondence directly into HTML templates.

## Where to change a visible element

- Edit `LIGHT_SYLLABLES` and `DARK_SYLLABLES` in the [generator](../src/main.rs) to change
  the statements. Mark syllables within a word with a middle dot, as in `doc·tor`. The generator
  removes these marks from the displayed statement. The imagery heading and the shared
  analysis-heading template are in [homepage.html](homepage.html).
- Edit [full-article.html](full-article.html) for an article's timestamp, status, sends, responses and body.
- The return link lives in [article.html](article.html).
- The homepage reading ends with a reflection, the traffic count and its counting method,
  the tracking disclosure and the copyright. The web server fills the
  `data-traffic-summary` span with the count and its Pacific date.
  The disclosure uses the same container ID as the tag loader in [layout.html](layout.html).
  The footer holds the grwtsk/math link and the homepage adds its appearance toggle through `footer_mark`.
- The [stylesheet](../assets/style.css) sets the homepage type size, footer position and sprite position for each color scheme.

## Speaking-effort estimate

When either statement changes, update its speaking counts in `LIGHT_SPEAKING` or
`DARK_SPEAKING` in the [generator](../src/main.rs) and revise its breakdown in
the [homepage template](homepage.html). System default uses the same scores shown on the page.
This editorial estimate adds one point per syllable, per onset of two or more consonants,
and per change of consonant place across a syllable boundary. A period breaks the sequence.
The difficulty ratio is the score divided by the number of syllables, rounded to two decimal places.
The examples assume a rhotic American English reading. [CMU Pronouncing Dictionary](https://github.com/cmusphinx/cmudict/blob/74790861f652b15e4ac49015a90074ad62a27690/cmudict.dict) · [IPA consonant chart](https://www.internationalphoneticassociation.org/IPAcharts/IPA_charts_EI/IPA_charts_EI.html)

| Edition | Syllables | Onset clusters | Adjacent consonants with a change of place | Points |
| --- | ---: | --- | --- | ---: |
| Light | 14 | /tr/ in *tried*, /fr/ in *from* | /k/ to /t/ in *doctor*, /t/ to /m/ in *out my*, /t/ to /p/ in *it poured*, /d/ to /f/ in *poured from* | 20 |
| Dark | 10 | /tr/ in *tried*, /bl/ in *bled* | /k/ to /t/ in *doctor*, /l/ to /m/ in *kill me* | 14 |

## Typing-effort estimate

The generator scores the same text it displays, including capitalization, spaces and periods.
The four fingers start on D, F, J and K. On each letter row, the left middle finger
handles the first three columns, the left index the next two, the right index the
next two, and the right middle finger the rest. The right index strikes Space below J.
For capitals the opposite middle finger presses Shift.

Each finger stays at the last key it pressed. The score adds the total straight-line
travel in key-widths to one repositioning pause per syllable, including the first,
then rounds to the nearest whole point. The text below the typing score lists travel and pauses
separately. These are model units. The duration of a pause depends on the typist.
[Scoring implementation](../src/typing.rs) · [ANSI keyboard geometry](https://github.com/qmk/qmk_firmware/blob/master/layouts/default/60_ansi/info.json)

## Semantic and security rules

The homepage statement is the h1, the imagery heading is the h2, and each analysis has an h3.
The comparison template reads both values from the same score table used by system default.
For each effort measure, an edition earns the other edition’s score divided by the sum of the two.
For expressivity it earns its absolute score divided by the sum of the two absolute scores.
A pair of zeros earns half for each.
The combined score averages these three shares. An exact tie follows the device appearance.

The [expressivity model](../src/expressivity.rs) assigns each reading one form and a signed
distance in half-unit steps. The dark reading places reverence for the doctor on the agape
spoke at +1. The light reading places instructional self-love on philautia at −0.5. All
other spokes stay at zero for that reading. The plotted distance and the contribution to
the overall score use the same magnitude. The numerical weights are editorial choices.
[Four traditional forms of love](https://stnicholasla.com/files/O101Fall2021/Orthodox-Christian-Faith-and-Practice---Lesson-8.pdf#page=5) ·
[Orthodox teaching on self-love](https://www.oca.org/orthodoxy/the-orthodox-faith/spirituality/the-greatest-virtue-is-love/love-of-neighbor)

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
