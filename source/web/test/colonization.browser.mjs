import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStaticServer } from '../server.mjs';
import { openCollective } from '../collective.mjs';
import { treeField } from '../src/colonization/field.js';
import { growthTrace } from '../src/colonization/trace.js';
import { spatialTrace } from '../src/colonization/spatial.js';
import { pianoRows } from '../src/colonization/zero-piano.js';
import packed from '../.generated/zero-piano.js';

const modulePath = process.env.PLAYWRIGHT_MODULE;
assert.ok(modulePath, 'Set PLAYWRIGHT_MODULE to the installed playwright-core/index.mjs');
const { chromium } = await import(pathToFileURL(resolve(modulePath)).href);
const output = resolve(process.env.LAYOUT_ARTIFACT_DIR ?? '.layout-check');
mkdirSync(output, { recursive: true });
const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url), 'utf8'));
const trace = spatialTrace(growthTrace(treeField(state)));
const nodeForPrime = new Map(Array.from(trace.buds, ([node, { prime }]) => [prime, node]));
const spectrum = pianoRows(state.primes, packed);
const collective = openCollective(':memory:', { trace });
const server = createStaticServer(fileURLToPath(new URL('../dist/', import.meta.url)),
  undefined, collective.exchange);
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const unitRoots = state.vortex.roots.map(({ x, y }) => [x, y]);
const rootCount = unitRoots.length;
assert.equal(rootCount, trace.roots);
const density = state.vortex.zeros.density;
assert.equal(density.reduce((n, count) => n + count, 0), state.ordinates);
assert.ok(density.every(count => count > 0), 'the zero bank must cover the whole circle');

