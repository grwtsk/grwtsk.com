import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStaticServer } from '../server.mjs';
import { openCollective } from '../collective.mjs';
import { treeField } from '../src/colonization/field.js';
import { Color, PerspectiveCamera, Vector3 } from 'three';
import { gravityStrength } from '../src/colonization/dynamics.js';
import { rotationFlow } from '../src/colonization/flow.js';
import { frameCamera } from '../src/colonization/camera.js';
import { focusAmount } from '../src/colonization/focus.js';
import { drawingGeometry } from '../src/colonization/render.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';
import { spatialTrace } from '../src/colonization/spatial.js';
import { lightRows } from '../src/colonization/zero-light.js';
import { pianoRows } from '../src/colonization/zero-piano.js';
import local from '../.generated/bud-responses.js';
import { budResponses } from '../src/colonization/bud-spectrum.js';
import packed, { light } from '../.generated/zero-piano.js';

const modulePath = process.env.PLAYWRIGHT_MODULE;
assert.ok(modulePath, 'Set PLAYWRIGHT_MODULE to the installed playwright-core/index.mjs');
const { chromium } = await import(pathToFileURL(resolve(modulePath)).href);
const output = resolve(process.env.LAYOUT_ARTIFACT_DIR ?? '.layout-check');
mkdirSync(output, { recursive: true });
const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url), 'utf8'));
state.light = lightRows(state.primes, light);
const trace = spatialTrace(growthTrace(treeField(state)));
const responses = budResponses(state.primes, local);
const spectrum = pianoRows(state.primes, packed);
const collective = openCollective(':memory:', { trace });
const server = createStaticServer(fileURLToPath(new URL('../dist/', import.meta.url)),
  undefined, collective.exchange);
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
// Count strictly lower and higher concentrations. Their difference
// gives the midpoint of each equal-area band, including ties.
const marks = state.vortex.roots;
const strength = marks.map(m => Math.hypot(m.sumX, m.sumY) / m.count);
const unitRoots = marks.map(({ x, y }, i) => {
  const z = strength.reduce((sum, value) => sum + Math.sign(strength[i] - value), 0) / marks.length;
  const radial = Math.sqrt(1 - z * z);
  return [radial * x, radial * y, z];
});
const rootCount = unitRoots.length;
assert.equal(rootCount, trace.roots);

