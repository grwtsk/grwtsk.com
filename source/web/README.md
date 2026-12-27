# Build, preview, publish and recover

**The homepage is blank except for the original static logo centered in
the fixed footer.** The [entry](src/main.js) leaves `<spec-z-app>` empty.
There is no loading screen or action bound to the logo, Space or Enter.
No presentation, audio, MIDI session or analytics starts.

Use the [host contract](src/README.md) to mount or clear a view explicitly.
The [piano and helix](src/chamber/README.md) remain available in source.
The [MIDI monitor and stdio MCP tools](monitor/README.md) are local only.
The public server has no MCP endpoint. Its `/healthz` and `/traffic.json`
routes operate independently of the homepage.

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
`wasm32-unknown-unknown` target and Node.js 22.12+ with npm.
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
Local kernel tests use this file. The public build excludes the module
and the spectral fixtures. Keep generated binaries out of Git. Open the address Vite prints in the
terminal (normally http://localhost:5173/). Press Ctrl+C to stop it.

Vite watches changes under `source/web/src/`. Rebuild the local monitor separately. Restart this command after
changing either Rust crate, embedded templates or generator styles to
refresh `.generated/` and `public/affine.wasm`.

To inspect the public distribution locally, build it and start the Node server.

```sh
npm --prefix source/web run build
npm --prefix source/web start
```

Open http://localhost:3000/. The server honors the PORT environment
variable. `npm --prefix source/web run preview` is also available
for Vite's local build preview; do not use that preview server in production.

## Build commands

| Command (from repository root) | Result |
| --- | --- |
| npm --prefix source/web ci | Install exactly the npm lockfile dependencies |
| npm --prefix source/web run generate | Build the native tools, homepage shell and affine.wasm |
| npm --prefix source/web run dev | Generate and start local Vite |
| npm --prefix source/web test | Build, run native tests for both Rust crates and run Node tests including optional instrument and HTTP checks |
| npm --prefix source/web run build | Generate and build dist and the separate local monitor |
| npm --prefix source/web run build:monitor | Build only the loopback monitor in .monitor |
| npm --prefix source/web start | Serve the existing dist directory |
| npm --prefix source/web run preview | Vite local production-build preview |

Test and preview the changes together. Publish only the verified build,
then compare the deployed HTML with that build.

## Publish and verify

The repository workflow [Build and verify static site](../../.github/workflows/site.yml)
runs on pull requests and main pushes. It uploads a static-site artifact
when successful. See the [Actions page](https://github.com/grwtsk/grwtsk.com/actions)
for the build result for the exact commit. A GitHub artifact is not a
public deployment.

### Hosting configuration (one-time setup)

The [Dockerfile](../../Dockerfile) generates the shell with `--homepage`.
The static build bundles the host registration and shell assets. The
runtime stage serves the public distribution and independent traffic
snapshot. The offline C++ parser and local monitor are separate tools.

```sh
docker build -t spec-z .
docker run --rm -p 3000:3000 spec-z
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
the response gives the latest completed date and a null count. The public presentation
does not display or request this report.

### Confirm the public website after every publication

1. Check the deployment ID, build result and routing against the tested commit.
2. Open the [homepage](https://grwtsk.com/) on desktop and mobile. Verify
   that the entire area above the fixed footer is empty. Switch color
   schemes and confirm the original logo remains centered and static.
   Clicking it or pressing Space must leave the page unchanged.
3. Inspect the built files and network requests. The page needs only HTML,
   shell CSS, the logo and the host registration module. There should be
   no analytics, sample, spectrum, worker, WebAssembly or monitor requests.
4. Compare the served HTML with the tested build. Confirm one HTML page,
   successful health and traffic responses, and a 404 for unknown paths.

```sh
curl -fsS https://grwtsk.com/healthz
curl -fsS -H 'Cache-Control: no-cache' https://grwtsk.com/ -o /tmp/verified-homepage.html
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
| Only the background and logo appear | Expected. The public entry leaves the presentation host empty. |
| A stale canvas, controls or audio appear | Check the served commit and cached page, then compare the entry module and assets with the clean build. |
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
  bundles to `dist/assets/`. The empty entry excludes the numerical
  kernel, workers, optional styles, recordings and spectral chunks.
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
