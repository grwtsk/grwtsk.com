# Local MIDI and headless inspection

The monitor is a separate loopback application. The public site serves
neither this monitor nor an MCP endpoint. The local
[MCP server](../scripts/mcp.mjs) accepts stdio requests.
Selection and MIDI export work without live playback.

## Monitor controls

Enter positive decimal heights separated by spaces or commas. Each line
is one beat. Select a numbered beat to inspect the set and its piano keys.
Save MIDI writes a single pass as a format 0 file for import into Logic.
Loop repeats live playback. Keep the browser foregrounded for reliable timing.

For live use on macOS, open Audio MIDI Setup → Window → Show MIDI Studio,
open IAC Driver, enable Device is online and make sure a bus exists.
In Chrome, choose Connect MIDI and select that bus. Select and arm a piano
software instrument in Logic with the bus enabled as an input. Record in
Logic and press Play here. Avoid sending Logic output back into that bus.
The browser sends channel 1 and supplies no internal synthesizer or MIDI clock.
Set Logic to the same BPM for editing on its grid.

### Local MCP

From the repository root run `npm --prefix source/web run build:monitor`.
Use `node` as the stdio command and the absolute path printed below as
its single argument. The monitor uses its own `.monitor/` output directory.

```sh
node -p "require('node:path').resolve('source/web/scripts/mcp.mjs')"
```

Open http://127.0.0.1:8788 in one Chrome tab while the client is running.
Connect MIDI there. The loopback monitor displays the score and acknowledges
transport commands. The public site does not listen for MCP commands.
For manual playback without a client, run `node scripts/mcp.mjs` from
`source/web` and leave stdin open.

Call `inspect` for exact signed classes, the support generator, the
complementary open and [local coefficients](../src/k-theory/README.md).
It takes the frame and ranking options plus optional `depth` (1–64,
default 2). Omit `bpm` for this operation. It requires no browser or MIDI
device. For example, two one-point frames with limit 2 give the class
`[[2, "2"]]`, closed set `[2]`, open set `[0]`, and residue 2 modulo 4.

Call `select` for sets and MIDI mappings, `export_midi` for base64 MIDI or `play` for live
playback. Only play accepts an optional boolean `loop`. Call `stop` with {}.

```json
{"frames":[["14.13472514173469","21.02203963877155"],["25.01085758014569"]],"precision":24,"limit":300,"count":8,"bpm":72}
```

The example uses the default numeric options for MIDI. Precision is 4–80 significant digits
of the ranking score with 18 extra working digits. Heights are strings with
up to 12 integer and 80 fractional digits. No zero validation or missing
digits are inferred. Supply up to 256 beats and 512 heights total.

For each frame rank primes p up to limit (2–1000) by descending mean of
−cos(γ log p), breaking ties by smaller p. Take count (1–32) closed points
(p). This is a musical selection rule over enumerated primes. Only closed points receive keys. The generic
point (0) remains available in the arithmetic inspection. Each key is 21 + (p mod 88). Shared keys sound once
with velocity round(55 + 30 × strongest score) plus 12 per extra prime.
For C extra primes across keys, CC11 is 91 + 6C and duration is 65 + 5C
percent of one beat. MIDI values cap at 127 and duration at 95 percent.
Stop restores CC11 to 127. Tempo ranges from 30 to 240 BPM.

## Ownership

[Selection](../src/k-theory/selection.js) owns heights, precision and
the ranking rule. [Inspection](../src/k-theory/inspect.js) and the
[MIDI projection](../src/score.js) use that same immutable state.
[Transport](../src/player.js) owns timers and held keys. The local
[entry](../src/monitor.js) and [stylesheet](../src/instrument.css)
are bundled by the monitor's [own build](vite.config.mjs).

Run the [monitor tests](../test/monitor.test.mjs) after changing
the mapping. They use synthetic events and do not contact a physical
instrument. The [K₀ tests](../test/k-theory.test.mjs) check that key
collisions and truncated residues cannot change the source class.