// Record browser resources without coupling the test to the renderer or model.
// Test waits use the original frame scheduler and never enter the pending set.
function observePage({ force2D, rootCount, unitRoots }) {
  // Listen to the actual sampler before enabling the synthetic microphone.
  const piano = { notes: [], contexts: new Set(), voices: 0, heard: false, tinted: false };
  // Follow each recording through its level, shared envelope and
  // spatializer. Compare actual node identities across sample starts.
  const edges = new WeakMap(), gains = new Map(), panners = [], outputs = new Set();
  function gainId(node) {
    if (!(node instanceof GainNode)) return null;
    if (!gains.has(node)) gains.set(node, gains.size);
    return gains.get(node);
  }
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...args) {
    const result = connect.call(this, to, ...args);
    edges.set(this, to);
    if (to instanceof PannerNode || to === this.context.destination) outputs.add(this.context);
    return result;
  };
  piano.spatial = () => panners.map(p => p instanceof PannerNode && p.panningModel === 'HRTF' &&
    edges.get(p) instanceof DynamicsCompressorNode && {
    id: panners.indexOf(p), xyz: [p.positionX.value, p.positionY.value, p.positionZ.value],
  });
  piano.isolated = () => [...outputs].every(context => piano.contexts.has(context));
  // Recover the played key from the actual recording and its detuning.
  const roots = new WeakMap();
  const bytes = Response.prototype.arrayBuffer;
  Response.prototype.arrayBuffer = async function (...args) {
    const data = await bytes.apply(this, args);
    const root = this.url.match(/\/piano\/(\d+)\.mp3$/);
    if (root) roots.set(data, Number(root[1]));
    return data;
  };
  const decode = BaseAudioContext.prototype.decodeAudioData;
  BaseAudioContext.prototype.decodeAudioData = async function (data, ...args) {
    const buffer = await decode.call(this, data, ...args);
    if (roots.has(data)) roots.set(buffer, roots.get(data));
    return buffer;
  };
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (...args) {
    const result = start.apply(this, args);
    piano.contexts.add(this.context);
    if (this.buffer?.numberOfChannels === 2 && Math.abs(this.buffer.duration - 12) < 0.1) {
      const midi = roots.get(this.buffer) + 12 * Math.log2(this.playbackRate.value);
      const gain = edges.get(this), envelope = edges.get(gain);
      panners.push(edges.get(envelope));
      piano.notes.push({ when: args[0], midi, level: gain?.gain?.value,
        component: gainId(gain), envelope: gainId(envelope) });
      piano.voices++;
      this.addEventListener('ended', () => piano.voices--, { once: true });
    }
    return result;
  };
  // Two peaks inside the former midrange and one beyond each old cutoff.
  // The stream has no connection to speakers or a physical microphone.
  const tones = [53, 711, 1093, 10037];
  const mic = { tracks: [], detected: false };
  navigator.mediaDevices.getUserMedia = async constraints => {
    const context = mic.context ??= new AudioContext();
    const sink = context.createMediaStreamDestination();
    const mix = context.createGain();
    mix.gain.value = 1 / tones.length;
    mix.connect(sink);
    for (const hz of tones) {
      const source = context.createOscillator();
      source.frequency.value = hz;
      source.connect(mix);
      source.start();
    }
    const [track] = sink.stream.getAudioTracks();
    track.getSettings = () => ({ echoCancellation: false });
    mic.tracks.push(track);
    mic.constraints = constraints;
    return sink.stream;
  };
  const read = AnalyserNode.prototype.getFloatFrequencyData;
  AnalyserNode.prototype.getFloatFrequencyData = function (bins) {
    read.call(this, bins);
    if (!mic.tracks.length) {
      if (piano.contexts.has(this.context) && bins.some(db => db > -75)) piano.heard = true;
      return;
    }
    // Require distinct peaks in a single spectrum. Allow energy to spread
    // into the adjacent bin when a tone falls between FFT centers.
    mic.detected ||= tones.every(hz => {
      const at = Math.round(hz * this.fftSize / this.context.sampleRate);
      return bins[at] > -60 && bins[at] > Math.max(bins[at - 2], bins[at + 2]) + 3;
    });
  };
  const contexts = new WeakMap();
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
    if (force2D && kind === 'webgl2') return null;
    const context = getContext.call(this, kind, ...args);
    if (context) contexts.set(this, context);
    return context;
  };

  // The zero density trace is visible. The point draw skips prime anchors.
  const draws = new WeakMap();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function ringError(i, dx, dy, radius) {
    return Math.hypot(dx - radius * unitRoots[i][0], dy + radius * unitRoots[i][1]);
  }
  const radius = (w, h) => Math.sqrt(0.618 / Math.PI) * Math.min(w, h);
  function projectRoots(gl) {
    const program = gl.getParameter(gl.CURRENT_PROGRAM);
    const position = gl.getAttribLocation(program, 'position');
    const previous = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    const xyz = new Float32Array(3 * rootCount);
    try {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.getVertexAttrib(position, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING));
      gl.getBufferSubData(gl.ARRAY_BUFFER, 0, xyz);
    } finally {
      gl.bindBuffer(gl.ARRAY_BUFFER, previous);
    }
    const uniform = name => gl.getUniform(program, gl.getUniformLocation(program, name));
    const modelView = uniform('modelViewMatrix'), projection = uniform('projectionMatrix');
    const transform = (matrix, vector) => [0, 1, 2, 3].map(row =>
      vector.reduce((sum, value, col) => sum + matrix[4 * col + row] * value, 0));
    const { clientWidth: width, clientHeight: height } = gl.canvas;
    const r = radius(width, height);
    let error = 0, angle;
    for (let i = 0; i < rootCount; i++) {
      const point = [xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2], 1];
      const [x, y, , w] = transform(projection, transform(modelView, point));
      if (!i) angle = Math.atan2(y * height, x * width);
      error = Math.max(error, ringError(i, x * width / (2 * w), -y * height / (2 * w), r));
    }
    return { width, height, angle, error, view: [...modelView] };
  }
  const drawArrays = WebGL2RenderingContext.prototype.drawArrays;
  WebGL2RenderingContext.prototype.drawArrays = function (mode, first, count) {
    // Read one frame at each stationary sample of the test clock.
    if (mode === this.POINTS && (reduced.matches || window.probe.measureRoot)) {
      window.probe.measureRoot = false;
      draws.set(this.canvas, { first, count, ...projectRoots(this) });
    }
    return drawArrays.apply(this, arguments);
  };
  const arc = CanvasRenderingContext2D.prototype.arc;
  CanvasRenderingContext2D.prototype.arc = function (x, y) {
    const draw = draws.get(this.canvas);
    if (draw && reduced.matches) {
      const dx = x - draw.width / 2, dy = y - draw.height / 2;
      if (Math.abs(Math.hypot(dx, dy) - draw.radius) < 0.001 &&
          unitRoots.some((_, i) => ringError(i, dx, dy, draw.radius) < 0.001)) draw.roots++;
      draw.dots++;
    }
    return arc.apply(this, arguments);
  };
  // A close-up can cover the whole paper. Record it before any strokes.
  const fills = new WeakMap();
  const fill = CanvasRenderingContext2D.prototype.fillRect;
  CanvasRenderingContext2D.prototype.fillRect = function (x, y, w, h) {
    if (x === 0 && y === 0 && w === this.canvas.clientWidth && h === this.canvas.clientHeight) {
      fills.set(this.canvas, this.fillStyle);
      draws.set(this.canvas, { width: w, height: h, radius: radius(w, h), roots: 0, dots: 0 });
    }
    return fill.apply(this, arguments);
  };

  // Read inside the rendering callback, while the WebGL buffer is valid.
  // The test viewport uses one device pixel per CSS pixel. Locate a solid
  // disc by its interior, avoiding the one-pixel branches and canvas edges.
  function inspectBud(canvas) {
    const ctx = contexts.get(canvas);
    function pixels(x, y, width, height) {
      if (force2D) return ctx.getImageData(x, y, width, height).data;
      const data = new Uint8Array(4 * width * height);
      ctx.readPixels(x, canvas.height - y - height, width, height, ctx.RGBA, ctx.UNSIGNED_BYTE, data);
      return data;
    }
    function hasColor(rgba) {
      for (let i = 0; i < rgba.length; i += 4) {
        const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
        if (Math.max(r, g, b) - Math.min(r, g, b) > 2) return true;
      }
      return false;
    }
    if (!piano.target) {
      const { width, height } = canvas;
      const rgba = pixels(0, 0, width, height);
      const offsets = [-2, 2, -2 * width, 2 * width, -1, 1, -width, width];
      let best = Infinity;
      for (let y = 40; y < height - 40; y++) for (let x = 40; x < width - 40; x++) {
        const i = 4 * (y * width + x);
        if (rgba[i] < 24 || rgba[i] > 140 || !offsets.every(d => rgba[i + 4 * d] === rgba[i])) continue;
        const score = Math.hypot(x - width / 2, y - height / 2);
        if (score >= best) continue;
        best = score;
        piano.target = { x, y: force2D ? y : height - 1 - y };
      }
    } else if (!piano.tinted) {
      const { x, y } = piano.target;
      piano.tinted = hasColor(pixels(x - 24, y - 24, 48, 48));
    } else if (piano.hold && !piano.voices && !piano.preview && piano.notes.length) {
      // The audio clock has finished the manual note. The frozen frame
      // clock holds the first prediction before its note is due.
      if (hasColor(pixels(0, 0, canvas.width, canvas.height))) piano.preview = piano.notes.length;
    }
  }

  const pending = new Set();
  const request = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  window.requestAnimationFrame = callback => {
    const id = request(time => {
      pending.delete(id);
      // Freeze the scene for hit testing while the audio clock keeps running.
      if (piano.hold) piano.time ??= time;
      callback(window.probe.motionTime ?? (piano.hold ? piano.time : time));
      if (piano.canvas) inspectBud(piano.canvas);
    });
    pending.add(id);
    return id;
  };
  window.cancelAnimationFrame = id => {
    pending.delete(id);
    cancel(id);
  };

  const targets = new Map();
  const kinds = new WeakMap();
  for (const name of ['ResizeObserver', 'IntersectionObserver', 'MutationObserver']) {
    window[name] = class extends window[name] {
      observe(target, ...options) {
        super.observe(target, ...options);
        kinds.set(this, name);
        if (!targets.has(this)) targets.set(this, new Set());
        targets.get(this).add(target);
      }
      unobserve(target) {
        super.unobserve(target);
        targets.get(this)?.delete(target);
        if (!targets.get(this)?.size) targets.delete(this);
      }
      disconnect() {
        super.disconnect();
        targets.delete(this);
      }
    };
  }

  window.probe = {
    mic, piano, radius,
    points: canvas => draws.get(canvas),
    context(canvas) {
      const ctx = contexts.get(canvas);
      if (ctx instanceof CanvasRenderingContext2D) return '2d';
      if (ctx instanceof WebGL2RenderingContext && !ctx.isContextLost()) return 'webgl2';
      return 'unavailable';
    },
    paper(canvas) {
      const ctx = contexts.get(canvas);
      if (ctx instanceof CanvasRenderingContext2D) return fills.get(canvas);
      const rgb = ctx.getParameter(ctx.COLOR_CLEAR_VALUE).slice(0, 3);
      return '#' + Array.from(rgb, c => Math.round(255 * c).toString(16).padStart(2, '0')).join('');
    },
    resources: () => ({
      pending: pending.size,
      observers: [...targets].map(([observer, nodes]) =>
        [kinds.get(observer), ...[...nodes].map(node => node.nodeName).sort()]).sort(),
    }),
    async frames(count) {
      for (let i = 0; i < count; i++) await new Promise(request);
    },
  };
}

