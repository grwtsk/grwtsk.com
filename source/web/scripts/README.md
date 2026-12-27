# Build and operations scripts

| Script | Purpose |
| --- | --- |
| [generate.mjs](generate.mjs) | Compile the native tools and Wasm. Stage a fresh public document. |
| [mcp.mjs](mcp.mjs) | Provide headless state inspection, MIDI export and the isolated [local monitor](../monitor/README.md). |
| [generate-clock.mjs](generate-clock.mjs) | Regenerate the optional instrument's block timing from the offline reference. |
| [prepare-piano.py](prepare-piano.py) | Prepare sample files for the optional instrument from the licensed source. |
| [verify-spectrum.py](verify-spectrum.py) | Independently check the numerical fixtures and aperture decisions. |
| [verify-day.py](verify-day.py) | Check overlap and replay for the [optional piano and helix](../src/chamber/README.md). |
| [install-traffic-publisher.sh](install-traffic-publisher.sh) and [publish-traffic.mjs](publish-traffic.mjs) | Install and operate the independent [daily report](../README.md#daily-traffic). |

## Generation

Run `npm --prefix source/web run generate` from the repository root.
The generator runs `--homepage` with a fresh output directory and reads
no correspondence. The parser and offline renderer remain available for
separate fixtures. Generation stages the document in `.generation-*`
and promotes it to `.generated/` after success. If promotion fails,
the wrapper attempts to restore the previous directory. Keep authored
files outside both paths.

The [public build](../vite.config.mjs) registers the empty host in `dist/`.
It includes only the document, host script, shell styles and logo. The
kernel, data fixtures, sample library, workers and presentation styles
stay outside the public output. The [monitor build](../monitor/vite.config.mjs)
has its own HTML entry and writes `.monitor/`. Changing views requires
no edit to the external publishing scripts.

Generation and verification run locally. The traffic publisher is separate
and can update the configured repository. For publication procedures see
[web operations](../README.md).
