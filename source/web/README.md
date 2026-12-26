# Build, preview, publish and recover

Zero Locus runs as one page at `/`. Vite combines the Rust-generated HTML
with the [component library](src/README.md), the six frequency chunks from `public/spectrum/`
and the [CC0 upright piano](public/piano/LICENSE.txt) from `public/piano/`.
The Node server serves this distribution along with
`/healthz` and the daily traffic report at `/traffic.json`.

## Controls

Click or tap the GRWTSK logo in the fixed footer or press Space to play
or pause. The page follows the display’s color scheme.

| Action | Result |
| --- | --- |
| Play or resume in day mode | Join the browser’s local time. The score runs automatically and wraps at midnight. |
| Select a prime marker in day mode | Cue that prime alone. During playback the audible chord finishes first. |
| Press Right Arrow, or tap empty canvas in solo mode | Advance one detected prime. After 827,969 the next prime is 2. |
| Select the solo marker or press Escape | Return to day mode. A paused player stays paused. |

[Start at 89](https://grwtsk.com/#prime=89) to try a solo without pairing.
A link ending in `#prime=N` cues a detected prime on load. Invalid choices
fall back to the daily score.

In solo mode each note moves the camera one turn along the helix and
rolls the view by $1/88$ of a rotation. Queue another prime to keep moving.
Otherwise the view holds after the note ends. Selecting while paused
previews a prime in silence until you press Play.

In day mode each crossing $p$ carries one chord. The detector selects
primes $q$ in $[p-44,p+44)$ within the score. Each plays key $q\bmod 88$,
counting from zero at A0 through 87 at C8. The highlighted point marks $p$.
The rays follow the measured energy of the keys reaching the audio output.

Both modes use the full adaptive aperture. Each selected frequency feeds one
of 2,048 logarithmic bands and the circular convolution shaping velocity.
Power sets line height and color, phase bends the lines in 3D, and denser
bands are more opaque at the same depth. Past and future fade equally.
Frequencies outside the piano also control timing, tempo and pitch bends.

Playback uses JavaScript, WebAssembly and Web Audio. WebGL2 draws the
helix with a Canvas 2D fallback. Reduced motion fixes the camera.
With scripts disabled the centered logo stays visible. All 23 stereo
recordings load alongside the spectrum. A quiet tone covers a missing sample.

## Pair an MCP client

1. Add `https://grwtsk.com/mcp` as a Streamable HTTP server in the MCP
   client. Call `open_instrument` with no arguments. Pass the returned
   `session` to all other tools.
2. Keep `session` private in the client. Give only the
   private `url` to the performer. Open it in one tab within five minutes
   and allow the instrument to load.
3. Call `select_prime` with the returned `session` and `prime` set to `89`.
   The live spectral detector rejects composites. Use `get_state` to check
   that 89 is cued, then click the logo or press Space in that tab to
   enable sound. Remote commands cannot start or resume playback.
4. Call `next_prime` to play 97, `pause` to stop sound or `follow_day`
   to return to automatic chords.
   Use `get_state` to inspect the displayed primes, keys and progress.

`queued` means the browser has yet to acknowledge the command. Wait and
check `get_state` instead of repeating the step. `acknowledged` means
the browser accepted the command. An earlier note may still be sounding.

Ordinary visits never poll for commands. The pairing page omits analytics
and clears its fragment before loading the instrument. The server keeps
the pairing in one process’s memory. It expires after 30 minutes without
a browser poll, after 24 hours total or on server restart. Pair again
with `open_instrument` after a reload or expiry.

## First-time setup

Use a terminal at the repository root, the directory containing README.md
and Dockerfile. If needed, clone the repository:

```sh
git clone https://github.com/grwtsk/grwtsk.com.git
cd grwtsk.com
```

Use a clean checkout on the intended source branch. Once the implementation
has merged, the normal publishing branch is main. Do not discard local
changes when switching branches.

Local builds require CMake 3.20+, a C++20 compiler, cmark-gfm with its core
extensions, yaml-cpp, nlohmann-json, Rust 1.85+ with the
`wasm32-unknown-unknown` target and Node.js 22.12+ with npm.
Git is needed for repository operations.

For macOS with Homebrew and Xcode command-line tools:

```sh
xcode-select --install
brew install cmake cmark-gfm yaml-cpp nlohmann-json node
```

If the Xcode tools are already installed, skip the first line. Install
Rust through rustup if it is not present.

For Debian/Ubuntu:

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

From the repository root:

```sh
npm --prefix source/web run dev
```

This compiles C++ and Rust, generates the HTML and CSS and builds
[`source/affine`](../affine/) into `source/web/public/affine.wasm`.
Vite serves it at `/affine.wasm` and copies it to the production build.
Keep the generated binary out of Git. Open the address Vite prints in the
terminal (normally http://localhost:5173/). Press Ctrl+C to stop it.

Vite watches changes under `source/web/src/`. Restart this command after
changing either Rust crate, embedded templates or generator styles to
refresh `.generated/` and `public/affine.wasm`.

For a production-like local preview:

```sh
npm --prefix source/web run build
npm --prefix source/web start
```

Open http://localhost:3000/. The server honors the PORT environment
variable. Test pairing with `http://127.0.0.1:3000/mcp` on this Node
server. Vite’s dev server and local build preview omit the MCP endpoints.
Use `npm --prefix source/web run preview` for a local Vite build preview only.

## Commands I need to remember

| Command (from repository root) | Result |
| --- | --- |
| npm --prefix source/web ci | Install exactly the npm lockfile dependencies |
| npm --prefix source/web run generate | Build the native tools, homepage shell and affine.wasm |
| npm --prefix source/web run dev | Generate and start local Vite |
| npm --prefix source/web test | Build, run native tests for both Rust crates and run Node tests including player and HTTP checks |
| npm --prefix source/web run build | Generate and build dist |
| npm --prefix source/web start | Serve the existing dist directory |
| npm --prefix source/web run preview | Vite local production-build preview |

The normal development loop is **edit source → test → preview → commit**.
The normal publishing loop is **verified commit → deploy → retrieve public HTML**.

## Publish and verify

The repository workflow [Build and verify static site](../../.github/workflows/site.yml)
runs on pull requests and main pushes. It uploads a static-site artifact
when successful. See the [Actions page](https://github.com/grwtsk/grwtsk.com/actions)
for the build result for the exact commit. A GitHub artifact is not a
public deployment.

### Hosting configuration (one-time setup)

The root [Dockerfile](../../Dockerfile) builds the Rust homepage generator,
runs `--homepage` and compiles the WebAssembly module. The Vite stage receives
the generated shell, browser source, public files and prebuilt `affine.wasm`
for `npm run build:static`. This image build skips the offline C++ parser. The
final stage runs the Node server as a non-root user with the distribution,
runtime dependencies and traffic snapshot.

```sh
docker build -t correspondence-site .
docker run --rm -p 3000:3000 correspondence-site
```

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
change. Railway counts HTTP 200 responses to `GET /` across deployments of
the service, including repeat and automated requests.

The server starts with the bundled snapshot. A request to `/traffic.json`
can refresh it from the public repository. The endpoint returns the last
verified count with its original Pacific date. If no snapshot is available,
the response gives the latest completed date and a null count. The player
does not display or request this report.

### Confirm the public website after every publication

1. Confirm the merged commit and successful CI build.
2. Confirm the host deployed **that commit or artifact**, not an older
   build. Inspect its deployment ID, build result and routing.
3. Open the [homepage](https://grwtsk.com/) on desktop and mobile. Start
   playback with the logo, check motion and sound, pause and resume.
   Switch display modes and check the background and logo. Check for
   successful module and spectrum requests and the console for CSP errors.
4. Compare the public HTML with the tested build. Check that the build has
   a single HTML document, `/healthz` succeeds, `/traffic.json` returns
   a report and unknown page paths return HTTP 404.

```sh
curl -fsS https://grwtsk.com/healthz
curl -fsS -H 'Cache-Control: no-cache' https://grwtsk.com/ -o /tmp/grwtsk-homepage.html
diff -u source/web/dist/index.html /tmp/grwtsk-homepage.html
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
| Only the background and logo appear | Check JavaScript, the deployed module URL and browser console |
| Playback fails | Check device audio, the HTTPS or localhost origin, and network requests for the spectral worker, `/affine.wasm` and `/spectrum/` files |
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
  bundles to `dist/assets/` and copies public files under their original names.
- [server.mjs](server.mjs) serves the homepage, traffic summary, health endpoint
  and built assets via GET and HEAD. [instrument.mjs](instrument.mjs)
  handles JSON POST requests to `/mcp` and same-origin browser polls
  at `/instrument`. Both endpoints need the same running server process.
- [test/README.md](test/README.md) describes the verification suite.
- package.json and package-lock.json define the Node service dependencies.
  Run npm ci for normal work. Update dependencies intentionally, commit
  both manifest and lock changes, and run tests.

[Root operating guide](../../README.md) · [Architecture](../README.md).

## Analytics

The site's Google Tag Manager container is **GTM-TMB9CVJW**. It is installed
in the shared [HTML layout](../generator/templates/layout.html), and the public
homepage loads it once. The `/?instrument` page excludes the bootstrap
and uses a same-origin Content Security Policy. Manage the container's tags and triggers at
https://tagmanager.google.com/. Publish the desired analytics tag inside
that container; the container ID alone does not establish that Google
Analytics is receiving events.

The server’s Content Security Policy allows same-origin scripts, workers,
spectral requests, the hashed analytics bootstrap and
the configured Google origins. It excludes arbitrary inline code, eval and
blob scripts or workers. The no-referrer policy remains in place. If you edit the analytics
bootstrap, compute its SHA-256 CSP hash over the exact script text, including
whitespace, and update the server policy and tests together.

Keep personal information and authored text out of analytics tags. Review URL/title collection,
consent settings, advertising features and retention in the analytics
account before enabling tags. The script installation does not configure
those account settings. The site's built-in bootstrap sends no custom
correspondence data, but tags configured in GTM may collect browser and
page information. Playback must work when analytics is blocked.

Use Google's Tag Assistant or the actual analytics property's realtime
report to confirm reception after deployment. The automated tests verify
the generated markup and CSP. The browser checks run with external requests
blocked.