const screens = [
  { name: 'square', width: 800, height: 880 },
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'mobile', width: 390, height: 844 },
  { name: 'landscape', width: 844, height: 390 },
];

// Read composited pixels so WebGL need not preserve its drawing buffer.
// Check the whole drawing for tint and the central area for moving branches.
async function capture(page, dark, moving = false) {
  const canvas = page.locator('spec-z-app canvas');
  // Pause through the public keyboard control while Chromium composites
  // a screenshot. The next render must not compete with the readback.
  const toggle = () => canvas.evaluate(el => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', cancelable: true }));
  });
  if (moving) {
    await toggle();
    await page.evaluate(() => window.probe.frames(2));
    assert.equal(await page.evaluate(() => window.probe.resources().pending), 0);
  }
  const clip = await canvas.boundingBox();
  assert.equal(await canvas.evaluate(el => window.probe.paper(el)), dark ? '#1e1e1e' : '#ffffff');
  // A software WebGL driver may still have queued frames after pause.
  const png = await page.screenshot({ clip, timeout: 120_000 });
  if (moving) await toggle();
  const stats = await page.evaluate(async ({ encoded, paper, bins }) => {
    const bytes = Uint8Array.from(atob(encoded), c => c.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
    const { width, height } = bitmap;
    const ctx = new OffscreenCanvas(width, height).getContext('2d');
    ctx.drawImage(bitmap, 0, 0);
    bitmap.close();
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const prior = window.probe.pixels;
    const comparable = prior && prior.width === width && prior.height === height && prior.paper === paper;
    // Moving a thin wire by a pixel can change both its old and new pixels.
    // Compare the amount of ink in each 32px square to detect a discontinuity.
    const columns = Math.ceil(width / 32);
    const tiles = new Float64Array(columns * Math.ceil(height / 32));
    const shades = new Set();
    const quadrants = [0, 0, 0, 0];
    let colored = 0, background = 0, foreground = 0, changed = 0, center = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = 4 * (y * width + x);
        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
        if (r === paper && g === paper && b === paper) background++;
        if (r !== g || g !== b) colored++;
        if (Math.abs(r - paper) > 12) shades.add(r);
        if (x < width / 4 || x >= 3 * width / 4 || y < height / 6 || y >= 5 * height / 6) continue;
        center++;
        const ink = (Math.abs(r - paper) + Math.abs(g - paper) + Math.abs(b - paper)) / 3;
        tiles[(y >> 5) * columns + (x >> 5)] += ink;
        // Count a half-covered pixel on a 13% opaque, antialiased wire.
        if (ink > 6) {
          foreground++;
          quadrants[2 * Number(y >= height / 2) + Number(x >= width / 2)]++;
        }
        if (comparable && Math.max(
          Math.abs(prior.pixels[i] - r), Math.abs(prior.pixels[i + 1] - g), Math.abs(prior.pixels[i + 2] - b),
        ) > 8) changed++;
      }
    }
    const drift = comparable ? tiles.reduce((sum, v, i) => sum + Math.abs(v - prior.tiles[i]), 0)
      / Math.max(1, prior.tiles.reduce((sum, v) => sum + v, 0)) : null;
    // Read the actual composited arc at every bin center. Compare
    // with both sides to distinguish the ring from nearby wires and buds.
    const radius = window.probe.radius(width, height);
    let inked = 0, contrast = 0;
    for (let i = 0; i < bins; i++) {
      const angle = 2 * Math.PI * (i + 0.5) / bins;
      const x = Math.cos(angle), y = -Math.sin(angle);
      const sample = r => {
        const u = Math.floor(width / 2 + r * x), v = Math.floor(height / 2 + r * y);
        if (u < 0 || u >= width || v < 0 || v >= height) throw new Error('Clipped zero circle');
        return Math.abs(pixels[4 * (v * width + u)] - paper);
      };
      const inside = sample(radius - 4), outside = sample(radius + 4);
      const ink = sample(radius);
      if (ink > 40) inked++;
      contrast += ink - (inside + outside) / 2;
    }
    window.probe.pixels = { pixels, tiles, width, height, paper };
    return { colored, shades: shades.size, background, foreground, quadrants, changed, center, drift,
      coverage: inked / bins, contrast: contrast / bins };
  }, { encoded: png.toString('base64'), paper: dark ? 30 : 255, bins: density.length });
  assert.ok(stats.coverage > 0.8, 'expected a visible zero circle, observed coverage ' + stats.coverage);
  assert.ok(stats.contrast > 25, 'expected the zero circle to stand out, observed contrast ' + stats.contrast);
  assert.equal(stats.colored, 0, 'a greyscale drawing must have equal channels in every pixel');
  assert.ok(stats.shades >= 16, 'expected visible tonal variation');
  // The wide landscape fixture also exposes bare pixels at the sides.
  if (clip.width > 2 * clip.height) assert.ok(stats.background > 0, 'expected exposed logo paper');
  // One-pixel curves cover a smaller fraction on larger displays.
  assert.ok(stats.quadrants.every(n => n > stats.center / 80), 'expected growth in each quadrant');
  return { png, ...stats };
}

