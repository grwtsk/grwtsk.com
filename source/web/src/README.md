# From K₀ to a presentation

Begin with the [arithmetic state](k-theory/README.md). For each closed
point, decide whether your projection needs multiplicity, support alone
or a local coefficient at a chosen depth. Preserve the source class.
Changing a projection should leave arithmetic, numerical inputs and
offline records untouched.

## What survives a change

Only the fixed footer and original static logo are reserved. The
[template](../../generator/templates/homepage.html) places them outside
`<spec-z-app>`. [main.js](main.js) registers that element and leaves it
empty. There is no loading screen, canvas, control panel, automatic
selection, playback handler or keyboard shortcut. The logo is a
`span.footer-logo` with no interactive behavior.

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

For example, this isolated test briefly mounts a surface and releases
it. The public entry performs neither operation at startup.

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

The [public build](../vite.config.mjs) excludes the
[optional piano and helix](chamber/README.md), their styles, workers, samples
and spectral bank. The [local MIDI monitor](../monitor/README.md) has
its own entry and build output. The [browser check](../test/layout.browser.mjs)
exercises the public shell.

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

The empty host has no frame, cursor, bank or audio state. To inspect a
class without a presentation, use the [K₀ example](k-theory/README.md#worked-example)
or the [local inspection tool](../monitor/README.md#local-mcp). Neither
requires a running visual projection.

[Source map](../../README.md) · [Verification](../test/README.md)
