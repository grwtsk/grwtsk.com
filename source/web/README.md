# Build, preview, publish and recover

The homepage mounts the [space colonization wire drawing](src/colonization/README.md).
The build [computes six million approximate ordinates](src/colonization/README.md#generating-the-ordinates)
from prime terms. The reference bank and GUE comparison are for verification only.
The [prime range](src/colonization/README.md#the-prime-range) is the shortest prime prefix in which every
frequency shares a constructive phase crossing with another frequency.
Each height selects the primes in its [balanced phase arc](src/colonization/README.md#the-phase-rule).
The [all-prime circulation](src/colonization/README.md#angular-distribution-of-the-roots)
sets the reference marks and the rotation per unit of axial travel.
The [zero phases](src/colonization/README.md#how-the-zeros-drive-the-vortex)
position the roots and set the speed along the helix. Sorting by height
makes the result independent of row order. The transparent roots lie
on an invisible 3D sphere centered at $(0)$. [Local vorticity](src/colonization/README.md#vortex-time-and-spherical-motion)
carries the roots over its surface. With the camera at rest the sphere’s
projection covers 61.18% of the CSS viewport area before clipping at
the canvas edges. As the camera accelerates, the roots and the 87%
blur boundary contract together. The invisible note circle matches the
projected silhouette of a fixed inner sphere. Its radius in 3D equals
the zero sphere's radius at the simulated speed of light.
Shared selections determine the
[directed targets](src/colonization/README.md#directed-targets).
Each fork sums its children's raw RGB counts to set the base shade of grey.
Each terminal collision pair contributes a [mass quantum](src/colonization/README.md#gravity-from-the-buds).
The same count sets a bud's volume and inertia. The gravity filter
attenuates short wavelengths in both the direct force and the delayed
metric. Pressure balances the flow of proper volume, and viscosity
damps differences in velocity measured along the curved grid.
Collision weights also set line opacity. Every branch is
one CSS pixel wide. Manual orbit perturbs the [viscous flow](src/colonization/README.md#rotation-and-viscosity)
in three dimensions. Each bud's volume sets its inertia. The bud returns
an equal and opposite drag impulse to the fluid. The [shared zeros of each bud](src/colonization/README.md#a-local-response-for-each-bud)
shape how strongly its mass contributes to the metric and when.
The combined field affects fluid advection, root motion, light deflection
and brightness, and the delay and pressure gain of each note.
The ratio of rotational
inertia to viscous drag sets the duration of a coast. The background matches the logo's
white or charcoal according to the system color scheme.

The original logo stays centered in the fixed footer. The drawing owns
all interaction. Every bud glows, even when silent. A bud brightens
and holds a note while its silhouette touches the
[invisible center circle](src/colonization/README.md#play-a-bud).
[Focus](src/colonization/README.md#spherical-focus) depends on distance
from the origin in three dimensions. The center stays sharp. Base blur
reaches 13% at the inner sphere and eases to 87% at the sphere of zeros.
At light speed the surfaces coincide. The shared boundary and all
points beyond it have 87% blur.
The sound fades logarithmically with that blur. At 87% blur the fade
retains about 9.7% of the note's amplitude, in front or behind.
The outer radius contracts as orbit speed increases. If focus returns
during contact, the same note swells without a new attack.
The footer and logo remain sharp.

The drawing is grayscale. Light from a touching bud travels toward the
root and across collision connections.
The [shared zero phases](src/colonization/README.md#light-from-shared-zeros)
set the position, brightness and width of each peak along a connection.
As the glow reaches each peak, it illuminates nearby buds and branches
without playing extra notes.
Press with the primary mouse button, one finger or a pen to pause
motion and audio. Drag to orbit and release to resume. Hold an arrow key
or slide two fingers in the desired direction and hold to accelerate.
Hold a third finger down to reverse acceleration. Return to two fingers
for forward acceleration or one to pause and orbit. The
[frame controller](src/colonization/README.md#frame-pacing) estimates
the sustainable frame rate from browser callbacks, rendering time and
GPU readiness. Its embedded WebAssembly module skips frames before
simulation and submission. The simulation's light speed scales with
that target rate. The drive can reach it when delivery keeps up.
The [spiral disk](src/colonization/README.md#spiral-disk) takes its arm
count and winding from the shared zero spectra, bud masses and vortex.
Release to watch the cloud expand. Hold Shift to reverse acceleration.
Where audio requires activation,
the first interaction enables future crossings.

The browser [builds each note](src/colonization/README.md#one-note-per-bud)
from 88 pure tones spaced logarithmically across three octaves,
27.5–220 Hz. Each zero keeps its original rank and vortex phase, and
the collision votes weight the resulting spectra. Buds with a common
source prime share the same mix of sine and cosine tones while retaining
independent delays, gains and positions. Shared pitches can reinforce
or cancel each other. Distance from the center of the circle
sets the screen gain independently of the 3D fade.
Sound follows each playing bud in [three dimensions](src/colonization/README.md#spatial-audio)
and drives the fluid. Tap with four fingers or press Space to clear
momentum and stop sound. Lift all fingers before tapping with four
again. Either control resumes playback from rest.
Direct pointer hits on buds and arrow presses teach the
[local predictor](src/colonization/README.md#predict-the-next-prime).
Constructive recall sharpens the image and destructive recall softens
it. The same response changes spatial gain. The predicted bud receives
a pressure pulse and a gain adjustment while touching the circle.
Playback and crossings never train the model. The drawing makes no
requests to the [shared predictor](src/colonization/README.md#collective-memory).

Every positive frequency in the audio output contributes to
[each bud's response](src/colonization/README.md#sound-driven-vibrations).
The bud's volume sets its resonance, and the fluid receives the
opposite impulse. Use the [host contract](src/README.md) to replace or
clear it. The bare host builds separately for verification. A portable
HTML export of the drawing is also available.
The [optional helix](src/chamber/README.md) keeps its sampled piano separate.
The [MIDI monitor and stdio MCP tools](monitor/README.md) are local only.
The public server has no MCP endpoint. Its `/healthz` and `/traffic.json`
routes operate independently of the homepage.

## Spec Z permalinks

The canonical path is `/spec-z-the-prime-spectrum-of-the-ring-of-integers/`.
The homepage and old index addresses redirect there permanently (HTTP 308)
and retain the query string.
Append a positive decimal prime and a slash, for example `23/`, for a
closed point. [The route handler](spec-pages.mjs) generates the title,
canonical URL, Open Graph fields and structured data before scripts run.
A missing slash redirects permanently. Composite numbers, leading zeros
and extra segments return 404. The scriptless link graph is deferred.

The Node server and Vite use the same routes. The [arithmetic model](src/k-theory/k0.js)
tests unsigned 32-bit labels exactly. Larger labels through 2,048 bits
use the asynchronous Node probable-prime test with 64 checks to bound
work on public requests. The current drawing contains 58 source primes through
271 and 1,890 [individual bud primes](src/colonization/README.md#prime-identity-of-a-bud).
A source prime emphasizes all tips that sound it. A bud prime opens the mature
tree facing its tip in both renderers. The [collision Laplacian](src/colonization/README.md#spatial-distribution-from-the-collision-laplacian)
determines the rest positions from the recorded histories. Other points keep their own metadata and show
the unchanged drawing. No page visit triggers a note or training event.

## First-time setup

Use a terminal at the repository root, the directory containing README.md
and Dockerfile. Clone the repository if needed.

```sh
git clone https://github.com/grwtsk/grwtsk.com.git
cd grwtsk.com
```

Use a clean checkout on the intended source branch. Once the implementation
has merged, the normal publishing branch is main. Do not discard local
changes when switching branches.

Local builds require CMake 3.20+, a C++20 compiler, cmark-gfm with its core
extensions, yaml-cpp, nlohmann-json, Rust 1.85+ with the
`wasm32-unknown-unknown` target and Node.js 22.13+ with npm and built-in SQLite.
Git is needed for repository operations.

On macOS, install the compiler and libraries using Homebrew and the Xcode command-line tools.

```sh
xcode-select --install
brew install cmake cmark-gfm yaml-cpp nlohmann-json node
```

If the Xcode tools are already installed, skip the first line. Install
Rust through rustup if it is not present.

On Debian or Ubuntu, install the native packages with apt.

```sh
sudo apt-get update
sudo apt-get install cmake g++ libcmark-gfm-dev \
  libcmark-gfm-extensions-dev libyaml-cpp-dev nlohmann-json3-dev
```

Install a supported Node.js release and Rust if absent. With rustup, add
the WebAssembly target once for the active toolchain.

```sh
rustup target add wasm32-unknown-unknown
```

For system Rust, use the matching WebAssembly standard library and linker
from the distribution. Generation uses the installed target directly.
In CI, generation runs the rustup command if the target is missing.
If a system Rust installation shadows rustup on macOS, use
`export PATH="$HOME/.cargo/bin:$PATH"` in the build shell and recheck
`rustc --print target-libdir --target wasm32-unknown-unknown`.
Confirm prerequisites before building.

```sh
cmake --version
c++ --version
rustc --version
cargo --version
node --version
npm --version
npm --prefix source/web ci
```

The checked-in Cargo.lock files and package-lock.json fix the Rust and npm
dependency resolutions. OS packages, toolchains and container base images
remain separate build inputs.

## Preview locally

Run the development server from the repository root.

```sh
npm --prefix source/web run dev
```

This compiles C++ and Rust, generates the HTML and CSS and builds
[`source/affine`](../affine/) into `source/web/public/affine.wasm`.
Local kernel tests use this file. The [ordinate generator](scripts/prime-ordinates.cpp)
writes `.generated/prime-ordinates.bin` from scratch. Vite bundles
compact growth inputs and the small frame controller. The affine Wasm
module and raw heights stay out of the public bundle.
Keep generated binaries out of Git. Open the
address Vite prints in the terminal (normally http://localhost:5173/).
Press Ctrl+C to stop it.

Vite watches changes under `source/web/src/`. Rebuild the local monitor
separately. Restart this command after changing either Rust crate,
embedded templates, generator styles or the numerical generator. This refreshes
`.generated/`, `public/affine.wasm` and the drawing's growth inputs.

To inspect the public distribution locally, build it and start the Node server.

```sh
npm --prefix source/web run build
npm --prefix source/web start
```

Open http://localhost:3000/. The server honors the PORT environment
variable. `npm --prefix source/web run preview` is also available
for local inspection of the Vite build. Use the Node server in production.

## Build commands

| Command (from repository root) | Result |
| --- | --- |
| npm --prefix source/web ci | Install exactly the npm lockfile dependencies |
| npm --prefix source/web run generate | Build the native tools, homepage shell, prime-ordinates.bin, colony.json, bud-primes.json, zero-piano.js, bud-responses.js and affine.wasm |
| npm --prefix source/web run dev | Generate and start local Vite |
| npm --prefix source/web test | Build, run native tests for both Rust crates and run Node tests including optional instrument and HTTP checks |
| npm --prefix source/web run build | Build the public drawing in `dist/` and the separate local monitor |
| npm --prefix source/web run build:shell | Build the bare host, logo and footer in `.shell/` for verification |
| npm --prefix source/web run build:monitor | Build only the loopback monitor in `.monitor/` |
| npm --prefix source/web run dev:colonization | Start Vite in portable export mode |
| npm --prefix source/web run build:colonization | Build the drawing with relative asset paths in `.colonization/` |
| npm --prefix source/web run preview:colonization | Serve that portable build locally |
| npm --prefix source/web run export:colonization | Build and inline `.colonization/Space-Colonization.html` |
| npm --prefix source/web start | Serve the existing dist directory |
| npm --prefix source/web run preview | Vite local production-build preview |

Test and preview the changes together. Publish only the verified build,
then compare the deployed HTML with that build.

## Publish and verify

The repository workflow [Build and verify static site](../../.github/workflows/site.yml)
runs on pull requests and main pushes. It checks the bare host and the
production drawing in Chromium, verifies the portable export and uploads
`static-site` and `layout-previews`. Check the exact commit on the
[Actions page](https://github.com/grwtsk/grwtsk.com/actions). Confirm
the live deployment separately.

### Hosting configuration (one-time setup)

The [Dockerfile](../../Dockerfile) generates the shell with `--homepage`.
Its generator stage builds the prime spectrum without copying the
reference bank. The [colony compiler](scripts/compile-colony.mjs) writes
`.generated/colony.json`, `zero-piano.js`, `bud-responses.js` and `bud-primes.json` from the same selections.
The [bud index](https://grwtsk.com/bud-primes.json) is a separate static
asset with each address, its history totals and its rest position.
Ordinary visits derive the addresses and solve the graph locally without fetching it.
Vite bundles the growth, pitch, light and curvature tables with the active view.
The runtime serves the public distribution, the shared predictor and
the independent traffic snapshot. Only `dist/` is served as static
files. The server reconstructs the same buds from the private build
input `.generated/colony.json`. The offline C++ parser and local
monitor are separate tools.

```sh
docker build -t spec-z .
docker run --rm -p 3000:3000 -v colony-data:/data spec-z
```

### Collective storage

Use one server process on one replica with a persistent volume mounted
at `/data`. The container initializes only `/data/colonization`, drops
to UID and GID 10001 and opens `memory-<graph digest>.sqlite` there. SQLite transactions
serialize updates, with the write-ahead log on the same volume. Include
the log in volume backups or use a SQLite online backup. On first launch the [graph migration](src/colonization/collective-migration.js)
reads the newest available predecessor. It looks first for the graph from
`e46ce94`, which used the previous six-million-row bank, followed by
`648fce5` (also used by `da3f9d2`), then `ce6df39`, then the original
`memory.sqlite`. It imports only one snapshot. On a new volume it
initializes the model directly. From an existing
snapshot it retains tempo and transitions whose endpoints and context
remain active. It applies the previous decay law through the transition
and carries over study and request receipts in the same transaction.
The former database stays available for rollback. Subsequent launches use the initialized
sibling directly. The archived graphs contain public counts only.
Explicit `COLONY_DB` paths outside hosted mode retain strict unit checks.

Outside Docker, `npm start` uses a temporary in-memory database unless
`COLONY_DB` specifies a writable SQLite file outside `dist/`. Use the
Node server to test the predictor separately from the drawing.
`GET /api/memory` checks readiness without returning
learned data. The [same-origin endpoint](memory-http.mjs) accepts bounded
JSON requests. Only the [model](collective.mjs) computes training weights.

### Railway deployment

For Railway, connect the intended public site service to this repository's
main branch; use the repository root and Dockerfile with its default CMD.
Configure PORT (the image defaults to 3000), the custom domain grwtsk.com
and /healthz as the healthcheck path. Confirm the actual service identity
and source before applying any change. Do not reuse the legacy inline
start command, reuse an older deployment snapshot, attach a private
reader volume, or commit unrelated staged changes. If necessary, keep
the private reader separate and migrate the public domain deliberately.

This guide specifies the desired deployment, not a claim that the current
Railway service is configured this way. Check the actual host configuration.
Once repository-based automatic deployments are configured, a verified
main commit can trigger a new build. Otherwise deploy the verified commit
with the production server through the host.

### Daily traffic

The Mac’s launchd agent uses the signed-in `railway` CLI to read HTTP metrics
for the production website service. It publishes the date and count to
`source/web/traffic-snapshot.json` on `main` with the signed-in `gh` CLI.
Install the agent from the repository root in the macOS account that has
Node.js and these two CLI logins.

```sh
source/web/scripts/install-traffic-publisher.sh
launchctl print "gui/$(id -u)/com.grwtsk.traffic"
```

The agent runs at login and every ten minutes while the Mac is awake and the
user is logged in. Publication begins after 12:10 a.m. Pacific to allow
Railway to finish recording the previous day. After sleep or a shutdown, the
next run catches up with the latest completed day. To run the installed job
immediately, use `launchctl kickstart "gui/$(id -u)/com.grwtsk.traffic"`.

Each count covers one calendar day in `America/Los_Angeles`, from one local
midnight to the next. This includes 23- and 25-hour days when the clocks
change. The report sums successful GET requests (HTTP 200) to the old
homepage and the Spec Z permalink across deployments. The redirect
itself adds no visit. Repeat and automated requests count. Run the
installer again to update an existing Mac publisher after the redirect.

The server starts with the bundled snapshot. A request to `/traffic.json`
can refresh it from the public repository. The endpoint returns the last
verified count with its original Pacific date. If no snapshot is available,
the response gives the latest completed date and a null count. The public presentation
does not display or request this report.

### Confirm the public website after every publication

1. Check the deployment ID, build result and routing against the tested commit.
2. Open the [homepage](https://grwtsk.com/) on desktop and mobile. Check
   that the drawing fills the space above the fixed footer. In both color
   schemes, check that the entire drawing is grayscale, silent buds
   illuminate nearby branches and no text overlays the drawing.
   Drag with the primary mouse button, then repeat on a touchscreen.
   Check that the camera turns, growth and roots hold still, and sound
   stops. Release and check that motion and audio resume. Repeat after
   pressing Space and check that the scene stays paused on release.
   Resume with Space and slide two fingers to the right. Hold them
   there and compare the turn and sphere contraction with ArrowRight.
   Add a third finger without moving the first two. Check that the view
   slows through rest and reverses while playback continues. Lift any
   one finger to restore forward acceleration without a jump. Return
   to one finger to pause and orbit, then lift it to resume playback.
   Accelerate again, then add a fourth finger. Check that sound stops
   and the sphere returns to its resting radius. Lift all fingers in
   any order. Check that the scene stays paused. Tap with four fingers
   again and check that playback resumes without a turn.
   Try slow and fast drags with a mouse and with one finger. The faster flick should
   coast farther. Let the view settle before lifting to check that it
   stays still. Hold Up through both
   poles, then release. Check that the camera speeds up, turns without
   flipping and slows to rest. Repeat with Right. Enable reduced motion
   and check that the mature model holds still. The original logo should
   stay centered and static throughout. Check that the Spec Z page and
   individual prime pages send `microphone=()` in `Permissions-Policy`.
3. Inspect the built files and network requests. Expect the document, shell
   and view stylesheets, logo and bundled module. The growth inputs are
   embedded. Check that the sphere, grid and circle stay invisible
   through orbit and resize. Check that the light and note boundaries
   match the projected zero sphere at light speed and stay fixed as
   the orbit slows. Pause and orbit to compare buds near the
   origin with buds beyond the sphere of zeros. The latter should stay
   blurred as they cross the center of the screen, both in front of the
   sphere and behind it. The logo should stay sharp. Resume playback
   and use the arrow keys to move a sharp bud toward the center and back.
   Listen for the low
   tones to swell and soften. Check that a fully blurred bud still
   sounds quietly. As it comes into focus during the same contact, the
   note should grow louder without restarting. Watch its glow spread along
   its connections.
   Check that bright spots vary in number, spacing, width and intensity
   across connections and cast a glow on nearby buds.
   With reduced motion, the glow should appear immediately. Hold the
   bud for at least five seconds, bring another in and let the first leave.
   Only the first note should stop. Its bud should return to its steady
   glow as the extra light fades from its connections.
   With local storage enabled, press two arrows in sequence and check
   that the browser stores transitions under `colonization.memory.v4`.
   Waiting through more crossings should add no new transitions.
   Pause with Space. Hovering, clicking or tapping alone should leave
   the instrument silent. Check that no requests go to `/api/memory`.
   The frame controller runs from the bundle. There should be no requests
   for audio files, analytics, spectrum data, workers, external WebAssembly
   modules or the monitor.
4. Compare the served HTML with the tested build. Check the canonical route, individual primes, composite rejection,
   successful health and traffic responses, and a 404 for unknown paths.

```sh
curl -fsS https://grwtsk.com/healthz
curl -fsSL -H 'Cache-Control: no-cache' https://grwtsk.com/ -o /tmp/verified-homepage.html
diff -u source/web/dist/index.html /tmp/verified-homepage.html
curl -fsS https://grwtsk.com/traffic.json
find source/web/dist -name '*.html'
curl -sS -o /dev/null -w '%{http_code}\n' https://grwtsk.com/unpublished-page/
```

## Recover from a problem

| Symptom | What to inspect |
| --- | --- |
| YAML or Markdown error | File named by the C++ parser; [data rules](../data/README.md) |
| Unknown field, invalid date or status | Rust validator; fix metadata, do not weaken it |
| CMake cannot find a library | Native packages and [parser instructions](../parser/README.md) |
| Cargo or npm dependency mismatch | Installed versions and checked-in lockfiles; do not regenerate locks casually |
| Local preview shows old content | Stop dev, regenerate with run dev, verify the correct local port |
| Only the background and logo appear | Check that scripts are enabled, the server points to `dist/` and the active module and view stylesheet loaded. This is expected with scripts disabled or when testing `.shell/`. |
| An old view, controls or audio remain after replacement | Check the served commit, browser cache, active entry and abort handling in the outgoing view. |
| A local instrument is unavailable | Use the [monitor instructions](monitor/README.md) and check the separate loopback process. |
| Vite missing HTML entry | Check .generated and the generator error; build before preview |
| Public page shows old content | Compare host source commit and actual served HTML, then request a fresh build of the intended source |
| Traffic is unavailable or shows an older date | Check the snapshot on `main`, the Mac agent’s last run and its Railway and GitHub logins, then compare the public `/traffic.json` response |
| Health check works but homepage is missing | Inspect the homepage in dist, the deployed revision and the domain routing |

Keep the last working deployment until a replacement has been verified.
For rollback, use a verified homepage-only revision and rebuild. Do not manually rewrite the generated HTML or
delete authored correspondence as a recovery mechanism.

Generated files are ignored by Git. Build errors leave the previous
.generated generation intact when possible. A failed Vite production
build must not be deployed. Review the diagnostic before rebuilding.

## Technical details

- [scripts/generate.mjs](scripts/README.md) owns native compilation and
  generation staging.
- [vite.config.mjs](vite.config.mjs) uses `.generated/` as the HTML root.
  The `/src` alias resolves to the browser source. The build writes hashed
  bundles to `dist/assets/`. The [active entry](src/colonization/entry.js)
  imports the host registration and passes the compiled inputs to the
  drawing. The shell verification build skips this entry entirely.
- [server.mjs](server.mjs) serves the homepage, traffic summary, health endpoint
  and built assets. It supports GET and HEAD, returns 404 for unknown paths
  and 405 for other methods, and sends security headers.
- [test/README.md](test/README.md) describes the verification suite.
- package.json and package-lock.json define the Node service dependencies.
  Run npm ci for normal work. Update dependencies intentionally, commit
  both manifest and lock changes, and run tests.

[Root operating guide](../../README.md) · [Architecture](../README.md).

## Analytics

The homepage includes no inline analytics bootstrap or external tag loader.
Its JSON-LD is descriptive metadata. The [daily report](#daily-traffic)
comes from aggregate server metrics and requires no client-side tracking.