async function verifyCanvasOnly(page) {
  assert.equal(await page.locator(
    '.annotation, svg, label, button, input, select, textarea, a[href], [data-action]',
  ).count(), 0);
  assert.equal(await page.locator('[role=button]').count(), 1);
  assert.equal(await page.locator('footer > span.footer-logo[role=button][aria-label="Ambient microphone"][tabindex="0"]').count(), 1);
  const contents = await page.locator('spec-z-app canvas').evaluate(canvas => {
    const root = canvas.getRootNode();
    const elements = [...root.querySelectorAll('*:not(link, style)')];
    // Permit a layout wrapper, while rejecting siblings and text overlays.
    return {
      shadow: root instanceof ShadowRoot,
      extra: elements.filter(el => !el.contains(canvas)).map(el => el.localName),
      text: [document.body.innerText, ...elements.map(el => el.innerText)].join('').trim(),
    };
  });
  assert.deepEqual(contents, { shadow: true, extra: [], text: '' });
}

async function verifyCollective(browser, note) {
  // A second visitor has neither the first visitor's local model nor
  // their audio session. Ask for the exact source of the played pair.
  const visitor = await browser.newContext();
  try {
    const other = await visitor.newPage();
    await other.goto(origin + '/healthz');
    assert.equal(await other.evaluate(() => localStorage.length), 0);
    const result = await other.evaluate(async source => {
      const response = await fetch('/api/memory', {
        method: 'POST', credentials: 'omit', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note: source }),
      });
      return { status: response.status, model: await response.json() };
    }, note);
    assert.equal(result.status, 200);
    const { tempo, edges } = result.model;
    assert.ok(tempo[0] > 0 && tempo[1] > 0, 'expected shared timing evidence');
    assert.ok(edges.some(([, , mass, duration]) => mass > 0 && duration > 0),
      'expected learned prime weights in a second browser context');
    console.log('Verified shared prime and timing evidence in an isolated visitor context.');
  } finally {
    await visitor.close();
  }
}

// The memory request identifies the actual bud or winning prime. Check
// the signal at each key against its share of that attack's zero spectrum.
function verifyZeroNote(parts, spatial, note) {
  if (note > 0) assert.ok(nodeForPrime.has(note), 'expected a unique bud prime on manual attack');
  const votes = note > 0 ? trace.votes[nodeForPrime.get(note)] : [{ label: -note, weight: 1 }];
  const total = votes.reduce((sum, vote) => sum + vote.weight, 0);
  const level = note > 0 ? 0.8 : 0.48;
  const keys = new Set(), gains = new Set();
  let sum = 0;
  assert.equal(parts.length, 88);
  assert.ok(Number.isFinite(parts[0].when) && Number.isInteger(parts[0].envelope));
  for (const part of parts) {
    const key = Math.round(part.midi);
    assert.ok(key >= 21 && key <= 108 && Math.abs(part.midi - key) < 1e-4,
      'expected an equal-tempered piano key from A0 through C8, received ' + part.midi);
    keys.add(key);
    assert.ok(Number.isInteger(part.component) && part.component !== part.envelope);
    gains.add(part.component);
    assert.equal(part.when, parts[0].when, 'all components must start together');
    assert.equal(part.envelope, parts[0].envelope, 'all components must share one envelope');
    const expected = level * votes.reduce((v, { label, weight }) =>
      v + weight * spectrum.get(label)[key - 21], 0) / total;
    assert.ok(part.level > 0 && Math.abs(part.level - expected) <= 1e-6 * expected,
      'wrong zero contribution for MIDI key ' + key + ' on note ' + note);
    sum += part.level;
  }
  assert.equal(keys.size, 88, 'one component per key');
  assert.equal(gains.size, 88, 'one independent level per component');
  assert.ok(Math.abs(sum - level) < 1e-6, 'wrong total component gain');
  assert.equal(spatial.length, parts.length);
  assert.ok(spatial.every(p => p && p.id === spatial[0].id),
    'all components must share one HRTF panner');
  assert.ok(spatial[0].xyz.every(Number.isFinite) && Math.hypot(...spatial[0].xyz) > 0);
}

