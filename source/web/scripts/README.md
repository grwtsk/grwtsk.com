# Build and operations scripts

| Script | Purpose |
| --- | --- |
| [generate.mjs](generate.mjs) | Compile the native tools and Wasm. Stage a fresh public document. |
| [build-kernels.mjs](build-kernels.mjs) | Compile the [Rust solvers](../kernels/) for the live drawing and embed their WebAssembly bytes in `.generated/kernels.js`. |
| [prime-ordinates.cpp](prime-ordinates.cpp) | Generate the positive ordinates numerically from multiplicative prime terms. Emit packed differences to standard output. |
| [compile-colony.mjs](compile-colony.mjs) | Read `prime-ordinates.bin` and write the growth inputs to `colony.json`, the [light profiles](../src/colonization/README.md#light-from-shared-zeros) for each prime pair to `zero-light.js`, the [per-bud spectral responses](../src/colonization/bud-spectrum.js) to `bud-responses.js` and the bud index to `bud-primes.json`. Keep the offline pitch weights in `zero-piano.js`. |
| [export-colonization.mjs](export-colonization.mjs) | Inline the portable build, logo, styles and licenses into `.colonization/Space-Colonization.html`. |
| [mcp.mjs](mcp.mjs) | Provide headless state inspection, MIDI export and the isolated [local monitor](../monitor/README.md). |
| [generate-clock.mjs](generate-clock.mjs) | Regenerate the optional instrument's block timing from the offline reference. |
| [prepare-piano.py](prepare-piano.py) | Prepare the upright piano samples for the optional helix. |
| [prepare-studies.mjs](prepare-studies.mjs) and [MIDI reader](midi.mjs) | Convert private metrical MIDI files to aggregate training data for the collective predictor. |
| [verify-spectrum.py](verify-spectrum.py) | Independently check the numerical fixtures and aperture decisions. |
| [verify-day.py](verify-day.py) | Check overlap and replay for the [optional piano and helix](../src/chamber/README.md). |
| [install-traffic-publisher.sh](install-traffic-publisher.sh) and [publish-traffic.mjs](publish-traffic.mjs) | Install and operate the independent [daily report](../README.md#daily-traffic). |

## Import a study

From `source/web`, run `node scripts/prepare-studies.mjs /private/input/*.mid`
with stdout redirected to a private file outside the checkout. Counts go to
stderr. The reader accepts format 0 or 1 with ticks per quarter note. It
merges tempo changes across tracks and skips percussion, releases and
zero-velocity attacks. Each file starts a new phrase.

Pass the resulting base64 text in private environment variables
`COLONY_STUDIES_0`, `COLONY_STUDIES_1` and so on, splitting the text at
the host's size limit. Supply all parts together. The server concatenates
them in numeric order at startup. Use the persistent database to retain
the result. Check the server log for committed transition counts before
clearing the variables. Reusing a previously imported study has no effect
on that database. No public upload route or client build step is involved.
See [collective memory](../src/colonization/README.md#collective-memory)
for the pitch projection and decay rules.

### Correct an existing version 1 import

Version 1 retained mean intervals. It cannot recover the timing distribution.
Run the current preparation script on the same input files. If available,
keep the original private `COLONY_STUDIES_*` bundle in place. Supply that version 2 result
as `COLONY_CORRECTION_0`, `COLONY_CORRECTION_1` and so on. Both bundles
must match on transition counts, every key and every weight and interval
within the original rounding precision. The installed bundle supplies
the actual receipt digests. If the original bundle was cleared, the server
can reconstruct the rounded statistics only when they reproduce the original
digest exactly. A correction always requires the matching SQLite receipt.

Before an on-disk upgrade, the server snapshots the committed database
beside the original as `memory.sqlite.before-timing-<timestamp>.sqlite`
and checks its integrity. Keep that private backup outside the public tree.

The server checks the receipts and finds the original drag and travel
coordinates from unchanged rows. Every affected row must be at or beyond
that exposure. The server removes the decayed version 1 contribution and
adds the version 2 contribution at the same age in one SQLite transaction. Conflicting evidence rolls back the batch.
A deferred correction leaves the previous model serving requests.
A matching version 2 receipt prevents a second correction. For a new
database, use the ordinary version 2 import without correction variables. Check the counts
in the startup log. To retire the migration settings, remove both sets
together or replace them with only the version 2 studies bundle.

## Generation

Run `npm --prefix source/web run generate` from the repository root.
The generator runs `--homepage` with a fresh output directory and reads
no correspondence. The parser and offline renderer remain available for
separate fixtures. The C++ solver runs with no input files and writes
six million heights to `prime-ordinates.bin` using 24-bit differences.
The [rank test](../test/prime-ordinates.test.mjs) compares these heights
with the reference bank after generation. The wrapper stages the document,
binary stream, `colony.json`, `zero-light.js`, `zero-piano.js`, `bud-responses.js` and `bud-primes.json` in
`.generation-*` and promotes them together to `.generated/` after success.
The [Docker build](../../../Dockerfile) also runs the colony compiler
before Vite. If promotion fails,
the wrapper attempts to restore the previous directory. Keep authored
files outside both paths.

The [public build](../vite.config.mjs) writes the active
[wire drawing](../src/colonization/README.md) to `dist/`. It includes the
renderer, shell and view styles, logo and compact growth, curvature and light tables
from all six million ordinates. The offline pitch table,
piano recordings, raw heights, reference bank, WebAssembly
kernel and instrument workers stay outside the public output.

Use `npm --prefix source/web run build:shell` to build the bare host in
`.shell/` for verification. The `export:colonization` command builds the
same drawing with relative asset paths and embeds the renderer, styles,
logo, curvature and light tables in a standalone HTML file in `.colonization/`.
The [monitor build](../monitor/vite.config.mjs) has its
own HTML entry and writes `.monitor/`.

Generation and verification run locally. The traffic publisher is separate
and can update the configured repository. For publication procedures see
[web operations](../README.md).
