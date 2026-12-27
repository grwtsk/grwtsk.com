# Document templates

[layout.html](layout.html) supplies the language, canonical URL, metadata
and landmarks. [homepage.html](homepage.html) places an empty `<spec-z-app>`
inside `main` and the original static `span.footer-logo` in a fixed footer.
The [stylesheet](../assets/README.md) centers the mark with or without
JavaScript. The logo has no click, keyboard or playback behavior.

The template points to [main.js](../../web/src/main.js), which registers
the [presentation host](../../web/src/presentation.js). For production,
[Vite](../../web/vite.config.mjs) substitutes the [active entry](../../web/src/colonization/entry.js).
It imports that registration and mounts the wire drawing. The verification
build in `.shell/` retains the template entry. The page title and structured
data describe Spec ℤ. Presentation-specific elements and styles belong
inside the mount. See the
[host contract](../../web/src/README.md) and [browser checks](../../web/test/README.md).

## Offline articles

[article.html](article.html) includes [full-article.html](full-article.html)
and the return link. Preserve the skip link to `#main`, one h1, section
headings from h2 onward, the correspondence definition list, machine-readable
timestamps and the author's copyright. These pages work without JavaScript.
The analytics bootstrap and tag loader are confined to the article template
branch. The public build omits offline articles.

Article slugs, statuses, send history, response references and optional
publication dates come from the [validated model](../src/README.md).
MiniJinja escapes ordinary dynamic values. Only the C++ parser's safe HTML
and the Rust serializer's script-safe JSON-LD bypass this step.

## Independent reading fixtures

The Rust tests keep [meaning.html](meaning.html),
[communication.html](communication.html), [comparison.html](comparison.html),
[preferences.html](preferences.html) and [appearance.html](appearance.html)
available for separate study. The production generator omits these templates,
their [stylesheet](../assets/reading.css) and their reading recommendation.

The statements come from `LIGHT_SYLLABLES` and `DARK_SYLLABLES` in the
[reading fixture](../src/reading.rs). A middle dot marks syllables within a word,
as in `doc·tor`. The fixture removes these marks for display.

### Illustrative speech-feature count

When either wording changes, update the consonant-cluster and place-change
annotations passed to `SpeechFeatures::new` in the [reading fixture](../src/reading.rs)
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

### Four-finger keyboard model

The fixture scores the statements including capitalization, spaces and periods.
The four fingers start on D, F, J and K. On each letter row, the left middle finger
handles the first three columns, the left index the next two, the right index the
next two, and the right middle finger the rest. The right index strikes Space below J.
For capitals the opposite middle finger presses Shift.

Each finger stays at the last key it pressed. The score adds the total straight-line
travel in key-widths to one repositioning pause per syllable, including the first,
then rounds to the nearest whole point. The comparison table lists travel, assumed pauses and rounded points
separately. These are model units. The duration of a pause depends on the typist.
[Scoring implementation](../src/typing.rs) · [ANSI keyboard geometry](https://github.com/qmk/qmk_firmware/blob/master/layouts/default/60_ansi/info.json)

### Automatic reading

The fixture compares each reading’s total speech features and rounded keyboard
points. Automatic uses the reading favored by these two measures and falls back
to light imagery if neither reading has an advantage across the pair.
For the current text, the direct reading has 14 speech features and 63 keyboard
points, compared with 20 and 107 for light imagery. Its automatic appearance is
dark. The counts describe the text and the modeled keyboard movements.

[Generator guide](../README.md)