async function verifyPiano(page, canvas, touch, recordings) {
  const exchanges = [];
  function track(request) {
    if (request.url() === origin + '/api/memory' && request.method() === 'POST') exchanges.push(request);
  }
  page.on('request', track);
  const starts = () => page.evaluate(() => window.probe.piano.notes.length);
  const waitForStarts = n => page.waitForFunction(count => window.probe.piano.notes.length >= count,
    n, { timeout: 30000 });
  const pick = () => canvas.evaluate(async el => {
    const { piano, frames } = window.probe;
    piano.canvas = el;
    if (!piano.hold) piano.time = undefined;
    piano.hold = true;
    piano.target = null;
    await frames(2);
    return piano.target;
  });
  const first = await pick();
  assert.ok(first, 'expected a visible bud to drag');
  // Approach with a button held from outside the canvas. This activates
  // browser audio without hovering a bud before the actual orbit gesture.
  const footerY = page.viewportSize().height - 1;
  await page.mouse.move(first.x, footerY);
  await page.mouse.down();
  await page.mouse.move(first.x, first.y);
  await page.mouse.up();
  await page.mouse.down();
  await page.mouse.move(first.x + 32, first.y, { steps: 3 });
  await page.mouse.up();
  await page.mouse.move(first.x, footerY);
  const target = await pick();
  assert.ok(target, 'expected a visible bud to play');
  assert.equal(recordings.length, 0, 'loading and dragging must not fetch samples');
  assert.equal(await page.evaluate(() => window.probe.piano.contexts.size), 0);
  assert.equal(await page.evaluate(() => window.probe.piano.tinted), false);

  await page.mouse.move(target.x, target.y);
  await waitForStarts(1);
  assert.ok(recordings.length > 0 && recordings.every(code => code === 200), 'expected real piano recordings');
  await page.waitForFunction(() => window.probe.piano.heard, undefined, { timeout: 15000 });
  await page.waitForFunction(() => window.probe.piano.tinted, undefined, { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.probe.mic.tracks.length), 0);

  // All 88 components share the cached piano recordings.
  const hovered = await starts();
  assert.equal(hovered, 88);
  await page.mouse.move(target.x + 0.25, target.y);
  await page.waitForFunction(() => window.probe.piano.preview, undefined, { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.probe.piano.preview), hovered,
    'a predicted bud must be lit after the manual note ends and before the first reply starts');
  assert.equal(await starts(), hovered, 'moving inside one bud must not replay it');
  if (touch) await page.touchscreen.tap(target.x, target.y);
  else {
    await page.mouse.down();
    await page.mouse.up();
  }
  await waitForStarts(hovered + 1);
  const manual = await page.evaluate(() => {
    window.probe.piano.hold = false;
    window.probe.piano.canvas = null;
    return window.probe.piano.notes.length;
  });

  // Two gestures and two replies produce four distinct attacks. Each
  // attack sums all 88 components through a single envelope and panner.
  assert.equal(manual, 2 * 88);
  await waitForStarts(manual + 2 * 88);
  const { notes, spatial } = await page.evaluate(async () => {
    await window.probe.frames(2);
    const { piano } = window.probe;
    return { notes: piano.notes, spatial: piano.spatial() };
  });
  const events = exchanges.map(request => request.postDataJSON().note).filter(Boolean).slice(0, 4);
  assert.deepEqual(events.map(note => Math.sign(note)), [1, 1, -1, -1]);
  const attacks = events.map((note, i) => {
    const start = 88 * i, end = start + 88;
    verifyZeroNote(notes.slice(start, end), spatial.slice(start, end), note);
    assert.ok(!notes[end] || notes[start].when < notes[end].when, 'successive notes require distinct onsets');
    return spatial[start];
  });
  assert.equal(new Set(events.map((_, i) => notes[i * 88].envelope)).size, 4,
    'each note needs its own envelope');
  assert.equal(new Set(attacks.map(p => p.id)).size, 4, 'each attack needs an independent spatial position');
  assert.ok(new Set(attacks.map(p => p.xyz.join(','))).size > 1, 'bud positions must vary');
  assert.equal(await page.evaluate(() => window.probe.mic.tracks.length), 0);

  const stopped = async () => {
    await page.waitForFunction(() => [...window.probe.piano.contexts].every(ctx => ctx.state === 'closed'));
    await page.evaluate(() => window.probe.frames(2));
    assert.equal(await page.evaluate(() => window.probe.resources().pending), 0);
  };
  await canvas.press('Space');
  await stopped();
  const updates = exchanges.filter(request => request.postDataJSON().train);
  assert.equal(updates.length, 1, 'two gestures and automatic replies must teach just one transition');
  assert.equal((await updates[0].response())?.status(), 200);
  await verifyCollective(page.context().browser(), updates[0].postDataJSON().before);
  await canvas.press('Space');
  await page.mouse.move(target.x, footerY);
  const rearm = await pick();
  assert.ok(rearm, 'expected a bud after resuming');
  const before = await starts();
  await page.mouse.move(rearm.x, rearm.y);
  await waitForStarts(before + 1);
  // Simulate hiding this page without relying on headless tab focus.
  const hidden = await page.evaluate(() => {
    const { piano } = window.probe;
    piano.hold = false;
    piano.canvas = null;
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    return piano.notes.length;
  });
  await stopped();
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(at => performance.now() - at > 2000, await page.evaluate(() => performance.now()));
  assert.equal(await starts(), hidden, 'returning to a page must not restart predictions');
  console.log('Verified sampled piano, internal spectrum and bud color on hover, then', touch ? 'tap' : 'click',
    'and a visible forecast before playback, two predicted piano replies, pause and visibility cleanup');

  // A new document has a new performance clock and no live predictor.
  // One fresh gesture cannot teach a transition, so any evidence it
  // saves must have survived the previous document.
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('colonization.memory.v4')));
  const learned = await saved();
  assert.ok(learned?.edges.length && learned.tempo[0] > 0 && learned.tempo[1] > 0,
    'the two manual gestures must persist prime and timing evidence');
  await page.mouse.move(1, footerY);
  const requests = recordings.length;
  await page.reload();
  await verifyLayout(page, false);
  const fresh = await pick();
  assert.ok(fresh, 'expected a bud on a fresh page');
  assert.equal(await starts(), 0);
  assert.equal(recordings.length, requests, 'restoring memory must not load the piano');
  assert.equal(await page.evaluate(() => window.probe.mic.tracks.length), 0);
  // Activate audio away from the canvas, then play exactly one bud.
  await page.mouse.click(1, footerY);
  await page.mouse.move(fresh.x, fresh.y);
  await waitForStarts(1);
  await canvas.press('Space');
  await stopped();
  const restored = await saved();
  page.off('request', track);
  assert.equal(exchanges.filter(request => request.postDataJSON().train).length, 1,
    'neither a new phrase nor reloading an old local model may replay prior training');
  for (const request of exchanges) {
    assert.doesNotMatch(request.postData(), /"(?:edges|tempo|savedAt|audio|spectrum|pointer|user|device|session|cookie)"/i);
    assert.equal(await request.headerValue('cookie'), null);
  }
  assert.ok(restored.savedAt > learned.savedAt);
  const prior = new Map(learned.edges.map(([p, q, ...stat]) => [p + '/' + q, stat]));
  assert.equal(restored.edges.length, prior.size, 'no transition may bridge two sessions');
  function checkDecay([mass, moment], [prevMass, prevMoment]) {
    assert.ok(mass > 0 && mass < prevMass, 'the saved evidence should decay between visits');
    assert.ok(Math.abs(moment / mass - prevMoment / prevMass) < 1e-8,
      'time away must not be learned as a musical interval');
  }
  checkDecay(restored.tempo, learned.tempo);
  for (const [p, q, ...stat] of restored.edges) checkDecay(stat, prior.get(p + '/' + q));
  await page.evaluate(() => {
    window.probe.piano.hold = false;
    window.probe.piano.canvas = null;
  });
  await canvas.press('Space');
  console.log('Verified silent reload, a fresh piano gesture and decayed prime and timing memory.');
}

