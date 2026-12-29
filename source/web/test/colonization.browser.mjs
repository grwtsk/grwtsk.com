import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStaticServer } from '../server.mjs';
import { openCollective } from '../collective.mjs';
import { treeField } from '../src/colonization/field.js';
import { PerspectiveCamera } from 'three';
import { frameCamera } from '../src/colonization/camera.js';
import { drawingGeometry } from '../src/colonization/render.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';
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

// Record browser resources without coupling the test to the renderer or model.
// Test waits use the original frame scheduler and never enter the pending set.
function observePage({ force2D, rootCount, unitRoots }) {
  // Listen to the actual sampler before enabling the synthetic microphone.
  const piano = { notes: [], contexts: new Set(), heard: false, tinted: false };
  // Follow each recording through its level, shared envelope and
  // spatializer. Compare actual node identities across sample starts.
  const edges = new WeakMap(), gains = new Map(), panners = [], outputs = new Set();
  function gainId(node) {
    if (!(node instanceof GainNode)) return null;
    if (!gains.has(node)) gains.set(node, gains.size);
    return gains.get(node);
  }
  // A recording may feed multiple buds. Retain connection order across
  // shared sample cursors so each envelope can be checked independently.
  let componentIndex = 0;
  const routes = new WeakMap();
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...args) {
    const result = connect.call(this, to, ...args);
    edges.set(this, to);
    if (this instanceof AudioBufferSourceNode && to instanceof GainNode) {
      if (!routes.has(this)) routes.set(this, []);
      routes.get(this).push({ gain: to, index: componentIndex++ });
    }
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
      for (const { gain, index } of routes.get(this)) {
        const envelope = edges.get(gain);
        panners[index] = edges.get(envelope);
        piano.notes[index] = { when: args[0], midi, level: gain.gain.value,
          component: gainId(gain), envelope: gainId(envelope) };
      }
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

  // Check the projected coordinates even though the point pass skips all roots.
  const draws = new WeakMap();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function ringError(i, dx, dy, radius) {
    return Math.hypot(dx - radius * unitRoots[i][0], dy + radius * unitRoots[i][1]);
  }
  const radius = () => Math.sqrt(0.6118 * innerWidth * innerHeight / Math.PI);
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
  // A sounding bud must appear in color where it meets the square.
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
    const { x, y } = piano.target;
    piano.tinted ||= hasColor(pixels(Math.floor(x) - 3, Math.floor(y) - 3, 7, 7));
  }

  const pending = new Set();
  const request = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  window.requestAnimationFrame = callback => {
    const id = request(time => {
      pending.delete(id);
      callback(window.probe.motionTime ?? time);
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
  const stats = await page.evaluate(async ({ encoded, paper }) => {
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
    // Check the shadow for an unintended outline. Branches and buds can
    // cross it, so compare its average contrast to the adjacent circles.
    const radius = window.probe.radius() * width / innerWidth;
    const bins = Math.ceil(2 * Math.PI * radius);
    let contrast = 0, visible = 0;
    for (let i = 0; i < bins; i++) {
      const angle = 2 * Math.PI * (i + 0.5) / bins;
      const x = Math.cos(angle), y = -Math.sin(angle);
      const sample = r => {
        const u = Math.floor(width / 2 + r * x), v = Math.floor(height / 2 + r * y);
        if (u < 0 || u >= width || v < 0 || v >= height) return undefined;
        return Math.abs(pixels[4 * (v * width + u)] - paper);
      };
      const inside = sample(radius - 4), outside = sample(radius + 4);
      if (inside === undefined || outside === undefined) continue;
      visible++;
      contrast += sample(radius) - (inside + outside) / 2;
    }
    window.probe.pixels = { pixels, tiles, width, height, paper };
    return { colored, shades: shades.size, background, foreground, quadrants, changed, center, drift,
      contrast: contrast / visible };
  }, { encoded: png.toString('base64'), paper: dark ? 30 : 255 });
  assert.ok(stats.contrast < 25, 'expected a transparent root circle, observed contrast ' + stats.contrast);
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

// Compute the entering buds independently of the contact tracker at
// stationary camera angles. Use the mature geometry without fluid motion.
function projectedBuds(yaw) {
  const geometry = drawingGeometry(trace), camera = new PerspectiveCamera();
  const scale = frameCamera(camera, 800, 520, yaw, 0.075);
  geometry.projection.frame(800, 520, camera, scale);
  geometry.update(visibleAt(trace, trace.duration), false);
  const dots = geometry.projection.visible();
  geometry.dispose();
  return dots;
}

function verifyZeroNote(parts, spatial, node, groupSize) {
  const votes = trace.votes[node];
  const total = votes.reduce((sum, vote) => sum + vote.weight, 0);
  const level = 0.8 / groupSize;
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
      'wrong zero contribution for MIDI key ' + key + ' on bud ' + node);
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
    if (request.url() === origin + '/api/memory') exchanges.push(request);
  }
  page.on('request', track);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await verifyLayout(page, false);
  const before = recordings.length;
  const starts = () => page.evaluate(() => window.probe.piano.notes.length);
  const frames = () => page.evaluate(() => window.probe.frames(3));
  const inside = d => Math.hypot(Math.max(0, Math.abs(d.x - 400) - 33.8),
    Math.max(0, Math.abs(d.y - 260) - 33.8)) <= d.radius;
  let dots = projectedBuds(0.22);
  const target = dots.find(d => d.x > 100 && d.x < 700 && d.y > 100 && d.y < 420 && !inside(d));
  await page.mouse.move(target.x, target.y);
  if (touch) await page.touchscreen.tap(Math.round(target.x), Math.round(target.y));
  else await page.mouse.click(target.x, target.y);
  await frames();
  assert.equal(recordings.length, before, 'hover and tap cannot request piano samples');
  assert.equal(await starts(), 0);
  let count = 0;
  async function turn(step) {
    const occupied = new Set(dots.filter(inside).map(d => d.node));
    dots = projectedBuds(0.22 + step * 0.05);
    const contacts = dots.filter(d => inside(d) && !occupied.has(d.node));
    assert.ok(contacts.length);
    await canvas.evaluate((el, { x, y }) => {
      const { piano } = window.probe;
      piano.canvas = el;
      piano.target = { x, y };
      piano.tinted = false;
      // One keyboard tap between animation frames turns exactly 0.05 radians.
      for (const type of ['keydown', 'keyup'])
        el.dispatchEvent(new KeyboardEvent(type, { key: 'ArrowRight', cancelable: true }));
    }, contacts[0]);
    await page.waitForFunction(n => window.probe.piano.notes.length >= n,
      count + contacts.length * 88, { timeout: 30000 });
    await frames();
    const { notes, spatial, tinted } = await page.evaluate(() => {
      const { piano } = window.probe;
      return { notes: piano.notes, spatial: piano.spatial(), tinted: piano.tinted };
    });
    assert.ok(tinted, 'the entering bud must light up at its projected position');
    assert.equal(notes.length, count + contacts.length * 88);
    assert.equal(new Set(notes.slice(count).map(n => n.when)).size, 1, 'simultaneous contact time');
    for (const { node } of contacts) {
      verifyZeroNote(notes.slice(count, count + 88), spatial.slice(count, count + 88), node, contacts.length);
      count += 88;
    }
    assert.equal(new Set(notes.map(n => n.envelope)).size, count / 88);
    assert.equal(new Set(spatial.map(p => p.id)).size, count / 88);
    await frames();
    assert.equal(await starts(), count, 'holding a contact must not repeat the attack');
  }
  await turn(1);
  await turn(2);
  await turn(3);
  assert.equal(recordings.length - before, 23, 'reuse the same 23 recordings across all attacks');
  assert.ok(recordings.every(status => status === 200));
  assert.equal(await page.evaluate(() => window.probe.mic.tracks.length), 0);

  // Resume the analyser without advancing the motion clock.
  await page.evaluate(() => {
    window.probe.piano.canvas = null;
    window.probe.motionTime = performance.now();
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForFunction(() => window.probe.piano.heard, undefined, { timeout: 15000 });
  await canvas.press('Space');
  const stopped = async () => {
    await page.waitForFunction(() => [...window.probe.piano.contexts].every(ctx => ctx.state === 'closed'));
    await frames();
    assert.equal(await page.evaluate(() => window.probe.resources().pending), 0);
  };
  await stopped();
  assert.equal(await starts(), count);
  await canvas.press('Space');
  await page.evaluate(() => { delete window.probe.motionTime; });
  // A normal orbit should also drive the square, with no direct bud selection.
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(n => window.probe.piano.notes.length > n, count, { timeout: 30000 });
  await page.keyboard.up('ArrowRight');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await stopped();
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await frames();
  page.off('request', track);
  assert.equal(exchanges.length, 0, 'automatic collisions must not train shared memory');
  console.log('Verified square entries, concurrent spatial piano notes, silent pointer selection and audio cleanup.');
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
  const square = await canvas.evaluate(el => {
    const style = getComputedStyle(el.getRootNode().host, '::after');
    return [style.width, style.height, style.mixBlendMode, style.opacity, style.pointerEvents];
  });
  assert.ok(Math.abs(parseFloat(square[0]) - 0.13 * Math.min(width, height - bar)) < 0.02);
  assert.deepEqual(square.slice(1), [square[0], 'difference', '0.13', 'none']);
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
  console.log('Verified WebGL2 and Canvas2D rendering, transparent root circle and prime anchors, greyscale, canvas-only layout, motion and clean replacement.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  collective.close();
}
