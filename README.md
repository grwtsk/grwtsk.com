# grwtsk.com

**Zero Locus** powers the 24-hour audiovisual composition on **Unknown**.
The camera travels through a three-dimensional helix, advancing one turn
and rolling $1/88$ of a rotation with each crossing. Thin lines carry
the full adaptive spectrum in 2,048 logarithmic bands. Points mark the
sounding primes and their rays follow the measured piano energy.

The automatic score draws on six million zeta ordinates to select
chords of nearby primes. You can also solo one detected prime at a time.
Each prime $q$ plays piano key $q\bmod 88$, counting from zero at A0.
Prime gaps set the rhythm. The entire spectrum shapes note velocity
through circular convolution, and frequencies outside the piano also
bend timing, tempo and pitch.

The stereo [VSCO 2 CE recordings](source/web/public/piano/LICENSE.txt)
by Simon Dalzell of Ivy Audio are distributed by Versilian Studios under CC0.

The [component guide](source/web/src/README.md) covers the geometry, Web Audio,
spectral data and dependency space derived from [grwtsk/math](https://github.com/grwtsk/math).
The offline writing tools and communications service have separate workflows.

## What do I want to do?

| Task | Where to go |
| --- | --- |
| Review communication drafts or check operations | [Writing review #11](https://github.com/grwtsk/grwtsk.com/issues/11) and [operations #6](https://github.com/grwtsk/grwtsk.com/issues/6) |
| Write an offline letter | [Add an article](source/data/README.md#1-add-a-letter) |
| Record that I sent a letter | [Record a send](source/data/README.md#2-record-a-send) |
| Record a response | [Record a response](source/data/README.md#3-record-a-response) |
| Add a public-record link to a response | [Attach a public record](source/data/README.md#4-attach-a-public-record) |
| Preview the site | [Preview and verify](source/web/README.md#preview-locally) |
| Publish or check what is live | [Deployment and recovery](source/web/README.md#publish-and-verify) |
| Change the player | [Components and spectral data](source/web/src/README.md) |
| Change the HTML shell | [Templates](source/generator/templates/README.md) and [base styles](source/generator/assets/README.md) |
| Understand how it works | [Architecture](source/README.md) |

## The four rules to remember

1. Edit the player in `source/web/src/`. Record offline correspondence in `source/data/`.
2. Writing, publication, sending and receiving a response are distinct events.
   Record only events that actually occurred, with their actual timestamps.
3. Keep the original letter and its slug stable. Append sends and add response
   files; use Git history for revisions rather than duplicate versions in source.
4. This repository and the website are public. Review documents and linked
   records before committing. A no-index directive is not access control.

## Work on offline correspondence

On GitHub, open [source/data/articles](https://github.com/grwtsk/grwtsk.com/tree/main/source/data/articles).
Find the article by its directory name. Use the pencil to edit a file, or
**Add file → Create new file** to create one. A filename containing slashes
creates the required nested path. Follow the [data instructions](source/data/README.md)
for complete, copyable file formats. Propose changes on a branch and open a
pull request. Review the diff, check [Actions](https://github.com/grwtsk/grwtsk.com/actions),
then merge the verified change into main.

A green GitHub build means the source builds and the tests pass. It does **not**
mean the public host has deployed the new version. For publication, follow
the [public verification procedure](source/web/README.md#publish-and-verify). The production generator always builds only the homepage.

## Play Zero Locus

Click or tap the GRWTSK logo in the fixed footer or press Space to play
or pause. The automatic score follows the browser’s local time, wraps
at midnight and runs without further input.

Select a point to solo its prime. Press Right Arrow to advance one prime
and Escape to rejoin the day. An MCP client can also cue primes in a
[paired tab](source/web/README.md#pair-an-mcp-client). Sound always
starts with a local gesture. See the [playback guide](source/web/README.md#controls).

The player runs in the browser. With JavaScript disabled, the page and
footer logo follow the display's color scheme. The daily traffic report is available
separately at [traffic.json](https://grwtsk.com/traffic.json).

## Local commands

Run these from the repository root. The
[setup instructions](source/web/README.md#first-time-setup) explain the required
C++, Rust and Node tools.

```sh
npm --prefix source/web ci
npm --prefix source/web run dev
```

Open the local address printed by Vite. Press Ctrl+C to stop. Vite watches
the player source. Restart the dev command after editing Rust code,
embedded templates or generator styles.

```sh
npm --prefix source/web test
npm --prefix source/web run build
npm --prefix source/web start
```

The last command serves the built site on http://localhost:3000/ by default.
Stop it with Ctrl+C. The build output is `source/web/dist/`.

## Architecture at a glance

```
source/
  communications/  Headless communication service, separate deployment
  data/       Articles, addressees and correspondence history
  parser/     C++20: YAML and CommonMark/GFM parsing
  generator/  Rust: validation, chronology, embedded HTML and CSS
  web/        Zero Locus components, spectral data, Vite build and HTTP service
```

The two canonical correspondence inputs are the [article directories](source/data/articles/README.md) and the unified [addressee taxonomy](source/data/addressees/README.md). The [offline writing proposal](source/data/OFFLINE-WRITING.md) is not implemented.

Read [source/README.md](source/README.md) for the exact maintained layout,
component responsibilities and links to detailed technical guides. The root
Dockerfile packages only the built site and production server. No live hosting
credentials, generated pages or compiler outputs belong in the repository.

If I forget the process, I can return here and select the task above. I can
also ask an assistant: "In grwtsk/grwtsk.com, follow source/data/README.md and
record the actual send or response described below. Show me the proposed
change and verification results. Do not invent facts or change the letter."

Software: [MIT license](LICENSE). Authored correspondence retains its
author's copyright.
