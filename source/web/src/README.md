# From K₀ to a presentation

Begin with the [arithmetic state](k-theory/README.md). For each closed
point, decide whether your projection needs multiplicity, support alone
or a local coefficient at a chosen depth. Preserve the source class.
Keep the input frames if a view needs to distinguish the observations
behind each coefficient. For example, the active drawing uses pairs of
zeros selecting the same two primes to position and weight its targets.
The [prime loop sum](colonization/vortex.js) assigns a reference mark to
each source prime. The [zero phases](colonization/zero-vortex.js) rotate
these marks and set the velocity of the helical flow. The branch starts
appear as red points on the [zero sphere](colonization/circle.js). The fluid grid,
two-way coupling, moving buds and Bézier joints belong to the view.
Changing a projection should leave arithmetic, numerical inputs and
offline records untouched.

## What survives a change

Only the fixed footer and original static logo are reserved. The
[template](../../generator/templates/homepage.html) places them outside
`<spec-z-app>`. The logo remains a static image throughout the presentation.

[Vite](../vite.config.mjs) chooses the entry for each build. The
[production entry](colonization/entry.js) imports [main.js](main.js) to
register the host and mounts the [space colonization drawing](colonization/README.md).
The canvas, grey levels, bud sizes, camera and input handlers all
belong to this view. The verification build in `.shell/` loads the
registration alone.

The [host](presentation.js) gives each mount a new shadow root and
`AbortSignal`. A replacement first clears the old mount. Clearing aborts
its signal and removes its entire subtree, including the optional
stylesheet. The same footer and logo stay in place. Keep all mutable
presentation state inside its own lifetime.

## How to replace a presentation

A caller may explicitly use `host.present(createView, stylesheetURL)`.
The factory receives the signal and returns a fresh detached element.
The stylesheet URL is optional. A plain element works. The host requires
no `toggle()` method, playback events or particular control scheme.

This example replaces any current view with a surface that tracks
its own width, then clears the host. Run it in a local preview.

```js
const host = document.querySelector('spec-z-app');
host.present(signal => {
  const surface = document.createElement('div');
  const observer = new ResizeObserver(() => {
    if (!signal.aborted) surface.dataset.width = String(surface.clientWidth);
  });
  observer.observe(surface);
  signal.addEventListener('abort', () => observer.disconnect(), { once: true });
  return surface;
});
host.clear();
```

| Responsibility | Contract |
| --- | --- |
| Start | Construct fresh state per mount and initialize connected resources inside the view. |
| Display | Use the space above the footer. Scope styles to the new root. |
| Input | A view owns its controls, accessible names, keyboard bindings and error handling. Leave the footer untouched. |
| Dispose | Bind listeners and requests to the signal. Stop timers, animation, workers and media on abort. Ignore stale completions and make repeated cleanup safe. |
| Remount | Recreate state from explicit inputs. Never transfer a cursor, controls or learned state implicitly through global objects or storage. |

To change the default view, define its entry and build inputs in
[targetFor](../vite.config.mjs). Import the host registration in that
entry. Keep view CSS inside the shadow root. For a canvas,
[canvasStage](components/canvas-stage.js) handles resizing, visibility,
frame scheduling, color scheme, reduced motion and cleanup.

The public build [generates](../scripts/prime-ordinates.cpp) six million
approximate ordinates and projects them into the
[growth inputs](colonization/README.md), [local curvature responses](colonization/bud-spectrum.js)
and [light from shared zeros](colonization/README.md#light-from-shared-zeros).
The drawing is silent. The pitch weights, raw heights, reference bank,
helix, piano recordings, helix styles and helix workers stay separate.
The drawing uses its own [frame workers](colonization/frame-worker.js). The [local MIDI monitor](../monitor/README.md)
has its own entry and output. Browser tests cover the
[bare host](../test/layout.browser.mjs) and
[active presentation](../test/colonization.browser.mjs).

## Dependency space

[dependency-space.js](domain/dependency-space.js) models finite requests
as edges from consumers to prerequisites. For requested nodes $A$ and
available nodes $B$,

$$
\operatorname{expand}(A)\subseteq B
\quad\Longleftrightarrow\quad
A\subseteq\operatorname{ready}(B).
$$

Expansion visits the requested nodes and their transitive prerequisites.
Readiness removes consumers that depend on anything missing. Reverse
reachability gives adherence, and intersecting it with expansion gives
the strongly connected component of a node. The dependency-closed sets
are Alexandrov opens. This answers a scheduling question independently
of Zariski membership. [Tests](../test/dependency-space.test.mjs) check
the equivalence on every directed relation on three nodes.

## Browser state

The view owns its growth trace and camera. Clearing the host drops the
mount without writing presentation state to storage. To inspect a
class without a presentation, use the [K₀ example](k-theory/README.md#worked-example)
or the [local inspection tool](../monitor/README.md#local-mcp). Neither
requires a running visual projection.

[Source map](../../README.md) · [Verification](../test/README.md)
