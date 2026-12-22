# Verification

Run the build and automated Rust and Node tests from the repository root.

```sh
npm --prefix source/web test
```

This builds the native parser, Rust generator and [affine WebAssembly
module](../../affine/README.md), generates the homepage,
builds the Vite distribution and runs the Rust and Node tests. The
[browser checks](#browser-layout-regression) run separately. [site.test.mjs](site.test.mjs) uses
temporary synthetic Markdown fixtures for behavior that may not occur
in the current data, and parses HTML with parse5 to check its actual DOM
rather than raw escape spellings.

## What must be verified

| Area | Expected behavior |
| --- | --- |
| Homepage | Both generator modes produce the same shell with one Zero Locus host, module entry and fallback logo |
| [Dependency space](dependency-space.test.mjs) | Verify zero loci and principal opens, dependency closure, readiness and cycles |
| [Input words](../../affine/src/state.rs) | Check dynamic widths, mixed-radix decoding, invalid frames and live controls during a resize |
| [Recovery](recovery.test.mjs) | Check pending echoes, archive migration and shared timing over twelve gaps |
| [Microphone](microphone.test.mjs) | Check live bin selection, 120 ms forecast accuracy, jitter, expiration, silence, live phrase changes and late grants |
| [Private preview](secure.test.mjs) | Verify TLS identity, untrusted-client failure, loopback binding, origin checks, local-only CSP, read-only routes and absence of analytics |
| [Zero equalizer](zero-equalizer.test.mjs) | Check the signed diagonal, inverse, rank memory, empty predictions, both precision inputs and agreement between drawn points and spatial voices |
| [Ambient music](ambient-music.test.mjs) | Check the pitch projection, weighted mix, articulation, silent fallback and unchanged tick duration |
| [Chamber](chamber.test.mjs) | Run a 12-second four-return feedback test with moving delay paths, then check decay |
| [Spectrum](spectrum.test.mjs) | Check both aperture policies, manual knot multiplicity and sign, direct and cached crossings, word and control round trips, loading readiness and the day schedule |
| Daily traffic | Check Pacific midnight boundaries, report updates and the JSON endpoint. A temporary page exercises the server's optional HTML summary |
| Offline article fixtures | The generator renders temporary articles with accurate status, send histories, and response links |
| Invalid input | Raw HTML, dangerous destinations, duplicate metadata, invalid dates and inconsistent status fail before output |
| JSON-LD | Valid JSON, linked WebSite/WebPage/Article identities, separate response Messages and safe escaping |
| Shared data isolation | Organization and evidence catalogs are not generated as articles or served as source files; response source links use the relocated article `in/` path, and outgoing `out/` drafts are neither rendered nor counted as sends or responses |
| Real site | The production build has exactly one HTML page. The homepage and its assets are served, and archive routes return 404 |
| Visual layout | Verify responsive geometry, scriptless fallback, concurrent input bands, narrowing and widening on seek, and playback |
| HTTP policy | GET/HEAD success, health endpoint, unknown path 404, unsupported method 405, security headers and no source-directory exposure |

The actual-data smoke test must remain independent of which letter is
latest, how many letters exist, and whether sends or responses have
been recorded. Never freeze today's live content as a test expectation
that makes ordinary correspondence changes fail. Use temporary fixtures
for exact dates, titles and state assertions. Test fixtures must never
be written into source/data/articles.

GitHub Actions runs the same suite and uploads the built site only on
success. For a failed run, open the first failing step and reproduce it
locally; do not bypass the test. Production verification is a separate
obligation: inspect actual public HTML after deployment using the
[deployment procedure](../README.md#publish-and-verify).

[Rust unit tests](../../generator/README.md) · [Data contract](../../data/README.md).

## Browser layout regression

[layout.browser.mjs](layout.browser.mjs) runs Chromium against the built
distribution through the production server. Inspect the screenshots for
viewport fit, a single centered logo button and the composite drawing.
The browser tests measure the final speaker mix and cursor while permission
is pending or denied, before the first tone and after it stops. They change
a quiet oscillator from 150 Hz to 3,500 Hz, verify the automatic return
from silence on the same stream and check that Pause and M stop capture
without using a physical device. The JavaScript-disabled case should retain the original
blank yellow page and centered logo. The
[chamber guide](../src/README.md) describes the application behind the page.

CI installs the explicitly pinned playwright-core test tool in an isolated
temporary directory and provisions its Chromium version. It is not a
dependency of the production service. To run the same check locally
after a successful build, from the repository root:

```sh
browser_tools="$(mktemp -d)"
npm install --prefix "$browser_tools" --no-save --package-lock=false --ignore-scripts playwright-core@1.57.0
node "$browser_tools/node_modules/playwright-core/cli.js" install chromium
PLAYWRIGHT_MODULE="$browser_tools/node_modules/playwright-core/index.mjs" \
  LAYOUT_ARTIFACT_DIR="$browser_tools/previews" node source/web/test/layout.browser.mjs
```

Open the screenshot directory printed by your terminal variable
`$browser_tools/previews` for visual inspection. In GitHub Actions,
download the layout-previews artifact. A passing layout test is not
evidence that the public host has deployed the build.

## Private HTTPS and microphone check

The Node suite uses OpenSSL to generate a temporary non-CA server certificate.
On Linux with `libnss3-tools` installed, run the following additional check
using the Playwright setup above.

```sh
PLAYWRIGHT_MODULE="$browser_tools/node_modules/playwright-core/index.mjs" node source/web/test/secure.browser.mjs
```

This gives only the temporary Chromium profile trust in the test certificate.
It exercises the browser capture API with a simulated device, verifies the
negotiated settings, watches for off-origin requests and checks that Pause
ends the track. The macOS Keychain prompt and physical room acoustics
require a separate check on the Mac.

## Analytics regression checks

The HTML5/HTTP suite requires exactly one analytics bootstrap, the approved
asynchronous GTM container loader and the inert JSON-LD block in each
generated page. Only the homepage loads the chamber module. The tests hash
the analytics bootstrap and verify the server CSP authorizes its exact text
and same-origin scripts and workers. The browser checks block external
requests. Check live collection separately with the configured analytics account.
