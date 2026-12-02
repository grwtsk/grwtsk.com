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

- The homepage displays a one-inch serif statement with a default-size
  subtitle. Light mode and print use a literary image of light. Dark mode
  displays the original wording. The imagery subtitle and the three analysis
  headings link to the statement at `#primary-header`. Keyboard skip links
  lead to the main reading and the first analysis. Each analysis compares
  the two editions and explains its score. The typing analysis uses the index and middle fingers
  of both hands. Expressivity places the author’s reading on one of five spokes.
  Its sign records whether attention turns toward another person or toward the self.
  The pentagon and table show each form’s distance from zero.
- System default selects the edition with the higher combined score. Speaking,
  typing, and expressivity each contribute one-third. Lower effort earns a larger
  share for speaking and typing. Greater absolute expressivity earns a larger share for meaning.
  A tie follows the device’s appearance preference. Click the
  subtitle’s “light” or “dark” word or the half-inch footer logo to cycle
  through light, dark and system. The site remembers the choice. The word
  always names the visible appearance. The main reading closes with a reflection
  on the Orthodox remembrance of death, the latest published traffic count
  with its Pacific calendar date and counting method, the Google Tag Manager
  container ID and the copyright notice. The footer holds the logo and the
  [grwtsk/math](https://github.com/grwtsk/math) link.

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
