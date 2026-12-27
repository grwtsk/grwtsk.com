# Build and operations scripts

| Script | Purpose |
| --- | --- |
| [generate.mjs](generate.mjs) | Compile the native tools and Wasm. Stage a fresh public document. |
| [compile-colony.mjs](compile-colony.mjs) | Read six frequency chunks and write the collision groups, their supports and the pair data to `colony.json`. |
| [export-colonization.mjs](export-colonization.mjs) | Inline the portable build, logo, styles and licenses into `.colonization/Space-Colonization.html`. |
| [mcp.mjs](mcp.mjs) | Provide headless state inspection, MIDI export and the isolated [local monitor](../monitor/README.md). |
| [generate-clock.mjs](generate-clock.mjs) | Regenerate the optional instrument's block timing from the offline reference. |
| [prepare-piano.py](prepare-piano.py) | Prepare the upright piano samples for the drawing and optional helix. |
| [verify-spectrum.py](verify-spectrum.py) | Independently check the numerical fixtures and aperture decisions. |
| [verify-day.py](verify-day.py) | Check overlap and replay for the [optional piano and helix](../src/chamber/README.md). |
| [install-traffic-publisher.sh](install-traffic-publisher.sh) and [publish-traffic.mjs](publish-traffic.mjs) | Install and operate the independent [daily report](../README.md#daily-traffic). |

## Generation

Run `npm --prefix source/web run generate` from the repository root.
The generator runs `--homepage` with a fresh output directory and reads
no correspondence. The parser and offline renderer remain available for
separate fixtures. Generation stages the document and `colony.json` in
`.generation-*` and promotes them together to `.generated/` after success.
The [Docker build](../../../Dockerfile) also runs the colony compiler
before Vite. If promotion fails,
the wrapper attempts to restore the previous directory. Keep authored
files outside both paths.

The [public build](../vite.config.mjs) writes the active
[wire drawing](../src/colonization/README.md) to `dist/`. It includes the
renderer, shell and view styles, logo and compact growth inputs from all
six million ordinates. The piano recordings and license are served
separately under `/piano/`. The raw bank, WebAssembly kernel and
instrument workers stay outside the public output.

Use `npm --prefix source/web run build:shell` to build the bare host in
`.shell/` for verification. The `export:colonization` command builds the
same drawing with relative asset paths, embeds the piano samples and writes the standalone file in
`.colonization/`. The [monitor build](../monitor/vite.config.mjs) has its
own HTML entry and writes `.monitor/`.

Generation and verification run locally. The traffic publisher is separate
and can update the configured repository. For publication procedures see
[web operations](../README.md).