async function verifyMicrophone(page, canvas, touch) {
  const logo = page.locator('footer > .footer-logo');
  const states = () => page.evaluate(() => window.probe.mic.tracks.map(track => track.readyState));
  const active = () => page.locator('footer > .footer-logo[aria-pressed=true]').waitFor({ timeout: 15000 });
  assert.deepEqual(await states(), [], 'neither loading nor orbiting may request audio');
  assert.equal(await logo.getAttribute('aria-pressed'), 'false');
  await canvas.press('m');
  await active();
  await page.waitForFunction(() => window.probe.mic.detected, undefined, { timeout: 15000 });
  assert.deepEqual(await states(), ['live']);
  assert.ok(await page.evaluate(() => window.probe.piano.isolated()), 'microphone must never reach panners or speakers');
  assert.equal(await page.evaluate(() => window.probe.mic.constraints.video), false);
  if (touch) await logo.tap();
  else await logo.click();
  assert.deepEqual(await states(), ['ended']);
  assert.equal(await logo.getAttribute('aria-pressed'), 'false');

  await logo.press('Enter');
  await active();
  await canvas.press('Space');
  await page.evaluate(() => window.probe.frames(2));
  assert.deepEqual(await states(), ['ended', 'ended'], 'pause must release capture');
  await canvas.press('Space');
  await page.evaluate(() => window.probe.frames(2));
  assert.deepEqual(await states(), ['ended', 'ended'], 'resuming must require a new opt-in');
  await logo.press('Space');
  await active();
  assert.deepEqual(await states(), ['ended', 'ended', 'live']);
  // Leave capture running for the presentation replacement test.
}

async function verifyLayout(page, dark) {
  const { width, height } = page.viewportSize();
  const bar = width <= 560 ? 62 : 80;
  const canvas = page.locator('spec-z-app canvas');
  await canvas.waitFor();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await window.probe.frames(4);
  });
  assert.equal(await page.locator('canvas').count(), 1);
  assert.equal(await canvas.getAttribute('aria-label'), 'Space colonization in three dimensions');
  assert.deepEqual(await canvas.boundingBox(), { x: 0, y: 0, width, height: height - bar });
  const footer = page.locator('body > footer');
  const mark = footer.locator('span.footer-logo');
  assert.deepEqual(await footer.boundingBox(), { x: 0, y: height - bar, width, height: bar });
  assert.deepEqual(await mark.boundingBox(), {
    x: (width - 48) / 2, y: height - (bar + 48) / 2, width: 48, height: 48,
  });
  assert.equal(await footer.evaluate(el => getComputedStyle(el).backgroundColor),
    dark ? 'rgb(30, 30, 30)' : 'rgb(255, 255, 255)');
  const position = await mark.evaluate(el => getComputedStyle(el, '::before').backgroundPositionX);
  assert.equal(position, dark ? '0%' : '100%');
  await verifyCanvasOnly(page);
}

