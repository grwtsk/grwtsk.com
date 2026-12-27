# K-theory and the spectrum of ℤ

The [model](source/web/src/k-theory/README.md) starts with integer multiplicities
at prime ideals. Its support determines a closed set in Spec ℤ. The same
state can be restricted to an open set, inspected at a prime or projected
into a presentation.

The homepage projects this state into a [three-dimensional wire drawing](source/web/src/colonization/README.md).
Each of the six million stored zeta-zero ordinates selects five of the
168 primes through 1,000. Two zeros selecting the same prime count as a
collision there. When the same pair of zeros shares two primes, it links
those primes. The zeros lie on the unit sphere. Their minimum and maximum
collision levels mark the poles, and the mean level marks the equator.
The full population is centered at the origin. Cubic Bézier branches
leave the surface along inward normals. Consecutive Fibonacci ratios set
the handle lengths at every joint. Shared selections place and weight
28,056 directed targets.
A bud marks the end of a branch. Its area reflects the combined
weight of the prime targets that drove the last step. If all proposed
steps are blocked, the targets at a fork can send out separate branches
along their own directions. The model captures all 28,056 targets in 26
generations. Each fork adds its children's RGB collision counts. The
display converts the resulting mixture to greyscale. As accumulated
collision weight increases, branch width increases linearly from 1 to
4 CSS pixels and opacity increases from 13% to 87%.

The camera stays at 3.6× magnification. Drag to orbit or focus the
drawing and press Space to pause. Double-click or press R to replay growth.

Only the original logo and its fixed footer persist across presentations.
The arithmetic model can also run without a browser.

## Where to work

| Goal | Start here |
| --- | --- |
| Change the arithmetic or inspect an example | [K₀, support, restrictions and local coefficients](source/web/src/k-theory/README.md) |
| Mount or clear a presentation | [Mounting and teardown](source/web/src/README.md) |
| Change the wire drawing, target field or camera | [Space colonization](source/web/src/colonization/README.md) |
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
content. The build reads the entire frequency bank and sends the browser
a compact set of growth inputs. The raw bank, optional piano and helix
stay outside the public bundle. The
[local monitor](source/web/monitor/README.md) builds separately.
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
