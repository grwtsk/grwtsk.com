# K-theory and the spectrum of ℤ

The [model](source/web/src/k-theory/README.md) starts with integer multiplicities
at prime ideals. Its support determines a closed set in Spec ℤ. The same
state can be restricted to an open set, inspected at a prime or projected
into a presentation.

**The homepage is intentionally blank except for the original logo in its
fixed footer.** The logo is static. The page has no controls, loading state
or playback, and the presentation host starts empty. The arithmetic model
remains available independently of the page.

## Where to work

| Goal | Start here |
| --- | --- |
| Change the arithmetic or inspect an example | [K₀, support, restrictions and local coefficients](source/web/src/k-theory/README.md) |
| Mount or clear a presentation | [Mounting and teardown](source/web/src/README.md) |
| Inspect the optional piano and helix source | [Spectral data, geometry and timing](source/web/src/chamber/README.md) |
| Change packed state or the WebAssembly projector | [Affine kernel](source/affine/README.md) |
| Inspect state over stdio, play through Logic or export MIDI | [Local tools](source/web/monitor/README.md) |
| Trace build and data boundaries | [Source map](source/README.md) |
| Run tests or check a release | [Verification](source/web/test/README.md) and [deployment](source/web/README.md#publish-and-verify) |

## Local development

After [toolchain setup](source/web/README.md#first-time-setup), run these
commands from the repository root.

```sh
npm --prefix source/web ci
npm --prefix source/web test
npm --prefix source/web run dev
```

The public site has one page. Only `source/web/dist/` is deployed as static
content. The optional piano, helix and spectral assets stay outside this build.
The [local monitor](source/web/monitor/README.md) builds separately.
A passing build checks the source. Verify the served revision separately.

## Correspondence

The [offline records](source/data/README.md) and the
[communications service](source/communications/README.md) are independent
of the public presentation. Keep the original letter and slug stable.
Record [sends](source/data/README.md#2-record-a-send) and
[responses](source/data/README.md#3-record-a-response) only after they happen.
Review [public records](source/data/README.md#4-attach-a-public-record)
before committing. Repository history may expose unpublished material.

[Software license](LICENSE) · [Writing review and operations](source/communications/README.md) · [Workflows](.github/workflows/README.md)