async function verifyReplacement(page, baseline) {
  const result = await page.locator('canvas').evaluate(async canvas => {
    const host = document.querySelector('spec-z-app');
    const footer = document.querySelector('footer');
    const logo = footer.querySelector('.footer-logo');
    const retained = () => document.querySelector('footer') === footer && footer.firstElementChild === logo;
    const old = canvas.getRootNode();
    const active = window.probe.resources();
    let lifetime;
    host.present(signal => {
      lifetime = signal;
      return document.createElement('aside');
    });
    const fresh = host.firstElementChild.shadowRoot;
    const released = old !== fresh && !old.host.isConnected && !canvas.isConnected &&
      !canvas.width && !canvas.height && fresh.childElementCount === 1 &&
      fresh.firstElementChild.matches('aside') && !lifetime.aborted && retained();
    const immediate = window.probe.resources();
    const key = new KeyboardEvent('keydown', { key: ' ', cancelable: true });
    const inert = canvas.dispatchEvent(key);
    await window.probe.frames(3);
    const later = window.probe.resources();
    host.clear();
    const empty = lifetime.aborted && !host.firstChild && !fresh.host.isConnected && retained();
    return { active, immediate, later, released, inert, empty };
  });
  assert.ok(result.active.pending > 0, 'replace during animation');
  assert.deepEqual(result.active.observers, [...baseline.observers, ['ResizeObserver', 'CANVAS']].sort());
  assert.deepEqual(result.immediate, baseline);
  assert.deepEqual(result.later, result.immediate);
  assert.ok(result.released && result.inert && result.empty, 'only the original footer and logo survive');
  await page.waitForFunction(() => [...window.probe.piano.contexts].every(ctx => ctx.state === 'closed'),
    undefined, { timeout: 15000 });
  await page.locator('.footer-logo').click();
  await page.keyboard.press('m');
  assert.deepEqual(await page.evaluate(() => window.probe.mic.tracks.map(track => track.readyState)),
    ['ended', 'ended', 'ended'], 'replacement stops capture and removes the controls');
  await page.evaluate(() => window.probe.mic.context.close());
  assert.equal(await page.locator('.footer-logo[role=img][aria-label=Logo]:not([tabindex]):not([aria-pressed]):not([aria-disabled])').count(), 1);
  assert.equal(await page.locator('.drawing, .annotation, canvas, svg, aside').count(), 0);
  console.log('Verified four simultaneous ambient peaks, opt-in capture, shutdown and logo restoration.');
}