// Record browser resources without coupling the test to the renderer or model.
// Test waits use the original frame scheduler and never enter the pending set.
function observePage({ force2D, rootCount, unitRoots, limbCount, squareRadius }) {
  const wallNow = performance.now.bind(performance);
  // Only the deterministic motion tests drive time. Keep CPU durations in
  // the same virtual clock as rAF, independent of software rendering cost.
  performance.now = () => window.probe?.motionTime ?? wallNow();
  // The synthetic 60 Hz sequence must also advance by one completed
  // presentation per tick. Drain the software GPU here in the test only.
  const insert = WebGL2RenderingContext.prototype.fenceSync;
  WebGL2RenderingContext.prototype.fenceSync = function (...args) {
    const fence = insert.apply(this, args);
    if (window.probe.motionTime !== undefined)
      this.readPixels(0, 0, 1, 1, this.RGBA, this.UNSIGNED_BYTE, new Uint8Array(4));
    return fence;
  };
  let paced = false;
  WebAssembly.Instance = new Proxy(WebAssembly.Instance, {
    construct(target, args) {
      const instance = Reflect.construct(target, args);
      paced ||= !!(instance.exports.due && instance.exports.budget);
      return instance;
    },
  });
  const tones = { notes: [], contexts: new Set(), starts: 0, heard: false, tinted: false };
  // Trace each shared prime mix into every bud's independent acoustic path.
  const edges = new WeakMap(), controls = new Map(), outputs = new Set();
  const sources = new WeakMap(), mixes = new WeakMap();
  const ids = new Map();
  function id(node) {
    if (!ids.has(node)) ids.set(node, ids.size);
    return ids.get(node);
  }
  let analyser;
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...args) {
    const result = connect.call(this, to, ...args);
    edges.set(this, to);
    if (this instanceof OscillatorNode && to instanceof GainNode) sources.set(to, this);
    if (sources.has(this) && to instanceof GainNode) {
      if (!mixes.has(to)) mixes.set(to, []);
      mixes.get(to).push({ source: sources.get(this), gain: this });
    }
    if (to instanceof DelayNode && mixes.has(this))
      for (const part of mixes.get(this)) tones.notes.push({ ...part, mix: this, delay: to });
    if (to instanceof AnalyserNode) analyser = to;
    if (to instanceof PannerNode || to === this.context.destination) outputs.add(this.context);
    return result;
  };
  tones.isolated = () => [...outputs].every(context => tones.contexts.has(context));
  // A custom oscillator must be a pure unit cosine. Inspect the waveform
  // supplied to the browser rather than inferring its phase from its type.
  const cosines = new WeakSet(), custom = new WeakMap(), onset = new WeakMap();
  const wave = BaseAudioContext.prototype.createPeriodicWave;
  BaseAudioContext.prototype.createPeriodicWave = function (real, imag, options) {
    const result = wave.call(this, real, imag, options);
    if (options?.disableNormalization && real.length === 2 && real[0] === 0 && real[1] === 1 &&
        imag.length === 2 && imag[0] === 0 && imag[1] === 0) cosines.add(result);
    return result;
  };
  const assign = OscillatorNode.prototype.setPeriodicWave;
  OscillatorNode.prototype.setPeriodicWave = function (wave) {
    const result = assign.call(this, wave);
    custom.set(this, wave);
    return result;
  };
  const start = OscillatorNode.prototype.start;
  OscillatorNode.prototype.start = function (...args) {
    const result = start.apply(this, args);
    onset.set(this, args[0] ?? 0);
    tones.contexts.add(this.context);
    tones.starts++;
    return result;
  };
  const gate = ConstantSourceNode.prototype.start;
  ConstantSourceNode.prototype.start = function (when = 0) {
    const control = { node: this, when, ended: false };
    controls.set(edges.get(this), control);
    this.addEventListener('ended', () => { control.ended = true; }, { once: true });
    return gate.call(this, when);
  };
  tones.snapshot = limit => tones.notes.slice(0, limit).map(({ source, gain, mix, delay }) => {
    const redshift = edges.get(delay), envelope = edges.get(redshift), p = edges.get(envelope);
    const control = controls.get(envelope.gain);
    return {
      source: id(source), type: source.type, hz: source.frequency.value,
      started: onset.get(source), cosine: cosines.has(custom.get(source)),
      detune: source.detune.value, level: gain.gain.value, component: id(gain),
      mix: id(mix), unity: mix.gain.value,
      envelope: id(envelope), when: control.when, ended: control.ended, share: control.node.offset.value,
      travel: delay instanceof DelayNode && redshift instanceof GainNode && {
        id: id(delay), time: delay.delayTime.value, gain: redshift.gain.value,
      },
      spatial: p instanceof PannerNode && p.panningModel === 'HRTF' &&
        edges.get(p) instanceof DynamicsCompressorNode && {
          id: id(p), xyz: [p.positionX.value, p.positionY.value, p.positionZ.value],
        },
    };
  });
  tones.age = () => Math.min(...[...controls.values()].map(c => c.node.context.currentTime - c.when));
  // Count attempts even when the HTTP policy would block the prompt.
  let captureRequests = 0;
  navigator.mediaDevices.getUserMedia = async () => {
    captureRequests++;
    throw new Error('Unexpected media capture request');
  };
  const read = AnalyserNode.prototype.getFloatFrequencyData;
  tones.audible = () => {
    const bins = new Float32Array(analyser.frequencyBinCount);
    read.call(analyser, bins);
    return bins.some(db => db > -75);
  };
  AnalyserNode.prototype.getFloatFrequencyData = function (bins) {
    read.call(this, bins);
    if (tones.contexts.has(this.context) && bins.some(db => db > -75)) tones.heard = true;
  };
  const contexts = new WeakMap();
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
    if (force2D && kind === 'webgl2') return null;
    const context = getContext.call(this, kind, ...args);
    if (context) contexts.set(this, context);
    return context;
  };

  // Read world coordinates directly, even though the point pass skips all roots.
  const draws = new WeakMap(), wires = new WeakMap();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const silhouette = () => Math.sqrt(0.6118 * innerWidth * innerHeight / Math.PI);
  // The 800px square view has both close-to-origin and exterior buds
  // in the note circle. Inspect fully covered pixels before filtering.
  const half = Math.ceil(squareRadius), side = 2 * half, margin = 400 - half;
  const outside = (x, y) => (x + 0.5 - half) ** 2 + (y + 0.5 - half) ** 2 > squareRadius ** 2;
  let centerBlur, clearCenter;
  function sampleFocus(data, width, start, ink = data) {
    let sharp = 0, soft = 0;
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      if (outside(x, y)) continue;
      const i = 4 * ((y + start) * width + x + start);
      if (ink[i + 3] !== 255) continue;
      if (data[i] / 255 <= 0.13) sharp++;
      if (Math.abs(data[i] / 255 - 0.87) <= 1 / 255) soft++;
    }
    centerBlur = { sharp, soft };
  }
  // Out-of-focus geometry can spread onto bare paper. Verify transparency
  // before convolution, at the same time as the white point check.
  function clearInCircle(data, width, start) {
    for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
      if (outside(x, y)) continue;
      if (data[4 * ((y + start) * width + x + start) + 3] === 0) return true;
    }
    return false;
  }
  // Canvas converts the gray matte to alpha. Capture the original gray values.
  const readCanvas = CanvasRenderingContext2D.prototype.getImageData;
  CanvasRenderingContext2D.prototype.getImageData = function (...args) {
    const result = readCanvas.apply(this, args);
    if (!this.canvas.isConnected && reduced.matches && result.width === 800 && result.height === 800)
      sampleFocus(result.data, result.width, margin);
    return result;
  };
  function floats(gl, name, length) {
    const program = gl.getParameter(gl.CURRENT_PROGRAM);
    const location = gl.getAttribLocation(program, name);
    if (location < 0) return;
    const previous = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    const data = new Float32Array(length);
    try {
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.getVertexAttrib(location, gl.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING));
      if (data.byteLength > gl.getBufferParameter(gl.ARRAY_BUFFER, gl.BUFFER_SIZE))
        throw new Error('Vertex data shorter than draw range for ' + name);
      gl.getBufferSubData(gl.ARRAY_BUFFER, 0, data);
      return data;
    } finally {
      gl.bindBuffer(gl.ARRAY_BUFFER, previous);
    }
  }
  // Read the contrast component of the two endpoint attributes
  // to share an interleaved buffer. Root slots never reach the point draw.
  function ambientValues(gl, name, first, count) {
    const location = gl.getAttribLocation(gl.getParameter(gl.CURRENT_PROGRAM), name);
    if (location < 0 || gl.getVertexAttrib(location, gl.VERTEX_ATTRIB_ARRAY_SIZE) !== 4 ||
        gl.getVertexAttrib(location, gl.VERTEX_ATTRIB_ARRAY_TYPE) !== gl.FLOAT)
      throw new Error('Missing contrast and RGB attribute ' + name);
    const stride = gl.getVertexAttrib(location, gl.VERTEX_ATTRIB_ARRAY_STRIDE) / 4 || 1;
    const offset = gl.getVertexAttribOffset(location, gl.VERTEX_ATTRIB_ARRAY_POINTER) / 4 + first * stride;
    const values = floats(gl, name, offset + (count - 1) * stride + 1);
    for (let i = 0; i < count; i++) values[i] = values[offset + i * stride];
    return values.subarray(0, count);
  }
  function range(values) {
    let low = Infinity, high = -Infinity;
    for (const value of values) {
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
    return { low, high };
  }
  function sphereRoots(gl, xyz) {
    const program = gl.getParameter(gl.CURRENT_PROGRAM);
    const uniform = name => gl.getUniform(program, gl.getUniformLocation(program, name));
    const modelView = uniform('modelViewMatrix'), projection = uniform('projectionMatrix');
    const { clientWidth: width, clientHeight: height } = gl.canvas;
    // A perspective ray tangent to the sphere determines the apparent radius.
    const d = 5.8, r = silhouette(), scale = projection[5] * height / (2 * d);
    const radius = d * r / Math.hypot(r, d * scale);
    const focus = radius / Math.SQRT2;
    const angle = Math.atan2(xyz[1], xyz[0]) - Math.atan2(unitRoots[0][1], unitRoots[0][0]);
    const cos = Math.cos(angle), sin = Math.sin(angle);
    let error = 0, radialError = 0;
    for (let i = 0; i < rootCount; i++) {
      const [x, y, z] = unitRoots[i];
      const norm = Math.hypot(xyz[3 * i], xyz[3 * i + 1], xyz[3 * i + 2]);
      radialError = Math.max(radialError, Math.abs(norm - radius));
      error = Math.max(error, Math.hypot(
        xyz[3 * i] - radius * (x * cos - y * sin),
        xyz[3 * i + 1] - radius * (x * sin + y * cos),
        xyz[3 * i + 2] - radius * z,
      ));
    }
    return { width, height, angle, error, radialError, positions: [...xyz], view: [...modelView], radius, focus,
      focusRadius: uniform('focusRadius'), rim: uniform('sphereRadius'),
      maskDrawn: gl.getFragDataLocation(program, 'focusCoverage') === 1 &&
        gl.getParameter(gl.DRAW_BUFFER1) === gl.COLOR_ATTACHMENT1 };
  }
  // Only the spherical focus pass may draw a full-screen triangle. Keep
  // rejecting other geometry, even during a moving frame.
  const overlays = new WeakSet();
  function checkTriangles(gl, mode, count) {
    if (mode !== gl.TRIANGLES && mode !== gl.TRIANGLE_STRIP && mode !== gl.TRIANGLE_FAN) return;
    if (mode === gl.TRIANGLES && count === 3) {
      const program = gl.getParameter(gl.CURRENT_PROGRAM);
      const uniform = name => gl.getUniformLocation(program, name);
      if (uniform('focusImage') && uniform('focusMask') && uniform('reducedSize') && gl.getParameter(gl.FRAMEBUFFER_BINDING)) return;
      if (uniform('reducedImage') && gl.getParameter(gl.FRAMEBUFFER_BINDING)) {
        const draw = draws.get(gl.canvas);
        if (draw && reduced.matches) draw.filtered = gl.getParameter(gl.VIEWPORT)[2] < gl.drawingBufferWidth;
        return;
      }
      if (uniform('focusImage') && uniform('softImage') && uniform('focusMask')) {
        const draw = draws.get(gl.canvas);
        if (draw && reduced.matches) draw.focused = true;
        return;
      }
    }
    overlays.add(gl.canvas);
  }
  for (const name of ['drawElements', 'drawArraysInstanced']) {
    const draw = WebGL2RenderingContext.prototype[name];
    WebGL2RenderingContext.prototype[name] = function (mode) {
      checkTriangles(this, mode);
      return draw.apply(this, arguments);
    };
  }
  function checkLens(gl, program) {
    const map = gl.getUniformLocation(program, 'lensMap');
    const scale = gl.getUniformLocation(program, 'lensScale');
    if (!map || !scale || !(gl.getUniform(program, scale) > 0))
      throw new Error('Missing gravitational lens');
    const previous = gl.getParameter(gl.ACTIVE_TEXTURE);
    gl.activeTexture(gl.TEXTURE0 + gl.getUniform(program, map));
    const texture = gl.getParameter(gl.TEXTURE_BINDING_3D);
    gl.activeTexture(previous);
    if (!texture) throw new Error('Unbound lens volume');
  }
  const drawArrays = WebGL2RenderingContext.prototype.drawArrays;
  WebGL2RenderingContext.prototype.drawArrays = function (mode, first, count) {
    // Read one frame at each stationary sample of the test clock.
    if (mode === this.POINTS && (reduced.matches || window.probe.measureRoot)) {
      window.probe.measureRoot = false;
      const xyz = floats(this, 'position', 3 * rootCount);
      const draw = { first, count, ...sphereRoots(this, xyz), ...wires.get(this.canvas) };
      wires.delete(this.canvas);
      if (reduced.matches) {
        const ambient = floats(this, 'ambient', 3 * (first + count));
        draw.budLight = range(ambient.subarray(3 * first));
        const program = this.getParameter(this.CURRENT_PROGRAM);
        checkLens(this, program);
        draw.white = this.getUniform(program, this.getUniformLocation(program, 'whitePoint'));
        const received = floats(this, 'radiance', 3 * (first + count));
        draw.illuminated = received.subarray(3 * first).some(v => v > 0);
        const colors = floats(this, 'emission', received.length);
        draw.coloredSlots = [];
        draw.receivedColor = 0;
        for (let i = 3 * first; i < colors.length; i += 3) {
          if (colors[i] !== colors[i + 1] || colors[i + 1] !== colors[i + 2]) draw.coloredSlots.push(i / 3);
          else if (ambient[i] !== ambient[i + 1] || ambient[i + 1] !== ambient[i + 2]) draw.receivedColor++;
        }
      }
      draws.set(this.canvas, draw);
    } else checkTriangles(this, mode, count);
    const result = drawArrays.apply(this, arguments);
    if (mode === this.POINTS && reduced.matches && this.drawingBufferWidth === 800 &&
        this.drawingBufferHeight === 800 && draws.get(this.canvas)?.maskDrawn) {
      // Inspect both outputs before reduction. The scalar blur target
      // uses the coverage of the matching pixel in the color target.
      const w = this.drawingBufferWidth, h = this.drawingBufferHeight;
      const ink = new Uint8Array(4 * w * h), mask = new Uint8Array(ink.length);
      this.readPixels(0, 0, w, h, this.RGBA, this.UNSIGNED_BYTE, ink);
      clearCenter = clearInCircle(ink, w, margin);
      draws.get(this.canvas).whiteCore = new Uint32Array(ink.buffer).includes(0xffffffff);
      this.readBuffer(this.COLOR_ATTACHMENT1);
      try {
        this.readPixels(0, 0, w, h, this.RGBA, this.UNSIGNED_BYTE, mask);
      } finally {
        this.readBuffer(this.COLOR_ATTACHMENT0);
      }
      sampleFocus(mask, w, margin, ink);
    }
    return result;
  };
  const instanced = WebGL2RenderingContext.prototype.drawElementsInstanced;
  WebGL2RenderingContext.prototype.drawElementsInstanced = function (mode, count, type, offset, instances) {
    const draw = wires.get(this.canvas) ?? { tintedWires: false };
    wires.set(this.canvas, draw);
    const wire = this.getAttribLocation(this.getParameter(this.CURRENT_PROGRAM), 'branchStart') >= 0;
    if (!wire && instances) checkTriangles(this, mode);
    if (wire && draw && reduced.matches && instances) {
      const program = this.getParameter(this.CURRENT_PROGRAM);
      checkLens(this, program);
      const viewport = this.getUniform(program, this.getUniformLocation(program, 'viewportCss'));
      if (!(viewport[0] > 0 && viewport[1] > 0)) throw new Error('Missing curve viewport');
      if (this.getUniformLocation(program, 'profile') !== null) draw.bridgeLight = true;
    }
    if (wire && draw && reduced.matches && instances === limbCount) {
      const starts = ambientValues(this, 'ambientStart', 0, instances);
      const ends = ambientValues(this, 'ambientEnd', 0, instances);
      draw.startLight = range(starts);
      draw.endLight = range(ends);
      // A diffuse field changes less along a short limb than between
      // independent endpoints. Compute the latter mean over every pairing.
      let a = 0, b = 0, squares = 0, local = 0;
      for (let i = 0; i < instances; i++) {
        a += starts[i];
        b += ends[i];
        squares += starts[i] ** 2 + ends[i] ** 2;
        local += (starts[i] - ends[i]) ** 2;
      }
      draw.localChange = local / instances;
      draw.independentChange = squares / instances - 2 * (a / instances) * (b / instances);
    }
    if (wire && draw && reduced.matches && instances && !draw.tintedWires) {
      const colors = floats(this, 'color', 8 * instances);
      if (colors) for (let i = 0; i < colors.length; i += 4) {
        if (colors[i + 3] > 0 && (colors[i] !== colors[i + 1] || colors[i + 1] !== colors[i + 2])) {
          draw.tintedWires = true;
          break;
        }
      }
    }
    return instanced.apply(this, arguments);
  };
  const volumes = new WeakMap();
  const radial = CanvasRenderingContext2D.prototype.createRadialGradient;
  CanvasRenderingContext2D.prototype.createRadialGradient = function (x, y, inner, u, v, radius) {
    const ramp = radial.apply(this, arguments);
    if (reduced.matches) volumes.set(ramp, { x, y, inner, u, v, radius });
    return ramp;
  };
  const arc = CanvasRenderingContext2D.prototype.arc;
  CanvasRenderingContext2D.prototype.arc = function (x, y, radius) {
    const draw = draws.get(this.canvas);
    if (draw && reduced.matches) {
      draw.dots++;
      const sphere = volumes.get(this.fillStyle);
      if (!sphere || sphere.x !== x || sphere.y !== y || sphere.inner !== 0 || sphere.radius !== radius ||
        sphere.u !== x || sphere.v !== y || !sphere.core) throw new Error('Unbounded bud volume');
      const rgb = sphere.core;
      draw.cores.push(rgb);
      draw.radii.push(radius);
      const distance = Math.hypot(x - draw.width / 2, y - draw.height / 2);
      const colored = rgb.slice(1, 3) !== rgb.slice(3, 5) || rgb.slice(3, 5) !== rgb.slice(5, 7);
      if (colored) draw.farthestTint = Math.max(draw.farthestTint, distance - radius);
    }
    return arc.apply(this, arguments);
  };
  const gradients = new WeakMap();
  const linear = CanvasRenderingContext2D.prototype.createLinearGradient;
  CanvasRenderingContext2D.prototype.createLinearGradient = function () {
    const gradient = linear.apply(this, arguments);
    const draw = draws.get(this.canvas);
    if (draw && reduced.matches && !draw.tintedWires) gradients.set(gradient, draw);
    return gradient;
  };
  const stop = CanvasGradient.prototype.addColorStop;
  CanvasGradient.prototype.addColorStop = function (at, color) {
    const sphere = volumes.get(this);
    if (sphere) sphere.core ??= color;
    const draw = gradients.get(this);
    if (draw && (color.slice(1, 3) !== color.slice(3, 5) || color.slice(3, 5) !== color.slice(5, 7)))
      draw.tintedWires = true;
    return stop.apply(this, arguments);
  };
  for (const name of ['drawImage', 'putImageData']) {
    const blit = CanvasRenderingContext2D.prototype[name];
    CanvasRenderingContext2D.prototype[name] = function (layer, x, y) {
      if (name === 'drawImage' && reduced.matches && layer instanceof HTMLCanvasElement &&
          layer.isConnected && layer.width === 800 && layer.height === 800) {
        const pixels = readCanvas.call(contexts.get(layer), margin, margin, side, side).data;
        clearCenter = clearInCircle(pixels, side, 0);
      }
      const focus = name === 'drawImage' && this.globalCompositeOperation === 'lighter' &&
        (layer instanceof HTMLCanvasElement || layer instanceof OffscreenCanvas) &&
        layer.width === this.canvas.width && layer.height === this.canvas.height && x === 0 && y === 0;
      if (!focus) overlays.add(this.canvas);
      else if (draws.has(this.canvas)) draws.get(this.canvas).focused = true;
      return blit.apply(this, arguments);
    };
  }
  // Clearing the transparent surface begins a new projected frame.
  const clear = CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect = function (x, y, w, h) {
    if (x === 0 && y === 0 && w === this.canvas.clientWidth && h === this.canvas.clientHeight)
      draws.set(this.canvas, { width: w, height: h, dots: 0, cores: [], radii: [], farthestTint: 0, tintedWires: false });
    return clear.apply(this, arguments);
  };

  // Read inside the rendering callback, while the WebGL buffer is valid.
  // Sample the raw lighting before the canvas is displayed in grayscale.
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
    const { x, y } = tones.target;
    tones.tinted ||= hasColor(pixels(Math.floor(x) - 3, Math.floor(y) - 3, 7, 7));
  }

  const pending = new Set();
  const request = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  window.requestAnimationFrame = callback => {
    const id = request(time => {
      pending.delete(id);
      callback(window.probe.motionTime ?? time);
      if (tones.canvas) inspectBud(tones.canvas);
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
    paced: () => paced, tones, captureRequests: () => captureRequests,
    points: canvas => ({ ...draws.get(canvas), centerBlur, clearCenter, overlaid: overlays.has(canvas) }),
    context(canvas) {
      const ctx = contexts.get(canvas);
      if (ctx instanceof CanvasRenderingContext2D) return '2d';
      if (ctx instanceof WebGL2RenderingContext && !ctx.isContextLost()) return 'webgl2';
      return 'unavailable';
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
// Check the whole drawing for grayscale and the central area for moving branches.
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
  assert.equal(await canvas.evaluate(el => window.probe.points(el).overlaid), false,
    'only the spherical focus pass may composite the scene');
  assert.equal(await canvas.evaluate(el => getComputedStyle(el.getRootNode().host).backgroundColor),
    dark ? 'rgb(30, 30, 30)' : 'rgb(255, 255, 255)');
  // A software WebGL driver may still have queued frames after pause.
  const png = await page.screenshot({ clip, timeout: 120_000 });
  if (moving) await toggle();
  const stats = await page.evaluate(async ({ encoded, paper, radius }) => {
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
    let colored = 0, distant = 0, background = 0, foreground = 0, changed = 0, center = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = 4 * (y * width + x);
        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
        const distance = Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2);
        if (r !== g || g !== b) colored++;
        if (r === paper && g === paper && b === paper) background++;
        else if (distance > radius && Math.abs(r - paper) > 6) distant++;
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
    window.probe.pixels = { pixels, tiles, width, height, paper };
    return { colored, distant, shades: shades.size, background, foreground, quadrants, changed, center, drift };
  }, { encoded: png.toString('base64'), paper: dark ? 30 : 255, radius: expectedFocus(clip.width, clip.height).pixels });
  assert.equal(stats.colored, 0, 'all composited pixels must be grayscale');
  assert.ok(stats.shades >= 16, 'expected visible tonal variation');
  assert.ok(stats.background > 0, 'bare paper must retain its original color');
  assert.ok(stats.distant > 0, 'geometry beyond the circle must remain visible');
  // One-pixel curves cover a smaller fraction on larger displays.
  assert.ok(stats.quadrants.every(n => n > stats.center / 80), 'expected growth in each quadrant');
  return { png, ...stats };
}

const staticLogo = 'footer > span.footer-logo[role=img][aria-label=Logo]:not([tabindex]):not([aria-pressed]):not([aria-disabled])';

async function verifyCanvasOnly(page) {
  assert.equal(await page.locator(
    '.annotation, svg, label, button, [role=button], input, select, textarea, a[href], [data-action]',
  ).count(), 0);
  assert.equal(await page.locator(staticLogo).count(), 1);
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

// Recover the resting radius from the viewport area, including the footer.
// Project its contraction at c back onto the canvas as a tangent circle.
function expectedFocus(width, height) {
  const camera = new PerspectiveCamera();
  const scale = frameCamera(camera, width, height, 0, 0), d = camera.position.length();
  const viewportHeight = height + (width <= 560 ? 62 : 80);
  const silhouette = Math.sqrt(0.6118 * width * viewportHeight / Math.PI);
  const outer = d * silhouette / Math.hypot(silhouette, d * scale);
  const inner = outer / Math.SQRT2;
  return { inner, outer, pixels: inner * scale / Math.sqrt(1 - (inner / d) ** 2) };
}

// Compute the entering buds independently of the contact tracker at
// stationary camera angles. Use the mature geometry without fluid motion.
function projectedBuds(yaw, width = 800, height = 520, dark = false) {
  const geometry = drawingGeometry(trace), camera = new PerspectiveCamera();
  const scale = frameCamera(camera, width, height, yaw, 0.075);
  const cut = visibleAt(trace, trace.duration);
  const field = rotationFlow(trace, { gravityStrength, responses }).opticalField(cut);
  const bounds = expectedFocus(width, height);
  geometry.projection.frame(width, height, camera, scale, field, bounds.pixels);
  geometry.update(cut, dark);
  const dots = geometry.projection.visible();
  // Measure each tip before lensing, independently of the Web Audio graph.
  const color = new Color(), point = new Vector3();
  for (const dot of dots) {
    geometry.position(dot.node, point);
    const blur = focusAmount(point.length(), bounds);
    dot.blur = blur;
    dot.acousticGain = field.lapse(point.x, point.y, point.z) * (1 - Math.log2(1 + blur));
    // Compare ambient-lit Canvas fills with the same unlit body colors.
    dot.uncast = '#' + color.fromBufferAttribute(geometry.points.attributes.color, dot.i).getHexString();
  }
  geometry.dispose();
  return dots;
}

function verifyContactColors(draw, dots) {
  const trigger = expectedFocus(draw.width, draw.height).pixels;
  if (draw.coloredSlots) {
    const contacts = dots.filter(({ x, y, radius }) =>
      Math.hypot(x - draw.width / 2, y - draw.height / 2) <= trigger + radius);
    assert.deepEqual(draw.coloredSlots, contacts.map(dot => dot.i), 'only touching buds emit colored light');
    assert.ok(draw.white > 0 && draw.budLight.low >= 0 && draw.budLight.high > draw.budLight.low);
  }
  assert.ok(draw.coloredSlots ? draw.receivedColor > 0 : draw.farthestTint > trigger,
    'non-contacting buds receive the ambient tint');
}

const routesPerBud = 2 * 88;

function verifyZeroNote(parts, node, carriers) {
  const votes = trace.votes[node];
  const total = votes.reduce((sum, vote) => sum + vote.weight, 0);
  const routes = new Set(), gains = new Set();
  assert.equal(parts.length, routesPerBud);
  assert.ok(Number.isFinite(parts[0].when) && Number.isInteger(parts[0].envelope));
  for (const part of parts) {
    assert.equal(part.unity, 1, 'the shared prime mix preserves all component levels');
    assert.equal(part.mix, parts[0].mix, 'the complete prime spectrum feeds this bud');
    assert.equal(part.type, part.cosine ? 'custom' : 'sine');
    assert.equal(part.detune, 0);
    const rank = Math.round(87 / 3 * Math.log2(part.hz / 27.5));
    assert.ok(rank >= 0 && rank < 88, 'expected a frequency from A0 through A3');
    assert.equal(part.hz, Math.fround(27.5 * 2 ** (3 * rank / 87)), 'pure tone in Hz');
    const channel = part.cosine ? 'imag' : 'real';
    const route = rank + '/' + channel;
    routes.add(route);
    if (!carriers.has(route)) carriers.set(route, part.source);
    assert.equal(part.source, carriers.get(route), 'staggered buds must share each phase reference');
    assert.ok(Number.isInteger(part.component) && part.component !== part.envelope);
    gains.add(part.component);
    assert.equal(part.when, parts[0].when, 'all components must start together');
    assert.equal(part.envelope, parts[0].envelope, 'all components must share one envelope');
    // sin(t + γ) = cos(γ) sin(t) + sin(γ) cos(t). Check the signed
    // coefficients separately so a reflection or phase reset cannot pass.
    const expected = 0.8 * votes.reduce((v, { label, weight }) =>
      v + weight * spectrum.get(label)[channel][rank], 0) / total;
    assert.ok(Math.abs(part.level - expected) <= 1e-6 * Math.abs(expected),
      'wrong signed zero contribution for ' + route + ' on bud ' + node);
  }
  assert.equal(routes.size, routesPerBud, 'one sine and one cosine per key');
  assert.equal(gains.size, routesPerBud, 'one independent level per component');
  const travel = parts.map(p => p.travel);
  assert.ok(travel.every(p => p && p.id === travel[0].id && p.time >= 0 && p.gain >= 0),
    'all partials follow the same local acoustic path');
  const spatial = parts.map(p => p.spatial);
  assert.ok(spatial.every(p => p && p.id === spatial[0].id),
    'all components must share one HRTF panner');
  assert.ok(spatial[0].xyz.every(Number.isFinite) && Math.hypot(...spatial[0].xyz) > 0);
}

async function verifyTones(page, canvas, touch) {
  const exchanges = [];
  function track(request) {
    if (request.url() === origin + '/api/memory') exchanges.push(request);
  }
  page.on('request', track);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await verifyLayout(page, false);
  const starts = () => page.evaluate(() => window.probe.tones.notes.length);
  const frames = () => page.evaluate(() => window.probe.frames(3));
  const trigger = expectedFocus(800, 520).pixels;
  const distance = d => Math.hypot(d.x - 400, d.y - 260);
  const inside = d => distance(d) <= trigger + d.radius;
  const weight = d => 2 ** (-2 * (distance(d) / trigger) ** 2);
  let dots = projectedBuds(0.22);
  // Unlock on empty background for an independent no-memory gain reference.
  const target = { x: 4, y: 4 };
  assert.ok(!dots.some(d => Math.hypot(d.x - target.x, d.y - target.y) <= d.radius));
  await page.mouse.move(target.x, target.y);
  if (touch) await page.touchscreen.tap(Math.round(target.x), Math.round(target.y));
  else await page.mouse.click(target.x, target.y);
  await frames();
  assert.equal(await starts(), 0);
  const held = new Map(), carriers = new Map();
  let count = 0;
  let step = 0;
  async function turn(direction) {
    step += direction;
    const occupied = new Set(dots.filter(inside).map(d => d.node));
    dots = projectedBuds(0.22 + step * 0.05);
    const contacts = dots.filter(d => inside(d) && !occupied.has(d.node));
    const touching = new Set(dots.filter(inside).map(d => d.node));
    for (const node of held.keys()) if (!touching.has(node)) held.delete(node);
    const target = contacts.find(d => d.acousticGain > 0) ?? dots.find(d => held.has(d.node));
    assert.ok(target);
    await canvas.evaluate((el, { x, y, key }) => {
      const { tones } = window.probe;
      tones.canvas = el;
      tones.target = { x, y };
      tones.tinted = false;
      // One keyboard tap between animation frames turns exactly 0.05 radians.
      for (const type of ['keydown', 'keyup'])
        el.dispatchEvent(new KeyboardEvent(type, { key, cancelable: true }));
    }, { x: target.x, y: target.y, key: direction > 0 ? 'ArrowRight' : 'ArrowLeft' });
    await page.waitForFunction(n => window.probe.tones.notes.length >= n,
      count + contacts.length * routesPerBud, { timeout: 30000 });
    // Hold the first contact beyond the old four-second cutoff. For each
    // later turn, let both the attack and any exiting bud's release finish.
    await page.waitForFunction(seconds => window.probe.tones.age() >= seconds,
      count === 0 ? 4.15 : 0.1, { polling: 100, timeout: 45000 });
    await frames();
    const draw = await canvas.evaluate(el => window.probe.points(el));
    verifyContactColors(draw, dots);
    assert.equal(draw.overlaid, false, 'sounding contacts must not add an overlay');
    assert.ok(draw.tintedWires, 'connections must stay illuminated while playing');
    if (draw.view)
      assert.ok(Math.abs(draw.angle) < 1e-6 && draw.error < 1e-6,
        'manual orbit must move the camera without turning the sphere toward it');
    const { notes, audible, tinted, sources } = await page.evaluate(() => {
      const { tones } = window.probe;
      return { notes: tones.snapshot(), audible: tones.audible(), tinted: tones.tinted, sources: tones.starts };
    });
    assert.ok(audible, 'the held notes must reach the output');
    assert.ok(tinted, 'the sounding bud must light up at its projected position');
    assert.equal(notes.length, count + contacts.length * routesPerBud);
    const attack = notes.slice(count);
    assert.equal(new Set(attack.map(n => n.when)).size, contacts.length ? 1 : 0, 'simultaneous contact time');
    assert.ok(notes.every(n => n.started === notes[0].when), 'the entire bank must share a phase origin');
    assert.equal(new Set(attack.map(n => n.source)).size, contacts.length ? routesPerBud : 0, 'shared oscillator pairs');
    assert.equal(sources, routesPerBud, 'overlapping entries must reuse the same oscillators');
    for (const { node } of contacts) {
      verifyZeroNote(notes.slice(count, count + routesPerBud), node, carriers);
      held.set(node, notes[count].envelope);
      count += routesPerBud;
    }
    assert.equal(new Set(notes.map(n => n.envelope)).size, count / routesPerBud);
    assert.equal(new Set(notes.map(n => n.spatial.id)).size, count / routesPerBud);
    assert.equal(new Set(notes.map(n => n.travel.id)).size, count / routesPerBud);
    const sustained = dots.filter(d => held.has(d.node));
    const mixes = new Set(notes.filter(n => !n.ended).map(n => n.mix));
    assert.equal(mixes.size, new Set(sustained.map(d => trace.votes[d.node][0].label)).size,
      'simultaneous buds sharing a prime must reuse its mix');
    const weights = new Map(sustained.map(d => [held.get(d.node), weight(d)]));
    const gains = new Map(sustained.map(d => [held.get(d.node), d.acousticGain]));
    assert.ok(sustained.every(d => d.acousticGain > 0) &&
      sustained.some(d => d.blur === 0.87) && sustained.some(d => d.blur < 0.87),
    'exercise audible exterior and interior contacts together');
    const scale = Math.max(1, Math.hypot(...weights.values()));
    for (const { envelope, ended, share, travel } of notes) {
      assert.equal(ended, !weights.has(envelope), 'only the buds that left the circle must end');
      if (ended) continue;
      assert.ok(Math.abs(travel.gain - gains.get(envelope)) < 1e-6,
        'pressure gain must follow local lapse and logarithmic 3D defocus');
      assert.ok(Math.abs(share - weights.get(envelope) / scale) < 1e-6, 'gain must track projected distance');
    }
    await frames();
    assert.equal(await starts(), count, 'holding a contact must not repeat the attack');
  }
  await turn(-1);
  await turn(-1);
  // A fractional drag brings the first bud closer, then back. The larger
  // circle has many grazing buds, so check that no contact changes.
  const [first] = held.keys();
  function firstShare(rows) {
    const weights = rows.filter(d => held.has(d.node)).map(weight);
    return weight(rows.find(d => d.node === first)) / Math.max(1, Math.hypot(...weights));
  }
  const dragged = projectedBuds(0.12 - 0.25 * Math.PI / 520);
  assert.deepEqual(dragged.filter(inside).map(d => d.node), dots.filter(inside).map(d => d.node));
  const original = firstShare(dots), closer = firstShare(dragged);
  assert.ok(closer > original);
  const audioState = state => page.waitForFunction(expected => {
    const { contexts } = window.probe.tones;
    return contexts.size === 1 && [...contexts][0].state === expected;
  }, state, { timeout: 10000 });
  await page.mouse.move(240, 220);
  for (const [x, expected] of [[240.25, closer], [240, original]]) {
    await page.mouse.down();
    await audioState('suspended');
    await page.mouse.move(x, 220);
    await frames();
    assert.equal(await starts(), count, 'inspection must not play new notes');
    await page.mouse.up();
    await audioState('running');
    await page.waitForFunction(value => {
      const note = window.probe.tones.snapshot(1)[0];
      return !note.ended && Math.abs(note.share - value) < 1e-6;
    }, expected, { timeout: 10000 });
    assert.equal(await starts(), count, 'releasing inside the circle must preserve the held tones');
  }
  await turn(1);
  assert.ok(held.size > 1 && held.size < count / routesPerBud, 'exercise overlapping notes and an independent exit');
  assert.ok(await page.evaluate(() => window.probe.tones.isolated()), 'only synthesized tones reach the speakers');
  assert.equal(await page.evaluate(() => window.probe.captureRequests()), 0);

  // Resume the analyser without advancing the motion clock.
  await page.evaluate(() => {
    window.probe.tones.canvas = null;
    window.probe.motionTime = performance.now();
  });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.waitForFunction(() => window.probe.tones.heard, undefined, { timeout: 15000 });
  await canvas.press('Space');
  const stopped = async () => {
    await page.waitForFunction(() => [...window.probe.tones.contexts].every(ctx => ctx.state === 'closed'));
    await frames();
    assert.equal(await page.evaluate(() => window.probe.resources().pending), 0);
  };
  await stopped();
  assert.equal(await starts(), count);
  await canvas.press('Space');
  await page.evaluate(() => { delete window.probe.motionTime; });
  const learned = () => page.evaluate(() => JSON.parse(localStorage.getItem('colonization.memory.v4')));
  assert.equal(await learned(), null, 'automatic contacts and synthetic events supply no training pairs');
  // A normal orbit should also drive the circle, with no direct bud selection.
  await page.keyboard.down('ArrowRight');
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(() => !!localStorage.getItem('colonization.memory.v4'));
  const evidence = await learned();
  assert.ok(evidence.tempo[0] > 0 && evidence.edges.length, 'two trusted gestures teach a transition');
  await page.waitForFunction(n => window.probe.tones.notes.length > n, count, { timeout: 30000 });
  await page.keyboard.up('ArrowRight');
  assert.deepEqual(await learned(), evidence, 'playback cannot record another observation');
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
  console.log('Verified sustained contacts, radial gain, 3D fading, low tones, zero-derived phases and audio cleanup.');
}

async function verifyKeyboardFocus(canvas) {
  const state = await canvas.evaluate(el => ({
    active: el.getRootNode().activeElement === el,
    outline: getComputedStyle(el).outlineStyle,
  }));
  assert.deepEqual(state, { active: true, outline: 'none' }, 'keyboard control stays on the unoutlined canvas');
}

async function verifyNoCapture(page, canvas, touch) {
  const logo = page.locator(staticLogo);
  assert.doesNotMatch(await canvas.getAttribute('aria-description'), /microphone|press m\b/i);
  await verifyKeyboardFocus(canvas);
  await page.keyboard.press('m');
  await verifyKeyboardFocus(canvas);
  if (touch) await logo.tap();
  else await logo.click();
  await page.evaluate(() => window.probe.frames(2));
  await verifyKeyboardFocus(canvas);
  assert.equal(await page.evaluate(() => window.probe.captureRequests()), 0,
    'loading, playing, pressing M and tapping the logo must never request media');
  assert.equal(await logo.count(), 1);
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
  const overlays = await canvas.evaluate(el => ['::before', '::after'].map(pseudo =>
    getComputedStyle(el.getRootNode().host, pseudo).content));
  assert.deepEqual(overlays, ['none', 'none'], 'the center circle has no visible overlay');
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
  await page.waitForFunction(() => [...window.probe.tones.contexts].every(ctx => ctx.state === 'closed'),
    undefined, { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.probe.captureRequests()), 0);
  assert.equal(await page.locator(staticLogo).count(), 1);
  assert.equal(await page.locator('.drawing, .annotation, canvas, svg, aside').count(), 0);
  console.log('Verified the static logo and clean replacement without media capture.');
}

// Advance the browser's local wall clock independently of the short
// animation steps. The two US transition dates span 23 and 25 hours.
async function verifyShiftOrbit(page, canvas) {
  const dt = 1 / 60;
  const step = () => canvas.evaluate(async (el, dt) => {
    const probe = window.probe;
    probe.motionTime += 1000 * dt;
    probe.measureRoot = true;
    for (let n = 0; n < 30 && probe.measureRoot; n++) await probe.frames(1);
    if (probe.measureRoot) throw new Error('Missing orbit frame');
    return probe.points(el);
  }, dt);
  const yaw = ({ view }) => Math.atan2(-view[8], view[0]);
  function checkSphere({ positions, rim, radius, focusRadius }, beta) {
    assert.ok(Math.abs(focusRadius - radius / Math.SQRT2) < 1e-6, 'the locus remains fixed at the light-speed radius');
    assert.ok(Math.abs(rim - radius / Math.hypot(1, beta)) < 1e-6,
      `the focus rim at beta=${beta} must be ${radius / Math.hypot(1, beta)}, got ${rim}`);
    if (beta === 1) assert.equal(rim, focusRadius, 'the spheres coincide at light speed');
    assert.equal(positions.length, 3 * rootCount);
    for (let i = 0; i < positions.length; i += 3) {
      const norm = Math.hypot(positions[i], positions[i + 1], positions[i + 2]);
      assert.ok(Math.abs(norm - rim) < 1e-6, 'root ' + i / 3 + ' must stay on the focus rim');
    }
  }
  let rest = await step();
  checkSphere(rest, 0);
  for (const shifted of [false, true]) {
    // Six completed submissions establish the sustainable slot budget.
    for (let i = 0; i < 7; i++) await step();
    if (shifted) await page.keyboard.down('Shift');
    await page.keyboard.down('ArrowRight');
    const moving = await step();
    const turn = yaw(moving) - yaw(rest);
    assert.ok(shifted ? turn < -1e-6 : turn > 1e-6,
      'Shift must reverse the direction of ArrowRight from rest');
    assert.ok(moving.rim < rest.rim, 'either direction of acceleration contracts the zero sphere');
    checkSphere(moving, dt / 0.08);
    let limit;
    for (let i = 0; i < 4; i++) limit = await step();
    checkSphere(limit, 1);

    // Pause while the key is still down. A missed release or leftover
    // velocity would keep scheduling frames or move the camera on resume.
    // Arm on keydown so an earlier frame cannot consume the pause probe.
    await canvas.evaluate(el => el.addEventListener('keydown', () => {
      window.probe.measureRoot = true;
    }, { once: true }));
    await page.keyboard.press('Space');
    const paused = await canvas.evaluate(async el => {
      await window.probe.frames(2);
      if (window.probe.measureRoot) throw new Error('Missing pause frame');
      return window.probe.points(el);
    });
    checkSphere(paused, 0);
    assert.equal(await page.evaluate(() => window.probe.resources().pending), 0);
    await page.keyboard.up('ArrowRight');
    if (shifted) await page.keyboard.up('Shift');
    await page.keyboard.press('Space');
    await page.evaluate(() => window.probe.frames(1)); // Resume starts at zero delta.
    rest = await step();
    checkSphere(rest, 0);
    assert.deepEqual(rest.view, limit.view, 'Space must clear keyboard momentum before resuming');
  }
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
    // Software rendering can delay the next dispatch by hundreds of
    // milliseconds. Keep the swipe and lift one input frame apart so
    // waiting on the GPU never turns this flick into a stationary hold.
    const start = Date.now() / 1000;
    const touch = (type, frame, x) => session.send('Input.dispatchTouchEvent', {
      type, timestamp: start + frame / 60,
      touchPoints: x === undefined ? [] : [{ x, y: 240, id: 1 }],
    });
    await touch('touchStart', 0, 500);
    await touch('touchMove', 1, 450);
    await touch('touchMove', 2, 400);
    await touch('touchEnd', 3);
    const angles = await page.evaluate(async () => {
      // Measure the mass-dependent coast on the same 60 Hz clock as
      // keyboard steering. A slow readback must not consume the coast.
      const probe = window.probe;
      for (let step = 0; step < 8; step++) {
        probe.motionTime += 1000 / 60;
        await probe.frames(1);
      }
      return probe.touchCoast;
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
    timezoneId: 'America/Los_Angeles',
  });
  page.setDefaultTimeout(120_000);
  const errors = [];
  page.on('request', request => {
    if (/\.mp3$/i.test(new URL(request.url()).pathname)) errors.push('Unexpected recording request ' + request.url());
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
  await page.addInitScript(observePage, { force2D, rootCount, unitRoots, limbCount: trace.limbs.length,
    squareRadius: expectedFocus(800, 800).pixels });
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
  await verifyKeyboardFocus(canvas);
  await canvas.evaluate(el => el.blur());
  await verifyKeyboardFocus(canvas);
  const context = await canvas.evaluate(el => window.probe.context(el));
  assert.equal(context, force2D ? '2d' : 'webgl2');
  assert.ok(await page.evaluate(() => window.probe.paced()), 'WASM pacing active under the site policy');
  // Compare the same 100 ms of physical motion on both renderers.
  // Compositing and decoding screenshots can cost several extra frames
  // on a software GPU. Do not count that time as motion of the tree.
  await page.evaluate(async () => {
    window.probe.motionTime = 0;
    await window.probe.frames(2);
  });
  const sample = () => canvas.evaluate(async el => {
    const probe = window.probe;
    probe.measureRoot = true;
    for (let n = 0; n < 30 && probe.measureRoot; n++) await probe.frames(1);
    if (probe.measureRoot) throw new Error('Missing geometry');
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
      assert.ok(current.radialError < 1e-6, 'fluid transport must keep every root on the sphere');
      assert.ok(current.error > 1e-6, 'local vorticity must break rigid rotation');
      const travel = current.positions.map((value, i) => value - prior.positions[i]);
      assert.ok(travel.some((v, i) => i % 3 === 2 && Math.abs(v) > 1e-7),
        'the local flow must transport roots in latitude as well as longitude');
      prior = current;
    }
    const { changed, center, drift } = await capture(page, false, true);
    console.log(context, { changed, center, drift });
    assert.ok(changed > 16, 'branches must move');
    assert.ok(drift !== null && drift < 0.25, 'the projected branches must stay locally continuous');
    await verifyCanvasOnly(page);
  }
  if (!force2D) {
    await verifyShiftOrbit(page, canvas);
    await verifyTouchCoast(page, canvas);
  }
  await page.evaluate(() => { delete window.probe.motionTime; });
  await verifyTones(page, canvas, !force2D);
  await verifyNoCapture(page, canvas, !force2D);
  await verifyReplacement(page, baseline);

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await verifyNoCapture(page, canvas, !force2D);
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
      assert.equal(await page.evaluate(() => window.probe.tones.starts), 0, 'idle light must not start a tone');
      assert.ok(draw.tintedWires, 'the silent circle contacts must cast color on nearby wires');
      if (name === 'square') {
        assert.ok(draw.clearCenter, 'expect transparency through the sphere and contact area before focus');
        assert.ok(draw.centerBlur.sharp && draw.centerBlur.soft,
          'the same note circle must contain sharp and 87% blurred geometry');
      }
      if (name === 'square' && dark)
        assert.ok(force2D ? draw.cores.includes('#ffffff') : draw.whiteCore, 'a bud core must reach #fff before focus');
      const dots = projectedBuds(0.22, clip.width, clip.height, dark);
      verifyContactColors(draw, dots);
      if (force2D) {
        assert.ok(draw.focused, 'Canvas composites the blurred layer');
        assert.equal(draw.dots, dots.length, 'Canvas draws only the visible terminal buds as dots');
        const uncast = dots.toSorted((a, b) => b.depth - a.depth);
        for (let i = 0; i < uncast.length; i++)
          assert.ok(Math.abs(draw.radii[i] - uncast[i].radius) < 1e-5, 'Canvas and contact radii must agree');
        const affected = draw.cores.filter((rgb, i) => rgb !== uncast[i].uncast);
        assert.ok(affected.length > dots.length / 2, 'ambient illumination must reach even isolated Canvas buds');
      } else {
        assert.ok(draw.maskDrawn && draw.filtered && draw.focused, 'render focus with color, filter at reduced size and combine');
        assert.ok(Math.abs(draw.focusRadius - draw.focus) < 1e-6, 'inner sphere must project to the note circle');
        assert.ok(Math.abs(draw.rim - draw.radius) < 1e-6, 'full blur must start on the physical zero sphere');
        assert.equal(draw.first, rootCount, 'WebGL must skip every root in the point pass');
        assert.equal(draw.count, trace.buds.size, 'WebGL must draw all mature terminal buds');
        assert.ok(draw.illuminated, 'other buds must illuminate WebGL cores');
        assert.ok(draw.bridgeLight, 'bridges must draw with a spatial light profile');
        for (const key of ['startLight', 'endLight']) {
          const light = draw[key];
          assert.ok(light && light.low >= Math.fround(Math.sqrt(0.18)) && light.high < 1,
            key + ' must retain the material floor and highlight headroom');
          assert.ok(light.high > light.low, key + ' must vary across the tree');
        }
        assert.ok(draw.localChange > 0 && draw.localChange < draw.independentChange,
          'nearby endpoints must vary more smoothly than unrelated points in the field');
        assert.ok(Math.abs(draw.angle) < 1e-6, 'the stationary sphere retains the original longitudes');
        assert.ok(draw.error < 1e-6, name + ' maximum world-space root error: ' + draw.error);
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
  console.log('Verified WebGL2 and Canvas2D rendering, spherical prime anchors, spatial ambient lighting, canvas-only layout, motion and clean replacement.');
} finally {
  await browser?.close();
  await new Promise(resolve => server.close(resolve));
  collective.close();
}
