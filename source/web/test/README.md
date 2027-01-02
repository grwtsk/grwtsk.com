# Verification

Run the build and automated Rust and Node tests from the repository root.

```sh
npm --prefix source/web test
```

This builds the native parser, Rust generator and [affine WebAssembly
module](../../affine/README.md), generates the homepage,
builds the public distribution and local monitor, then runs Rust and Node tests. The
[browser checks](#browser-layout-regression) run separately. [site.test.mjs](site.test.mjs) uses
temporary synthetic Markdown fixtures for behavior that may be absent
from the current data. It parses the resulting DOM with parse5.

## What must be verified

| Area | Expected behavior |
| --- | --- |
| [K₀ and topology](k-theory.test.mjs) | Add and cancel classes, take closures, restrict and glue sections, compare JS and Wasm, and reduce local coordinates at different depths |
| [Spatial growth](colonization-model.test.mjs) | Compare incremental assignments with full scans and check target votes, blocked forks, Fibonacci handle lengths, joint continuity, budgets and multiple roots. |
| [Generated ordinates](prime-ordinates.test.mjs) | Match all six million generated ranks against the reference bank. Report the spacing comparison with the 2×2 GUE Wigner surmise. |
| [Zero spacings and GUE](colonization-zero-gaps.test.mjs) | Unfold all 5,999,999 consecutive gaps and normalize their mean to one. Check the compact cumulative distribution against both sides of every empirical jump. Compare the measured spacings separately with the 2×2 Wigner surmise and the numerical bulk GUE distribution. |
| [Bank selection](colonization-bank.test.mjs) | Check the packed stream, shared crossings, the last uncovered frequency, banks with equal maximum height and different ranges, closed phase arcs, integer interval decisions and independent Decimal references. |
| [Small reference field](colonization-field.test.mjs) | Compare 14-ordinate prefix decoding to Wasm and check prime lineages, directed targets and weights. |
| [Spherical layout](colonization-circle.test.mjs) | Verify the prime labels, physical calibration, zero-volume roots and branch attachment. Check the [fixed red projection](colonization-focus.test.mjs) through orbit, zoom and resize. |
| [Root transport](colonization-sphere-flow.test.mjs) | Check that the spherical projection recovers signed rigid spin and ignores pure translation. Verify tilt, resize, tiny rotations over unequal time steps, second-order convergence on a quadratic shear and local clock rates at the start and midpoint. Confirm that shear stretches surface patches while preserving their area at unit clock rate. |
| [Root angles](colonization-root-angles.test.mjs) | Check phase shifts, signed and balanced currents, contact rewiring and a full turn through the camera. |
| [All-prime vortex](colonization-vortex.test.mjs) | Compare to complex Hermitian products, growing prime sections and the angular tail estimate. |
| [Variable row widths](colonization-ragged.test.mjs) | Verify shared subsets, wide intersections and repeated rows by direct comparison. |
| [Shared memory migration](collective-migration.test.mjs) | Check old-graph decay, atomic receipt transfer, rollback and restart. |
| [Root projection](colonization-projection.test.mjs) | Check every selection count and directed target against an exhaustive fixture. Verify identical output and growth after shuffling the zeros, eligibility, complete capture and invariance under column permutations. |
| [Bud primes](colonization-bud-primes.test.mjs) | Replay all 1,890 certified histories, reverse growth inputs and node numbering, reject duplicate successors and verify single-tip focus and shared playback. |
| [Collision Laplacian](colonization-laplacian.test.mjs) | Check [integer bounds](colonization-laplacian-certificate.mjs) for all eigenvalues and all pairs of tips, recompute the three mode equations, permute histories and labels, check all rest positions and harmonic joints, and pick linked tips across the address range. |
| [Wire geometry](colonization-render.test.mjs) | Check Bézier endpoints, shared tangents, hairline widths across zoom and display densities, collision opacity and bud volume. |
| [Connections between trees](colonization-bridges.test.mjs) | Reconstruct both first captures for every prime pair, unpack shared counts and check order independence, ties, replay, flow, highlighting and Canvas output. |
| [Point lights](colonization-point-lights.test.mjs) | Check 3D falloff at buds and branch endpoints, moving peaks, source color selection, replay and resource cleanup. Require the light group to remain free of halo geometry. |
| [Volume integral](colonization-light-volume.test.mjs) and [spatial illumination](colonization-spatial-light.test.mjs) | Compare the phase-dependent overlap integral with direct integration. Swap reinforcing and opposing phases at fixed total energy and distinguish coincident projections at different depths. |
| [RGB diffusion and bud transfer](colonization-rgb-diffusion.test.mjs) | Check color beyond the circle, independent channel interference, emission, extinction along sphere chords, the visible white point and display gamut. |
| [Bud size and picking](colonization-picking.test.mjs) | Verify constant screen diameters during zoom and orbit, depth ordering, grazing circle contacts and exclusion of clipped buds. |
| [Contact geometry](colonization-focus.test.mjs) | Check direct, unfiltered rendering at different depths. Verify the projected circle and the root sphere through orbit, resize and changes in pixel density. |
| [Incompressible flow](colonization-fluid.test.mjs) | Check helical background flow, 3D advection, mixed-axis coupling, pressure projection, periodic flux balance, velocity interpolation and force spreading, refinement, viscosity and reversal. |
| [Local responses](colonization-bud-spectrum.test.mjs) | Verify shared-zero unions, independent changes in phase and spacing, and separate mass histories when buds overlap and separate. Resolve all 1,890 buds by contact. |
| [Fluid feedback](colonization-fluid-metric.test.mjs) | Check metric-dependent backtracing, transverse acceleration, a prescribed pressure solution, proper face masses and curved flux balance. |
| [Curved viscosity](colonization-viscosity.test.mjs) | Check Fourier decay, the connection at periodic seams and kinetic energy in the proper-volume norm. |
| [Quantized gravity](colonization-quantized-gravity.test.mjs) | Check whole collision counts, the dual mode filter, pair forces, local clock and tether balance, and the effect of filtering the full forest. |
| [Light feedback](colonization-light-metric.test.mjs) | Check the local lapse at each source, intensity before diffusion, interference and the white point. |
| [Offline acoustic feedback](colonization-piano.test.mjs) | Verify travel time, local lapse and logarithmic attenuation with distance. Check that buds with a common source prime retain independent gates. |
| [Gravity from the buds](colonization-gravity.test.mjs) | Check deposited mass, the periodic Poisson residual, analytic modes on each axis, zero self-force, equal and opposite pair forces, mass scaling, translation across seams and clearing on rewind. |
| [Gravity and flow](colonization-gravity-flow.test.mjs) | Verify hydrostatic pressure at rest, attraction corrected for buoyancy, drag reactions, mass at growing Bézier tips, divergence after projection and agreement at 30 and 60 frames per second. |
| [Weak-field spacetime](colonization-spacetime.test.mjs) | Check the flat metric, null rays, local clock rate and curvature symmetries in all six coordinate planes. Use synthetic gaps to verify the delayed response of the potential and lens acceleration. Test reset, clearing and a mass pulse at 30 and 60 Hz. |
| [Weak gravitational lensing](colonization-lensing.test.mjs) | Check transverse foreground deflection, convergence for a softened point mass, symmetry, source depth, camera motion, clearing and trilinear interpolation of the displacement field. |
| [Bud motion](colonization-flow.test.mjs) | Check viscosity and volume in orbit decay, optional offline acoustic forcing, equal and opposite impulses, tethering, growing tips and root attachment when the fixture holds the anchors fixed. |
| [Resonance](colonization-resonance.test.mjs) | Check every positive output FFT bin at 44.1 and 96 kHz, attack and release, volume-dependent peaks, viscosity, phase during growth and the full power sum against an independent calculation. |
| [Collision categories](colonization-collisions.test.mjs) | Compare subset counts with direct pair enumeration across all five overlap sizes. Check that each prime’s RGB sum equals its full pair count. |
| [Greyscale and inheritance](colonization-signals.test.mjs) | Check exact collision sums, weight conservation and neutral grey levels in both themes. |
| [Offline spiral disk](colonization-galaxy.test.mjs) | Recover known arm counts and pitches. Vary the revealed masses, phases, gap delays, grid spacing and local shear. Check angular order, finite height, cancellation and signed rotation at multiple frame rates. |
| [Frame pacing](colonization-cadence.test.mjs) | Compare the embedded WebAssembly gate with its JavaScript fallback. Check CPU load, GPU delays, changing refresh intervals, overload recovery and the absence of catch-up bursts. |
| [Medium clock](colonization-drive.test.mjs) | Check the travel distance per sustainable frame and the time limit on long frames. |
| [Frame graph](colonization-pipeline.test.mjs) | Check lazy dependencies, GPU fence polling and cleanup, trusted gestures and repeated selections. |
| [Mutual gravity](colonization-mutual-gravity.test.mjs) | Compare all 1,890 buds with direct summation. Check near pairs, distant tides, force and torque balance and coincident masses. |
| [Free accretion](colonization-accretion.test.mjs) | Check radial infall, tidal deflection, phase-derived initial angular momentum and inelastic contacts. Measure the thickness, orbital energy and core mass of the evolving cloud. Reject external forcing and disk maps. |
| [Camera](colonization-camera.test.mjs) | Check full turns through both poles, steady camera steering, immediate release and Shift reversal, pause and resume, batched pointer samples, cancellation, the reference scale and reduced motion. |
| [Disk framing](colonization-framing.test.mjs) | Check the center of mass, viewport fit, pause, escaping buds and matching trajectories and gravitational fields with and without tracking. |
| [Canvas](canvas-stage.test.mjs) | Coalesce frames, pause when hidden and release pending callbacks and the backing buffer on abort. |
| [Build modes](colonization-build.test.mjs) | Verify the active entry, Three.js, scoped CSS and compiled growth inputs in public and portable builds. Reconstruct the pitch coefficients and check the complex source of every connection against all six million ordinates. Verify bandwidth, [light peaks](../src/colonization/README.md#light-from-shared-zeros) and half-prominence crossings against analytic examples and direct summation for primes 2 and 3. Check each bud’s frequencies and coefficients. Require all 3,306 targets to be captured. Exclude them from `.shell/`. |
| [Alternate presentation](presentation-build.test.mjs) | Mount a different view in memory and check that the wire renderer, instrument assets and monitor stay out of its bundle. |
| [Local MIDI](monitor.test.mjs) | Check distinct points on a shared key, timing, note release, stdio inspection and export. |
| Homepage | The generator emits an empty `<spec-z-app>` and one fixed footer with a static `span.footer-logo`. The production module mounts the drawing inside the host. |
| [Dependency space](dependency-space.test.mjs) | Verify zero loci and principal opens, dependency closure, readiness and cycles |
| [Input words](../../affine/src/state.rs) | Check dynamic widths, mixed-radix decoding, invalid frames and live controls during a resize |
| [Optional projection](primitive.test.mjs) | Check full-rank contributions, overlapping windows, threshold crossings and incomplete replies. |
| [Trace](trace.test.mjs) and [convolution](convolution.test.mjs) | Compare spectral bands and folded contributions with direct calculations. |
| [Piano](piano.test.mjs) and [meter](meter.test.mjs) | Check sample selection, playback offsets, expression, gain and silence using source fixtures. |
| [Offline bud synthesis](colonization-piano.test.mjs) and [hit testing](colonization-picking.test.mjs) | Check prime pitches, collision weights, circle entry and re-entry, distance-based gain, phase interference, sustain, independent releases, simultaneous arrivals, audio activation, visibility, chord color, shared sine and cosine oscillators, acoustic forcing and cleanup. |
| [Predictions](colonization-predictor.test.mjs) | Check prime identity, retention over 500 intervening gestures, viscosity, measured slip, timing, player overrides, independent mounts and the feedback from forecast pressure to onset. |
| [Signed recall](colonization-recall.test.mjs) | Check phase reversal, exact cancellation, spacing, collision weights, retention and prediction timing. Verify that only explicit observations teach the browser model. |
| [Saved memory](colonization-storage.test.mjs) | Check the integrated decay at rest, recall after a day, timing across sessions, clock changes, blocked storage, invalid records and cleanup across tabs. |
| [Collective model](collective-model.test.mjs) | Check two independent predictors, single-player parity, overlapping exposure, delayed responses, contextual timing, duplicates and SQLite restart. |
| [MIDI reader](collective-midi.test.mjs) and [study import](collective-studies.test.mjs) | Check tempo integration across tracks, weighted chords, joint interval survival, nearest keys, context, file boundaries, migration with visitors, rollback and restart. |
| [Memory endpoint](collective-http.test.mjs) | Check same-origin requests, size and rate limits, malformed inputs and error responses. |
| [Geometry](geometry.test.mjs) and [helix](polar.test.mjs) | Check projection, camera continuity, marker positions and resize behavior independently of the homepage. |
| [Frame pipeline](frame-pipeline.test.mjs) | Check lookahead, cache bounds, out-of-order replies and worker fallback. |
| [Live predictor](live-predictor.test.mjs) | Predict from 2 through 1,000 before independent verification and replay selected windows from packed bytes |
| [Day scheduler](day-transport.test.mjs) | Check local-time alignment, clock changes, midnight rollover, stale seeks and invalid replies under a simulated clock. |
| [Sweep](sweep.test.mjs) | Compare the fast sums with direct evaluation near the threshold and at large ordinates |
| [Ordinate memory](ordinate-memory.test.mjs) | Check encoding, precision and corrupt data |
| [Spectrum](spectrum.test.mjs) | Check both aperture policies, manual knot multiplicity and sign, direct and cached crossings, word and control round trips, loading readiness and the day schedule |
| Daily traffic | Check Pacific midnight boundaries, report updates and the JSON endpoint. The server must return identical page bytes under query strings and changing reports |
| Offline article fixtures | The generator renders temporary articles with accurate status, send histories, and response links |
| Invalid input | Raw HTML, dangerous destinations, duplicate metadata, invalid dates and inconsistent status fail before output |
| JSON-LD | Valid JSON, linked WebSite/WebPage/Article identities, separate response Messages and safe escaping |
| Shared data isolation | Organization and evidence catalogs are not generated as articles or served as source files. Response source links use the relocated article `in/` path, and outgoing `out/` drafts are neither rendered nor counted as sends or responses |
| Real site | One HTML shell serves the Spec Z permalink and each prime with distinct metadata and source emphasis. Check slash redirects, composite rejection and the absence of audio synthesis in every public chunk. Piano recordings, the raw bank, archive paths and MCP routes are absent. |
| Visual layout | Verify the fixed footer and static logo across replacement, both color schemes and scriptless fallback. |
| HTTP policy | GET/HEAD success, health endpoint, unknown path 404, unsupported method 405, security headers and no source-directory exposure |

Each bud uses only the phases and spacings selected by its terminal
votes. The overall gap distribution remains a check on the generated bank.
The two random-matrix comparisons are numerical benchmarks. The
[spacing test](colonization-zero-gaps.test.mjs) computes the
Kolmogorov–Smirnov distance to the Wigner surmise at every empirical
jump. It separately compares the raw and fitted distributions with the
bulk GUE sine-kernel result on a grid from 0 to 4 in steps of 0.001.
The test reports the largest discrepancy on this grid and repeats
the quadrature with 16 and 24 nodes to check numerical convergence.

The actual-data smoke test must remain independent of which letter is
latest, how many letters exist, and whether sends or responses have
been recorded. Never freeze today's live content as a test expectation
that makes ordinary correspondence changes fail. Use temporary fixtures
for exact dates, titles and state assertions. Test fixtures must never
be written into source/data/articles.

GitHub Actions runs the same suite and uploads the built site only on
success. For a failed run, open the first failing step and reproduce it
locally. Check the public HTML after deployment using the
[deployment procedure](../README.md#publish-and-verify).

[Rust unit tests](../../generator/README.md) · [Data contract](../../data/README.md).

## Browser layout regression

Chromium exercises two builds through the same HTTP server.

- [layout.browser.mjs](layout.browser.mjs) serves `.shell/`. It checks
  the bare host and static footer with and without scripts, then replaces
  and clears test views to verify stylesheet isolation and cleanup.
- [colonization.browser.mjs](colonization.browser.mjs) serves `dist/`.
  It requires a live WebGL2 context under SwiftShader and repeats with
  WebGL2 disabled to exercise CPU Canvas 2D. It checks the background
  color before compositing, exposed paper in landscape, illumination
  on buds and branches, red bridges, grey branches and grey buds in both themes, motion and
  a fixed reduced-motion image. It checks red and grey stroke widths in
  the WebGL shaders and on the Canvas 2D context. The WebGL checks also
  verify that both line colors fade together and the bud shader is unaffected.
  To compare motion every 50 ms, each pixel contributes to the four
  nearest samples of a 32-pixel grid.
  With the WebGL camera orientation fixed, successive frames must show
  local changes in latitude while every root stays on the sphere.
  A single rotation about the vortex axis cannot account for the
  measured positions. Reduced motion restores the initial root
  directions. Exposed paper away from the drawing must
  retain its original color. Space pauses playback for each
  screenshot and resumes it between motion samples. The WebGL test
  checks constant-speed turns in both directions, immediate stopping
  and preservation of momentum through a pause. At equal simulation
  times all 58 roots and 1,890 buds must follow the same paths with
  and without steering. The mass center must stay on the optical axis
  and every bud must fit inside the canvas. The framing tests also
  follow an escaping bud out to 10,000 world units during orbit.
  The red zero sphere and blue focal sphere each draw at 13% opacity.
  The red silhouette occupies $1/\varphi$ of the full viewport area before
  clipping. Its size stays fixed while zooming. The 58 red markers share
  the branch starts' positions and have zero physical diameter.
  Buds touching the circle emit light that can reach geometry beyond
  the contact region. The projected bud silhouette after gravitational deflection
  determines contact. The reduced-motion fixture calculates this
  deflection from the masses of the resting buds at each camera angle.
  The circle matches the perspective projection of the fixed inner
  sphere. It stays centered on the canvas even though the sphere's
  radius uses the full viewport, including the footer.
  WebGL draws directly to the canvas. Canvas 2D draws the same shapes
  without a filtering pass. The static footer and logo stay sharp.
  Keyboard focus starts on the canvas without a visible outline and
  returns after a blur, a click or a tap on the logo.
  The tests check for audio contexts, playback and media requests
  during interaction, replay and changes in visibility. Only trusted
  pointer hits and arrow presses can teach the
  local predictor. Crossings leave it untouched. No interaction should
  contact the shared memory endpoint.
  Pressing M and tapping or clicking the static logo must never request
  microphone access, including with reduced motion enabled.
  Replacement must cancel pending frames and return observer
  counts to the scriptless control page's baseline. The original footer
  and logo must survive.

CI installs the pinned playwright-core tool in a temporary directory
and provisions its Chromium version. After `npm --prefix source/web test`,
run both browser checks from the repository root.

```sh
browser_tools="$(mktemp -d)"
npm install --prefix "$browser_tools" --no-save --package-lock=false --ignore-scripts playwright-core@1.57.0
node "$browser_tools/node_modules/playwright-core/cli.js" install chromium
npm --prefix source/web run build:shell
export PLAYWRIGHT_MODULE="$browser_tools/node_modules/playwright-core/index.mjs"
export LAYOUT_ARTIFACT_DIR="$browser_tools/previews"
node source/web/test/layout.browser.mjs
node source/web/test/colonization.browser.mjs
npm --prefix source/web run export:colonization
```

Inspect the images in `$LAYOUT_ARTIFACT_DIR` or download `layout-previews`
in GitHub Actions. The export command separately builds the self-contained
`source/web/.colonization/Space-Colonization.html`. Confirm the deployed
revision with the [web guide](../README.md#publish-and-verify).

## Public script checks

The public homepage has no inline analytics bootstrap or external tag
loader. Its module registers the host and mounts the
[wire drawing](../src/colonization/README.md). JSON-LD carries page
metadata. Inspect the distribution for stale imports whenever the
default entry changes.