// Hold the vortex and growth still while measuring the manual camera orbit.
// Chromium generates real pointer capture and the automatic loss on lift.
async function verifyTouchCoast(page, canvas) {
  const session = await page.context().newCDPSession(page);
  const pause = () => canvas.evaluate(el =>
    el.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', cancelable: true })));
  await pause();
  await page.evaluate(() => window.probe.frames(2));
  assert.equal(await page.evaluate(() => window.probe.resources().pending), 0);
  await canvas.evaluate(el => {
    const gl = el.getContext('webgl2'), draw = gl.drawArrays;
    const angles = window.probe.touchCoast = [];
    el.addEventListener('pointerup', event => {
      if (event.pointerType !== 'touch') return;
      gl.drawArrays = function (mode, ...args) {
        if (mode === gl.POINTS) {
          const program = gl.getParameter(gl.CURRENT_PROGRAM);
          const view = gl.getUniform(program, gl.getUniformLocation(program, 'modelViewMatrix'));
          angles.push(Math.atan2(-view[8], view[0]));
        }
        return draw.call(this, mode, ...args);
      };
    }, { once: true });
  });
  try {
    const touch = (type, x) => session.send('Input.dispatchTouchEvent', {
      type, touchPoints: x === undefined ? [] : [{ x, y: 240, id: 1 }],
    });
    await touch('touchStart', 500);
    await touch('touchMove', 450);
    await touch('touchMove', 400);
    await touch('touchEnd');
    const angles = await page.evaluate(async () => {
      await window.probe.frames(8);
      return window.probe.touchCoast;
    });
    assert.ok(angles.length >= 4, 'expected frames after touch release');
    const travel = angles.at(-1) - angles[0];
    const turn = Math.atan2(Math.sin(travel), Math.cos(travel));
    assert.ok(turn > 0.001, 'expected continued rotation in the swipe direction');
    console.log('Verified touch momentum in WebGL', { frames: angles.length, radians: turn });
  } finally {
    await session.detach();
    await canvas.evaluate(el => {
      delete el.getContext('webgl2').drawArrays;
      delete window.probe.touchCoast;
    });
    await pause();
  }
}

async function verifyPresentation(browser, force2D) {
  const page = await browser.newPage({
    viewport: { width: 800, height: 600 }, hasTouch: !force2D, colorScheme: 'light', reducedMotion: 'no-preference',
  });
  page.setDefaultTimeout(120_000);
  const errors = [];
  const recordings = [];
  page.on('response', response => {
    if (/^\/piano\/\d+\.mp3$/.test(new URL(response.url()).pathname)) recordings.push(response.status());
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error' || /content security policy/i.test(message.text()))
      errors.push(message.text());
  });
  let control = true;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin) {
      if (control && route.request().resourceType() === 'script')
        return route.fulfill({ contentType: 'text/javascript', body: '' });
      return route.continue();
    }
    errors.push('Unexpected external request to ' + url.origin);
    return route.abort();
  });
  // Measure browser automation on the same document with no application
  // script. Playwright may install its own observer on the document.
  await page.addInitScript(observePage, { force2D, rootCount, unitRoots });
  assert.equal((await page.goto(origin)).status(), 200);
  assert.equal(page.url(), origin + '/spec-z-the-prime-spectrum-of-the-ring-of-integers/');
  await page.screenshot();
  const baseline = await page.locator('spec-z-app').evaluate(host => {
    if (host.firstChild) throw new Error('Control document mounted a presentation');
    return window.probe.resources();
  });
  console.log('Browser control without application code', baseline);
  assert.equal(baseline.pending, 0);
  for (const observer of baseline.observers) assert.deepEqual(observer, ['MutationObserver', '#document']);
  control = false;
  await page.reload();
  await verifyLayout(page, false);
  const canvas = page.locator('spec-z-app canvas');
  const context = await canvas.evaluate(el => window.probe.context(el));
  assert.equal(context, force2D ? '2d' : 'webgl2');
  // Compare the same 100 ms of physical motion on both renderers.
  // Compositing and decoding screenshots can cost several extra frames
  // on a software GPU. Do not count that time as motion of the tree.
  await page.evaluate(async () => {
    window.probe.motionTime = performance.now();
    await window.probe.frames(2);
  });
  const sample = () => canvas.evaluate(async el => {
    const probe = window.probe;
    probe.measureRoot = true;
    await probe.frames(2);
    return probe.points(el);
  });
  let prior = force2D ? undefined : await sample();
  await capture(page, false, true);
  for (let i = 0; i < 2; i++) {
    await page.evaluate(async () => {
      const probe = window.probe;
      await probe.frames(1); // The first frame after resume has zero delta.
      for (let step = 0; step < 6; step++) {
        probe.motionTime += 1000 / 60;
        await probe.frames(1);
      }
    });
    if (!force2D) {
      const current = await sample();
      assert.deepEqual(current.view, prior.view, 'the idle camera stays fixed');
      const delta = current.angle - prior.angle;
      const turn = Math.atan2(Math.sin(delta), Math.cos(delta));
      assert.ok(Math.abs(turn - state.vortex.spin / 10) < 1e-6, 'root phase follows the vortex clock');
      prior = current;
    }
    const { changed, center, drift } = await capture(page, false, true);
    console.log(context, { changed, center, drift });
    assert.ok(changed > 16, 'branches must move');
    assert.ok(drift !== null && drift < 0.25, 'the projected branches must stay locally continuous');
    await verifyCanvasOnly(page);
  }
  await page.evaluate(() => { delete window.probe.motionTime; });
  if (!force2D) await verifyTouchCoast(page, canvas);
  await verifyPiano(page, canvas, !force2D, recordings);
  await verifyMicrophone(page, canvas, !force2D);
  await verifyReplacement(page, baseline);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await canvas.press('m');
  const disabled = page.locator('.footer-logo[aria-disabled=true]');
  await disabled.click({ force: true });
  assert.equal(await page.evaluate(() => window.probe.mic.tracks.length), 0, 'reduced motion needs no audio');
  for (const { name, width, height } of screens) {
    await page.setViewportSize({ width, height });
    for (const colorScheme of ['light', 'dark']) {
      const dark = colorScheme === 'dark';
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await verifyLayout(page, dark);
      const still = await capture(page, dark);
      const draw = await canvas.evaluate(el => window.probe.points(el));
      const clip = await canvas.boundingBox();
      assert.deepEqual([draw.width, draw.height], [clip.width, clip.height], 'expected a draw after resizing');
      if (force2D) {
        assert.ok(draw.dots > 0, 'expected visible terminal buds');
        assert.equal(draw.roots, 0, 'Canvas must omit all root dots');
      } else {
        assert.equal(draw.first, rootCount, 'WebGL must skip every root in the point pass');
        assert.equal(draw.count, trace.buds.size, 'WebGL must draw all mature terminal buds');
        assert.ok(draw.error < 0.001, name + ' maximum root projection error in CSS pixels: ' + draw.error);
      }
      await canvas.evaluate(el => {
        el.dispatchEvent(new WheelEvent('wheel', { deltaY: 900 }));
        el.dispatchEvent(new KeyboardEvent('keydown', { key: '-' }));
      });
      await page.evaluate(() => window.probe.frames(6));
      assert.ok(still.png.equals((await capture(page, dark)).png), name + ' reduced motion should be still');
      assert.equal(await page.evaluate(() => window.probe.resources().pending), 0);
      if (!force2D)
        await page.screenshot({ path: join(output, 'colonization-' + name + '-' + colorScheme + '.png') });
    }
  }
  assert.deepEqual(errors, [], 'browser errors in ' + context);
  await page.close();
}

let browser;
try {
  browser = await chromium.launch({
    headless: true,
    // Exercise the CPU fallback directly, avoiding an extra layer of
    // emulated GPU acceleration for Canvas 2D under SwiftShader.
    args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader', '--disable-accelerated-2d-canvas',
      '--disable-lcd-text', '--force-color-profile=srgb'],
  });
  await verifyPresentation(browser, false);
  await verifyPresentation(browser, true);
  console.log('Verified WebGL2 and Canvas2D rendering, visible zero density, transparent prime anchors, greyscale, canvas-only layout, motion and clean replacement.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  collective.close();
}
