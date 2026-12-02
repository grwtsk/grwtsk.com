# grwtsk.com

The public website has one page. The embedded template and generator
constants supply the reading. The server adds the daily traffic count.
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
| Change the design | [Templates](source/generator/templates/README.md) and [stylesheet](source/generator/assets/README.md) |
| Understand how it works | [Architecture](source/README.md) |

## The four rules to remember

1. Edit homepage copy in its template or generator. Record offline correspondence in `source/data/`.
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

## How the site behaves

- Select **Settings** after the imagery subtitle or use the half-inch footer logo to open **Reading settings**. This dialog
  holds the reading mode, text size, spacing and line length controls. Light
  pairs light imagery with a light background. Dark pairs direct testimony
  with a dark background. The bold phrase beneath the heading switches to the
  other reading. Print preserves the selected wording.
- The initial **Automatic** setting currently selects direct testimony. It has
  fewer counted speech features (14 versus 20) and fewer modeled keyboard
  points (63 versus 107). Individual effort depends on the reader. The primary
  heading uses one-inch serif type at standard size.
- A contents list links to seven sections, including Orthodox reflection,
  the movement disorder, anatomy, comprehension, the comparison and its sources.
  Readers can open optional detail. The comparison tables give an illustrative
  speech-feature count and a four-finger keyboard model for both wordings.
  The proposed communication profile describes what a speaker and listener
  could report about a particular exchange.
- Skip links lead to the main reading and the comparison. The imagery subtitle
  and analysis headings link back to the statement at `#primary-header`.
  The daily traffic count, Pacific date, counting method, Google Tag Manager
  container ID and copyright appear in the body. The footer also links to
  [grwtsk/math](https://github.com/grwtsk/math).

## Local commands

Run these from the repository root. The
[setup instructions](source/web/README.md#first-time-setup) explain the required
C++, Rust and Node tools.

```sh
npm --prefix source/web ci
npm --prefix source/web run dev
```

Open the local address printed by Vite. Press Ctrl+C to stop. After editing
embedded templates, copy or CSS, regenerate the site and restart the dev command.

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
  web/        Vite homepage build, HTTP service and daily traffic count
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
