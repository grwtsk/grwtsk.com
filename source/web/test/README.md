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
| [Input words](../../affine/src/state.rs) | Check dynamic widths, mixed-radix decoding, invalid frames and optional kernel inputs during a resize |
| [Primitive player](primitive.test.mjs) | Check the full prefix, coincident ranks, detector crossings across blocks, late-mode influence on dynamics and timing, and rejection of incomplete worker replies |
| [Spectral trace](trace.test.mjs) | Check all six million ranks against 2,048 logarithmic bands, including count, power, complex phase cancellation and aperture boundaries |
| [Additive sum](additive.test.mjs) | Compare the Fourier synthesis with direct sums, including closely spaced tones and cancellation |
| [Upright piano](piano.test.mjs) | Verify all 88 keys, 69 recorded strikes, pitch-adjusted resume offsets, shared bends, release boundaries and published CC0 assets |
| [Expression](expression.test.mjs) | Check the effect of in-range frequencies on chord dynamics and outside frequencies on timing, tempo and shared bends |
| [Frame workers](frame-pipeline.test.mjs) | Check dense lookahead, cache bounds, out-of-order replies, failure recovery and single-worker fallback |
| [Geometry](geometry.test.mjs) | Check unit radius, fixed pitch, orthonormal frame, perspective on resize and continuous camera travel through the roll seam |
| [Day timing](clock.test.mjs) | Verify local time, daylight-saving changes, regenerated block timing and all 66,022 crossing positions |
| [Helix](polar.test.mjs) | Check 3D prime and band positions, symmetric fading, continuity at onset, measured release and hit targets at fractional pixel ratios |
| [Solo transport](step-transport.test.mjs) | Verify silent cues, uninterrupted handover, ordered steps, pause and resume, invalid selections and wrap to 2 |
| [MCP server](instrument.test.mjs) | Check protocol discovery, origin and pairing restrictions, command order, acknowledgements, bounds and expiry |
| [Pairing client](instrument-client.test.mjs) | Check opt-in polling, fragment removal, duplicate suppression, private errors, retry and abort |
| [Convolver](convolution.test.mjs) | Compare circular sums over all 88 keys and verify the detector window, MIDI mapping by prime modulo 88, velocity, gain and shared bend across the seam |
| [Meter](meter.test.mjs) | Verify sample window energy, bends, seek offsets, unisons, gain envelopes and silence |
| [Live predictor](live-predictor.test.mjs) | Predict from 2 through 1,000 before independent verification and replay selected windows from packed bytes |
| [Day scheduler](day-transport.test.mjs) | Drive the real transport with simulated time and fixture worker replies through every block, midnight rollover, local-time reentry, clock jumps and delayed projections. Exercise fallback, stale seeks and invalid replies |
| [Sweep](sweep.test.mjs) | Compare the fast sums with direct evaluation near the threshold and at large ordinates |
| [Ordinate memory](ordinate-memory.test.mjs) | Check encoding, precision and corrupt data |
| [Spectrum](spectrum.test.mjs) | Check both aperture policies, manual knot multiplicity and sign, direct and cached crossings, word and control round trips, loading readiness and the day schedule |
| Daily traffic | Check Pacific midnight boundaries, report updates and the JSON endpoint. A temporary page exercises the server's optional HTML summary |
| Offline article fixtures | The generator renders temporary articles with accurate status, send histories, and response links |
| Invalid input | Raw HTML, dangerous destinations, duplicate metadata, invalid dates and inconsistent status fail before output |
| JSON-LD | Valid JSON, linked WebSite/WebPage/Article identities, separate response Messages and safe escaping |
| Shared data isolation | Organization and evidence catalogs are not generated as articles or served as source files; response source links use the relocated article `in/` path, and outgoing `out/` drafts are neither rendered nor counted as sends or responses |
| Real site | The production build has exactly one HTML page. The homepage and its assets are served, and archive routes return 404 |
| Visual layout | Compare projected prime markers and measured levels with scheduled sample playback. Verify spectral coverage, local midnight wrap, fixed footer, display modes, scriptless fallback and zero external inputs |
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
a text-free canvas, prime markers on the 3D helix and equal scaling on
both axes. The centered logo in the fixed footer remains the only visible
button. Check local selection by marker and keyboard, the Canvas 2D fallback
and both display modes with and without scripts.
The [player guide](../src/README.md) describes the application behind the page.

The suite also runs [instrument.browser.mjs](instrument.browser.mjs) against
a fresh loopback server. It pairs a real tab over MCP, checks that 89 cues
silently and 91 is rejected, then clicks Play locally and advances to 97.
It compares Web Audio sample starts and pitches with the projected marks,
meter and camera roll before pausing and returning to the day.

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

## Analytics regression checks

The HTML5/HTTP suite requires exactly one analytics bootstrap, the approved
asynchronous GTM container loader and the inert JSON-LD block in each
generated page. Only the homepage loads the player module. The tests hash
the analytics bootstrap and verify the server CSP authorizes its exact text
and same-origin scripts and workers. The browser checks block external
requests. Check live collection separately with the configured analytics account.
