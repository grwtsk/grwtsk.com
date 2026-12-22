# Build, preview, publish and recover

Zero Locus runs as one page at `/`. Vite combines the Rust-generated HTML
with the [component library](src/README.md) and copies `public/spectrum/`
into `dist/spectrum/`. The Node server serves this distribution along with
`/healthz` and the daily traffic report at `/traffic.json`.

## Controls

Click or tap the logo at the bottom center to play or pause. Its two
frames distinguish listening from paused. If the score fails to load,
activate the logo to retry. The drawing responds to dragging and scrolling.
At the initial tempo the complete score lasts 24 hours.

On Play, the browser may ask for microphone access. The score stays
silent while permission is pending or denied. With access, it waits for
a live prediction, holds its position whenever the prediction disappears
and resumes automatically when one returns.

Try a low hum, hold it, then whistle a higher note. Each point turns
with the measured frequency and sits at the height of its zero. Its
distance from the axis reflects both the aperture resolution and how
accurately the chamber predicted the level at that frequency.
The microphone can hear the speakers, including the chamber's own sound.
Start at low volume. Headphones help isolate the room from the player.

The chamber analyzes sound in the browser. It does not record, upload or
play back the microphone signal. Pause, mute with M, hide the tab or leave
the page to release the microphone. Unmuting during playback requests it
again. The [chamber guide](src/README.md#microphone-input) describes the
forecast and the local memory that can reflect the resulting performance.

| Keyboard | Action |
| --- | --- |
| Space | Play or pause |
| Left or Right | Move to the previous or next prime |
| Shift + Left or Right | Move by one integer |
| M | Mute or unmute sound and microphone input |
| D or L | Switch light and dark |
| A | Toggle modular orbits |
| S | Toggle the sieve graph |
| `[` or `]` | Slow down or speed up |
| Home or 0 | Reset the view and return to the first prime |
| End | Jump to the end |
| R | Toggle radial projection |
| W | Inspect the standing waves |
| X | Change the wave cross-section |
| C | Toggle chamber acoustics |
| P | Save the current drawing as an SVG |
| K | Export browser memory as JSON |
| T | Inspect transfers between the four paths |
| E | Switch to the auxiliary elliptic-curve spectral view |
| B | Toggle deformation of the chamber wall |

Arrow keys pause playback to inspect the selected position. See
[controls.js](src/chamber/controls.js) for the full keyboard and pointer mapping.
JavaScript is required for playback. With scripts disabled, the yellow page
and footer logo remain. Use localhost or HTTPS for the audio worklet.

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

## Private HTTPS preview on macOS

After first-time setup, stop the old development server with Ctrl+C and
close its tab. Run this from the repository root as your normal Mac user.

```sh
npm --prefix source/web run secure -- --trust
```

The first launch creates a 90-day, self-signed server certificate for
`127.0.0.1`. The `--trust` flag requests your approval to trust that new
certificate for SSL in your login Keychain. It cannot sign certificates
as a CA. The private key stays in an owner-only directory under
`~/Library/Application Support/Zero Locus/https/`. Keep it private.

The [launcher](scripts/secure.mjs) checks Keychain trust before opening
[the player](https://127.0.0.1:5443/). If the browser reports a certificate
warning, stop and check Keychain. Keep browser certificate checks enabled.
The new address has its own microphone permission and browser memory.

Use `npm --prefix source/web run secure` for later launches. Stop with
Ctrl+C. To retire the certificate, use `npm --prefix source/web run secure:forget`
to remove the trust setting and local key pair. After expiry, retire it
and repeat the first launch with `--trust`.

The server accepts local HTTPS connections on port 5443 only. It serves
the built player and its assets, excludes analytics and the traffic
endpoint, disallows framing and restricts scripts and connections to its
own origin. This mode leaves the deployed site and ordinary Vite commands
unchanged.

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
variable. `npm --prefix source/web run preview` is also available
for Vite's local build preview; do not use that preview server in production.

## Commands I need to remember

| Command (from repository root) | Result |
| --- | --- |
| npm --prefix source/web ci | Install exactly the npm lockfile dependencies |
| npm --prefix source/web run generate | Build the native tools, homepage shell and affine.wasm |
| npm --prefix source/web run dev | Generate and start local Vite |
| npm --prefix source/web test | Build, run native tests for both Rust crates and run Node tests including chamber and HTTP checks |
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
the response gives the latest completed date and a null count. The chamber
does not display or request this report.

### Confirm the public website after every publication

1. Confirm the merged commit and successful CI build.
2. Confirm the host deployed **that commit or artifact**, not an older
   build. Inspect its deployment ID, build result and routing.
3. Open the [homepage](https://grwtsk.com/) on desktop and mobile. Start
   playback with the logo, check motion and sound, change layers and
   palette, then pause with the logo. Use End to inspect the last prime. Check the network panel for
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
| Only the yellow page and logo appear | Check JavaScript, the deployed module URL and browser console |
| No sound | Allow the microphone, check that M is unmuted and try a sustained sound. Check the HTTPS or localhost origin, echo cancellation settings and requests for the audio worklet and `/spectrum/` files |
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
  and built assets. It supports GET and HEAD, returns 404 for unknown paths
  and 405 for other methods, and sends security headers.
- [test/README.md](test/README.md) describes the verification suite.
- package.json and package-lock.json define the Node service dependencies.
  Run npm ci for normal work. Update dependencies intentionally, commit
  both manifest and lock changes, and run tests.

[Root operating guide](../../README.md) · [Architecture](../README.md).

## Analytics

The site's Google Tag Manager container is **GTM-TMB9CVJW**. It is installed
in the shared [HTML layout](../generator/templates/layout.html), and the public
homepage loads it once. Manage the container's tags and triggers at
https://tagmanager.google.com/. Publish the desired analytics tag inside
that container; the container ID alone does not establish that Google
Analytics is receiving events.

The server’s Content Security Policy allows same-origin scripts, workers,
audio worklets and spectral requests, the hashed analytics bootstrap and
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
