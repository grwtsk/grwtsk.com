# grwtsk.com

**Zero Locus** is a single-page musical instrument. Each prime marks a
closed point of $\operatorname{Spec}(\mathbb Z)$. The gap to the next point
sets the rhythm. A Three.js chamber turns the resulting sound into moving
lines and lattices, with red for the past and blue for the future.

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
| Change the chamber | [Components and spectral data](source/web/src/README.md) |
| Change the HTML shell | [Templates](source/generator/templates/README.md) and [base styles](source/generator/assets/README.md) |
| Understand how it works | [Architecture](source/README.md) |

## The four rules to remember

1. Edit the chamber in `source/web/src/`. Record offline correspondence in `source/data/`.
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

Click or tap the logo centered below the drawing to play or pause the
24-hour score. The logo reverses when you press Play. Allow microphone
access so nearby sounds can shape the music and drawing. The score waits
in silence until it has a live prediction. If the prediction disappears,
the music stops and the cursor holds until a new one arrives. Drag the
drawing to rotate it or use the arrow keys to step between primes.
See the [keyboard guide](source/web/README.md#controls).

The chamber runs in the browser. With JavaScript disabled, the original
yellow page and footer logo remain. The daily traffic report is available
separately at [traffic.json](https://grwtsk.com/traffic.json).

## Local commands

Run these from the repository root. The
[setup instructions](source/web/README.md#first-time-setup) explain the required
C++, Rust and Node tools.

```sh
npm --prefix source/web ci
npm --prefix source/web run dev
```

For a private [HTTPS preview on macOS](source/web/README.md#private-https-preview-on-macos),
use `npm --prefix source/web run secure -- --trust` in place of the dev
command. Approve the local certificate in Keychain on first use. The
launcher opens the player without third-party scripts.

For development, open the local address printed by Vite. Press Ctrl+C to stop. Vite watches
the chamber source. Restart the dev command after editing Rust code,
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
