import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStaticServer } from '../server.mjs';
import { openCollective } from '../collective.mjs';
import { treeField } from '../src/colonization/field.js';
import { Color, PerspectiveCamera } from 'three';
import { gravityStrength } from '../src/colonization/dynamics.js';
import { rotationFlow } from '../src/colonization/flow.js';
import { frameCamera } from '../src/colonization/camera.js';
import { createDiskFraming } from '../src/colonization/framing.js';
import { drawingGeometry } from '../src/colonization/render.js';
import { growthTrace, visibleAt } from '../src/colonization/trace.js';
import { spatialTrace } from '../src/colonization/spatial.js';
import { lightRows } from '../src/colonization/zero-light.js';
import local from '../.generated/bud-responses.js';
import { budResponses } from '../src/colonization/bud-spectrum.js';
import { light } from '../.generated/zero-light.js';

const modulePath = process.env.PLAYWRIGHT_MODULE;
assert.ok(modulePath, 'Set PLAYWRIGHT_MODULE to the installed playwright-core/index.mjs');
const { chromium } = await import(pathToFileURL(resolve(modulePath)).href);
const output = resolve(process.env.LAYOUT_ARTIFACT_DIR ?? '.layout-check');
mkdirSync(output, { recursive: true });
const state = JSON.parse(readFileSync(new URL('../.generated/colony.json', import.meta.url), 'utf8'));
state.light = lightRows(state.primes, light);
const trace = spatialTrace(growthTrace(treeField(state)));
const responses = budResponses(state.primes, local);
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
  const solvers = new Set();
  WebAssembly.Instance = new Proxy(WebAssembly.Instance, {
    construct(target, args) {
      const instance = Reflect.construct(target, args);
      paced ||= !!(instance.exports.due && instance.exports.budget);
      const { solve, contacts, integrate, receive } = instance.exports;
      if (solve) solvers.add(contacts ? 'gravity' : 'fluid');
      if (integrate) solvers.add('lighting');
      if (receive) solvers.add('receivers');
      if (instance.exports.react) solvers.add('exchange');
      if (instance.exports.sphere) solvers.add('surface');
      if (instance.exports.history) solvers.add('history');
      if (instance.exports.shade) solvers.add('diffusion');
      return instance;
    },
  });
  // Count attempts even when browser autoplay or capture policy would
  // suppress output. A suspended context is still an unwanted audio graph.
  const mediaRequests = [];
  for (const name of ['AudioContext', 'webkitAudioContext', 'OfflineAudioContext', 'Audio']) {
    if (!window[name]) continue;
    window[name] = new Proxy(window[name], {
      construct(target, args, type) {
        mediaRequests.push(name);
        return Reflect.construct(target, args, type);
      },
    });
  }
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    mediaRequests.push('play');
    return play.apply(this, args);
  };
  navigator.mediaDevices.getUserMedia = async () => {
    mediaRequests.push('getUserMedia');
    throw new Error('Unexpected media capture request');
  };
  const contexts = new WeakMap();
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
    if (force2D && kind === 'webgl2') return null;
    const context = getContext.call(this, kind, ...args);
    if (context) contexts.set(this, context);
    return context;
  };

  // Roots and buds share world positions but draw in separate point passes.
  const draws = new WeakMap(), wires = new WeakMap();
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const goldenArea = (Math.sqrt(5) - 1) / 2;
  function zeroSurface(width, height, x, y, rx, ry) {
    const area = Math.PI * rx * ry / (innerWidth * innerHeight);
    if (!(Math.abs(area - goldenArea) < 1e-6 && Math.abs(rx - ry) < 1e-4 &&
        Math.abs(x - width / 2) < 1e-4 && Math.abs(y - height / 2) < 1e-4))
      throw new Error('The centered zero sphere must cover 1/φ of the full viewport before clipping');
    return { x, y, rx, ry };
  }
  // The physical roots and blue contact region retain their original calibration.
  function worldRadius(width, height) {
    const d = 5.8, r = Math.sqrt(0.6118 * innerWidth * innerHeight / Math.PI);
    const scale = 0.5 * Math.min(0.77 * height, 0.72 * width) * 3.6 * Math.sqrt(1 - 1 / d ** 2);
    return d * r / Math.hypot(r, d * scale);
  }
  // Sample an unobstructed patch of the two translucent surfaces. WebGL
  // returns premultiplied colors, Canvas returns unpremultiplied colors.
  const half = Math.ceil(squareRadius);
  function translucentCenter(data) {
    const alpha = 255 * (1 - (1 - 0.13) ** 2);
    for (let y = 400 - half; y < 400 + half; y++) for (let x = 400 - half; x < 400 + half; x++) {
      if ((x + 0.5 - 400) ** 2 + (y + 0.5 - 400) ** 2 > squareRadius ** 2) continue;
      const i = 4 * (y * 800 + x);
      if (Math.abs(data[i + 3] - alpha) <= 2 && data[i] > 20 && data[i + 1] <= 2 && data[i + 2] > 20) return true;
    }
    return false;
  }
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
  // to share an interleaved buffer. Root slots never reach the bud draw.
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
    if (gl.getUniformLocation(program, 'wireOpacity') !== null)
      throw new Error('Wire opacity must not affect the bud shader');
    const uniform = name => gl.getUniform(program, gl.getUniformLocation(program, name));
    const modelView = uniform('modelViewMatrix'), projection = uniform('projectionMatrix');
    const { clientWidth: width, clientHeight: height } = gl.canvas;
    // The root sphere retains the reference scale, independent of the fitted view.
    const radius = worldRadius(width, height);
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
    // Measure the physical center before lensing, using only drawn buds.
    const diameter = floats(gl, 'diameter', xyz.length / 3), unit = uniform('unit');
    if (!diameter.subarray(0, rootCount).every(value => value === 0))
      throw new Error('A red zero marker must have zero physical diameter and volume');
    const cssUnit = unit * width / gl.drawingBufferWidth;
    let total = 0, mx = 0, my = 0, inFrame = true;
    for (let i = rootCount; i < diameter.length; ++i) {
      const mass = diameter[i] ** 3;
      if (!mass) continue;
      const component = k => modelView[k] * xyz[3 * i] + modelView[k + 4] * xyz[3 * i + 1] +
        modelView[k + 8] * xyz[3 * i + 2] + modelView[k + 12];
      const x = component(0), y = component(1), depth = -component(2);
      total += mass;
      mx += mass * x;
      my += mass * y;
      // Perspective divides the center coordinates. Point diameters are
      // already in drawing-buffer pixels and do not shrink with depth.
      inFrame &&= depth > 0 && Math.abs(projection[14] - projection[10] * depth) < depth &&
        Math.abs(x * projection[0] / depth) + diameter[i] * unit / gl.drawingBufferWidth < 1 &&
        Math.abs(y * projection[5] / depth) + diameter[i] * unit / gl.drawingBufferHeight < 1;
    }
    // Only the orientation stays fixed while the camera tracks moving buds.
    return { width, height, angle, error, radialError, positions: [...xyz], projectionX: projection[0],
      offset: Math.hypot(mx, my) / total, cssUnit, inFrame, view: [...modelView.slice(0, 12)] };
  }
  // Only the two translucent surfaces may draw triangles alongside the
  // instanced curves. Neither surface may mask a wire, marker or bud.
  const overlays = new WeakSet();
  function checkTriangles(gl, mode) {
    if (mode !== gl.TRIANGLES && mode !== gl.TRIANGLE_STRIP && mode !== gl.TRIANGLE_FAN) return;
    const program = gl.getParameter(gl.CURRENT_PROGRAM), ink = gl.getUniformLocation(program, 'surfaceInk');
    if (!ink || gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)) return overlays.add(gl.canvas);
    if (!reduced.matches && !window.probe.measureRoot) return;
    const draw = wires.get(gl.canvas) ?? {};
    const [red, green, blue, alpha] = gl.getUniform(program, ink);
    if (!gl.isEnabled(gl.BLEND) || gl.getParameter(gl.DEPTH_WRITEMASK) || draw.wireOpacity !== undefined ||
        Math.abs(alpha - 0.13) > 1e-6 || green !== 0 || red !== (draw.surfaces ? 0 : 1) || blue !== 1 - red)
      throw new Error('Expected translucent red and blue surfaces before the wires');
    if (red) {
      const uniform = name => gl.getUniform(program, gl.getUniformLocation(program, name));
      const { clientWidth: w, clientHeight: h } = gl.canvas;
      const model = uniform('modelMatrix'), [rx, ry] = uniform('radii'), [sx, sy] = uniform('toClip');
      draw.zero = zeroSurface(w, h, w / 2 + model[12], h / 2 - model[13], rx * sx * w / 2, ry * sy * h / 2);
    }
    draw.surfaces = (draw.surfaces ?? 0) + 1;
    wires.set(gl.canvas, draw);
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
    if (mode === this.POINTS && this.getParameter(this.DRAW_FRAMEBUFFER_BINDING))
      overlays.add(this.canvas);
    // Read one frame at each stationary sample of the test clock.
    if (mode === this.POINTS && (reduced.matches || window.probe.measureRoot)) {
      const frame = wires.get(this.canvas);
      if (first === 0) {
        const program = this.getParameter(this.CURRENT_PROGRAM);
        const diameter = this.getUniformLocation(program, 'zeroDiameter');
        if (!diameter || count !== rootCount || frame?.surfaces !== 2 || frame.zeros ||
            Math.abs(this.getUniform(program, diameter) - 4 * Math.min(devicePixelRatio, 2)) > 1e-6)
          throw new Error('Expected one four-pixel red point for each zero');
        const { clientWidth: w, clientHeight: h } = this.canvas;
        const k = worldRadius(w, h) / 5.8;
        const span = 2 * Math.sqrt(goldenArea * innerWidth * innerHeight / Math.PI) * Math.sqrt(1 - k * k);
        const view = this.getUniform(program, this.getUniformLocation(program, 'zeroView'));
        if (!view || ![span / w, span / h, k].every((v, i) => Math.abs(view[i] - v) < 1e-6))
          throw new Error('The red points must share the fixed sphere projection');
        checkLens(this, program);
        frame.zeros = count;
        frame.roots = floats(this, 'position', 3 * count);
        return drawArrays.apply(this, arguments);
      }
      const orbit = window.probe.measureRoot === 'orbit';
      window.probe.measureRoot = false;
      const xyz = floats(this, 'position', 3 * (first + count));
      if (!frame?.roots?.every((value, i) => value === xyz[i]))
        throw new Error('The zero markers must follow the live root positions');
      delete frame.roots;
      const draw = { first, count, ...sphereRoots(this, xyz), ...frame };
      if (!orbit) draw.positions.length = 3 * rootCount;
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
    } else checkTriangles(this, mode);
    const result = drawArrays.apply(this, arguments);
    if (mode === this.POINTS && reduced.matches && this.drawingBufferWidth === 800 &&
        this.drawingBufferHeight === 800) {
      // Read before the browser invalidates the default drawing buffer.
      const ink = squarePixels(this);
      const draw = draws.get(this.canvas);
      draw.translucentCenter = translucentCenter(ink);
      draw.whiteCore = new Uint32Array(ink.buffer).includes(0xffffffff);
    }
    return result;
  };
  const hairline = () => Math.min(0.5, 1 / devicePixelRatio);
  function squarePixels(gl) {
    const pixels = new Uint8Array(4 * 800 * 800);
    gl.readPixels(0, 0, 800, 800, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels;
  }
  const instanced = WebGL2RenderingContext.prototype.drawElementsInstanced;
  WebGL2RenderingContext.prototype.drawElementsInstanced = function (mode, count, type, offset, instances) {
    if (instances && this.getParameter(this.DRAW_FRAMEBUFFER_BINDING)) overlays.add(this.canvas);
    const draw = wires.get(this.canvas) ?? {};
    wires.set(this.canvas, draw);
    const wire = this.getAttribLocation(this.getParameter(this.CURRENT_PROGRAM), 'branchStart') >= 0;
    if (!wire && instances) checkTriangles(this, mode);
    const square = wire && instances && reduced.matches && this.drawingBufferWidth === 800 &&
      this.drawingBufferHeight === 800;
    if (square && !draw.underlay) draw.underlay = squarePixels(this);
    if (wire && instances && (reduced.matches || window.probe.measureRoot)) {
      const program = this.getParameter(this.CURRENT_PROGRAM);
      if (reduced.matches) checkLens(this, program);
      // Both bridge batches and the local limbs use drawing-buffer pixels.
      // Check the same width during camera motion and at rest.
      const viewport = this.getUniform(program, this.getUniformLocation(program, 'viewportPixels'));
      if (viewport?.[0] !== this.drawingBufferWidth || viewport[1] !== this.drawingBufferHeight)
        throw new Error('Curve viewport must match the drawing buffer');
      const width = this.getUniform(program, this.getUniformLocation(program, 'wireWidth'));
      if (!(Math.abs(width - hairline() * Math.min(2, devicePixelRatio)) < 1e-6))
        throw new Error('Unexpected WebGL hairline width ' + width);
      const opacity = this.getUniform(program, this.getUniformLocation(program, 'wireOpacity'));
      if (!(opacity >= 0.15 && opacity <= 0.5) || (reduced.matches && opacity !== 0.5))
        throw new Error('Unexpected WebGL wire opacity ' + opacity);
      if (draw.wireOpacity !== undefined && draw.wireOpacity !== opacity)
        throw new Error('Red bridges and grey limbs must share the same opacity multiplier');
      draw.wireOpacity = opacity;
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
    if (square && instances === limbCount) {
      // Compare against the surfaces alone so the red sphere cannot
      // satisfy the red bridge check. Local limbs follow both batches.
      const bridges = squarePixels(this);
      const result = instanced.apply(this, arguments);
      const all = squarePixels(this);
      for (let i = 0; i < all.length; i += 4) {
        // Recover each pass's premultiplied ink over the tinted background.
        // A source-over draw retains (1 - newAlpha) / (1 - oldAlpha) of it.
        if (bridges[i + 3] > draw.underlay[i + 3] + 12) {
          const keep = (255 - bridges[i + 3]) / (255 - draw.underlay[i + 3]);
          if (bridges[i] - bridges[i + 1] > keep * (draw.underlay[i] - draw.underlay[i + 1]) + 5)
            draw.redBridges = true;
        }
        if (all[i + 3] > bridges[i + 3] + 12) {
          const keep = (255 - all[i + 3]) / (255 - bridges[i + 3]);
          const red = all[i] - keep * bridges[i], green = all[i + 1] - keep * bridges[i + 1];
          const blue = all[i + 2] - keep * bridges[i + 2];
          if (Math.max(red, green, blue) - Math.min(red, green, blue) <= 2) draw.grayLimbs = true;
        }
      }
      delete draw.underlay;
      return result;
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
  const ellipse = CanvasRenderingContext2D.prototype.ellipse;
  CanvasRenderingContext2D.prototype.ellipse = function (x, y, rx, ry) {
    const draw = draws.get(this.canvas);
    if (draw && reduced.matches) {
      if (!(rx > 0 && ry > 0) || draw.zeros || draw.dots)
        throw new Error('Expected sphere surfaces before point markers');
      draw.surface = { x, y, rx, ry };
    }
    return ellipse.apply(this, arguments);
  };
  const arc = CanvasRenderingContext2D.prototype.arc;
  CanvasRenderingContext2D.prototype.arc = function (x, y, radius) {
    const draw = draws.get(this.canvas);
    if (draw && reduced.matches) {
      if (this.fillStyle === '#ff0000') {
        const zero = draw.zero;
        if (this.globalAlpha !== 1 || radius !== 2 || draw.dots || !zero ||
            !(Math.hypot(x - zero.x, y - zero.y) <= zero.rx + 1e-5))
          throw new Error('Expected four-pixel red markers on the zero sphere before the buds');
        draw.zeros++;
        return arc.apply(this, arguments);
      }
      draw.dots++;
      const sphere = volumes.get(this.fillStyle);
      if (!sphere || sphere.x !== x || sphere.y !== y || sphere.inner !== 0 || sphere.radius !== radius ||
        sphere.u !== x || sphere.v !== y || !sphere.core) throw new Error('Unbounded bud volume');
      const rgb = sphere.core;
      draw.cores.push(rgb);
      draw.radii.push(radius);
      draw.centers.push(x, y);
      if (rgb.slice(1, 3) !== rgb.slice(3, 5) || rgb.slice(3, 5) !== rgb.slice(5, 7))
        throw new Error('Expected grayscale bud cores');
    }
    return arc.apply(this, arguments);
  };
  // Only bridges sample the light field at intermediate stops. Local limbs
  // interpolate between two endpoints. Check both classes independently.
  const curves = new WeakMap();
  const linear = CanvasRenderingContext2D.prototype.createLinearGradient;
  CanvasRenderingContext2D.prototype.createLinearGradient = function (...args) {
    const gradient = linear.apply(this, args);
    const draw = draws.get(this.canvas);
    if (reduced.matches && draw?.width === 800 && draw.height === 800)
      curves.set(gradient, { draw, bridge: false });
    return gradient;
  };
  const stop = CanvasGradient.prototype.addColorStop;
  CanvasGradient.prototype.addColorStop = function (at, color) {
    const sphere = volumes.get(this);
    if (sphere) sphere.core ??= color;
    const curve = curves.get(this);
    if (curve && at > 0 && at < 1) curve.bridge = true;
    if (curve && at === 1) {
      const red = parseInt(color.slice(1, 3), 16), green = parseInt(color.slice(3, 5), 16);
      if (curve.bridge && red > green) curve.draw.redBridges = true;
      else if (!curve.bridge && red === green) curve.draw.grayLimbs = true;
      else throw new Error('Unexpected connection color');
    }
    return stop.apply(this, arguments);
  };
  for (const name of ['drawImage', 'putImageData', 'stroke', 'fill']) {
    const draw = CanvasRenderingContext2D.prototype[name];
    CanvasRenderingContext2D.prototype[name] = function (...args) {
      if (name === 'drawImage' || name === 'putImageData' || this.filter !== 'none' || this.shadowBlur)
        overlays.add(this.canvas);
      if (name === 'stroke' && draws.has(this.canvas) && Math.abs(this.lineWidth - hairline()) > 1e-6)
        throw new Error('Unexpected Canvas hairline width ' + this.lineWidth);
      const frame = draws.get(this.canvas);
      if (name === 'fill' && frame?.surface) {
        if (this.fillStyle !== (frame.surfaces ? '#0000ff' : '#ff0000') || Math.abs(this.globalAlpha - 0.13) > 1e-6)
          throw new Error('Expected 13% red and blue sphere fills');
        if (frame.surfaces) frame.focal = frame.surface;
        else {
          const { x, y, rx, ry } = frame.surface;
          frame.zero = zeroSurface(frame.width, frame.height, x, y, rx, ry);
        }
        frame.surfaces++;
        delete frame.surface;
      }
      return draw.apply(this, args);
    };
  }
  // Clearing the transparent surface begins a new projected frame.
  const clear = CanvasRenderingContext2D.prototype.clearRect;
  CanvasRenderingContext2D.prototype.clearRect = function (x, y, w, h) {
    if (x === 0 && y === 0 && w === this.canvas.clientWidth && h === this.canvas.clientHeight)
      draws.set(this.canvas, { width: w, height: h, dots: 0, zeros: 0, surfaces: 0, cores: [], radii: [], centers: [] });
    return clear.apply(this, arguments);
  };

  const pending = new Set();
  const request = window.requestAnimationFrame.bind(window);
  const cancel = window.cancelAnimationFrame.bind(window);
  window.requestAnimationFrame = callback => {
    const id = request(time => {
      pending.delete(id);
      callback(window.probe.motionTime ?? time);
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
    paced: () => paced, solvers: () => [...solvers].sort(), mediaRequests,
    points(canvas) {
      const draw = { ...draws.get(canvas), overlaid: overlays.has(canvas) };
      if (force2D && reduced.matches && canvas.width === 800 && canvas.height === 800)
        draw.translucentCenter = translucentCenter(contexts.get(canvas).getImageData(0, 0, 800, 800).data);
      return draw;
    },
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
// Check the link palette across the whole scene and motion in the central area.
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
    'draw geometry directly without blur or overlays');
  assert.equal(await canvas.evaluate(el => getComputedStyle(el).filter), 'none');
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
    // Compare ink on a 32px grid. Split each pixel among its four nearest
    // samples so crossing a grid line by a fraction of a pixel doesn't
    // transfer a whole bud or hairline to a different bin in one frame.
    const columns = Math.ceil(width / 32) + 1;
    const tiles = new Float64Array(columns * (Math.ceil(height / 32) + 1));
    const shades = new Set();
    const quadrants = [0, 0, 0, 0];
    const zeroRadius = Math.sqrt((Math.sqrt(5) - 1) / 2 * innerWidth * innerHeight / Math.PI);
    let red = 0, blue = 0, markers = 0, offPalette = 0, distant = 0, background = 0, foreground = 0, changed = 0, center = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = 4 * (y * width + x);
        const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
        const distance = Math.hypot(x + 0.5 - width / 2, y + 0.5 - height / 2);
        // A single 13% blue layer contributes at most 33 blue levels
        // over green. Red and neutral ink can only reduce that difference.
        if (g > Math.min(r, b) + 2 || b - g > 36) offPalette++;
        else if (r > 245 && g < 10 && b < 10) markers++;
        else if (b > g + 25) blue++;
        else if (r > Math.max(g, b) + 5) red++;
        else if (Math.max(r, g, b) - Math.min(r, g, b) <= 2 && Math.abs(g - paper) > 12) shades.add(g);
        // Do not count the fixed red wash itself as growth or movement.
        const tint = distance < zeroRadius ? 0.13 : 0;
        const base = paper * (1 - tint);
        const ink = (Math.abs(r - base - 255 * tint) + Math.abs(g - base) + Math.abs(b - base)) / 3;
        if (r === paper && g === paper && b === paper) background++;
        else if (distance > radius && Math.abs(distance - zeroRadius) > 1 && ink > 6) distant++;
        if (x < width / 4 || x >= 3 * width / 4 || y < height / 6 || y >= 5 * height / 6) continue;
        center++;
        const tile = (y >> 5) * columns + (x >> 5);
        const u = ((x & 31) + 0.5) / 32, v = ((y & 31) + 0.5) / 32;
        tiles[tile] += ink * (1 - u) * (1 - v);
        tiles[tile + 1] += ink * u * (1 - v);
        tiles[tile + columns] += ink * (1 - u) * v;
        tiles[tile + columns + 1] += ink * u * v;
        // Count visible ink above the faintest antialiased edges.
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
    return { red, blue, markers, offPalette, distant, shades: shades.size, background, foreground, quadrants, changed, center, drift };
  }, { encoded: png.toString('base64'), paper: dark ? 30 : 255, radius: expectedRadius(clip.width, clip.height) });
  assert.equal(stats.offPalette, 0, 'only the red and blue surfaces, red markers and links, and neutral ink may appear');
  assert.ok(stats.red > 0 && stats.blue > 0, 'both sphere colors must be visible');
  assert.ok(stats.markers > 0, 'the red zero points must be visible over the translucent surfaces');
  assert.ok(stats.shades >= 16, 'expected visible tonal variation');
  assert.ok(stats.background > 0, 'bare paper must retain its original color');
  assert.ok(stats.distant > 0, 'geometry beyond the circle must remain visible');
  // Hairlines cover a smaller fraction on larger displays.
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

function verifyFraming(draw, previous) {
  assert.ok(draw.offset < 1e-6, 'the optical axis must track the bud center of mass');
  assert.ok(draw.inFrame, 'the fitted camera must contain every drawn bud');
  assert.ok(draw.cssUnit > 0);
  if (previous) assert.equal(draw.cssUnit, previous.cssUnit,
    'tracking and orbit must preserve the CSS diameter per point unit');
}

// Recover the physical reference sphere for the contact test. The viewport
// lock affects only the display of the red surface and its root markers.
function stationaryCamera(geometry, width, height, yaw) {
  const camera = new PerspectiveCamera();
  const scale = frameCamera(camera, width, height, yaw, 0.075), d = camera.position.length();
  const viewportHeight = height + (width <= 560 ? 62 : 80);
  const silhouette = Math.sqrt(0.6118 * width * viewportHeight / Math.PI);
  const outer = d * silhouette / Math.hypot(silhouette, d * scale);
  const inner = outer / Math.SQRT2;
  const frame = { width, height, reduced: true, focusCircle: { radius: inner } };
  const fitted = createDiskFraming()(camera, geometry.points, frame);
  return { camera, scale: fitted, pixels: frame.focusCircle.pixels };
}

const circleRadii = new Map();
function expectedRadius(width, height) {
  const key = width + 'x' + height;
  if (!circleRadii.has(key)) {
    const geometry = drawingGeometry(trace);
    geometry.update(visibleAt(trace, trace.duration), false);
    circleRadii.set(key, stationaryCamera(geometry, width, height, 0.22).pixels);
    geometry.dispose();
  }
  return circleRadii.get(key);
}

// Compute the entering buds independently of the contact tracker at
// stationary camera angles. Use the mature geometry without fluid motion.
function projectedBuds(yaw, width = 800, height = 520, dark = false) {
  const geometry = drawingGeometry(trace);
  const cut = visibleAt(trace, trace.duration);
  const field = rotationFlow(trace, { gravityStrength, responses }).opticalField(cut);
  geometry.update(cut, dark);
  const { camera, scale, pixels } = stationaryCamera(geometry, width, height, yaw);
  geometry.projection.frame(width, height, camera, scale, field, pixels);
  geometry.update(cut, dark);
  const dots = geometry.projection.visible();
  // Compare ambient-lit Canvas fills with the same unlit body colors.
  const color = new Color();
  for (const dot of dots) {
    dot.diameter = geometry.points.attributes.diameter.getX(dot.i);
    color.fromBufferAttribute(geometry.points.attributes.color, dot.i);
    const gray = 0.2126 * color.r + 0.7152 * color.g + 0.0722 * color.b;
    dot.uncast = '#' + color.setScalar(gray).getHexString();
  }
  geometry.dispose();
  return dots;
}

function verifyContacts(draw, dots) {
  const trigger = expectedRadius(draw.width, draw.height);
  assert.equal(draw.surfaces, 2, 'the red zero sphere and blue focal sphere each draw once');
  assert.equal(draw.zeros, rootCount, 'each zero must have a separate red marker');
  assert.equal(dots.length, trace.buds.size, 'the entire mature disk must be visible');
  assert.ok(dots.every(({ x, y, radius }) => x >= radius && x + radius <= draw.width &&
    y >= radius && y + radius <= draw.height), 'lensed silhouettes must fit inside the canvas');
  const touching = ({ x, y, radius }) => Math.hypot(x - draw.width / 2, y - draw.height / 2) <= trigger + radius;
  // Emission remains spectral during transport. Displayed buds are neutral.
  if (draw.coloredSlots) {
    verifyFraming(draw);
    assert.ok(dots.every(d => Math.abs(d.diameter * draw.cssUnit - 2 * d.radius) < 1e-5),
      'WebGL sprite diameters must match the CSS contact silhouettes at every depth');
    const contacts = dots.filter(touching);
    assert.deepEqual(draw.coloredSlots, contacts.map(dot => dot.i), 'only touching buds emit spectral light');
    assert.ok(draw.white > 0 && draw.budLight.low >= 0 && draw.budLight.high > draw.budLight.low);
    assert.ok(draw.receivedColor > 0, 'non-contacting buds receive the ambient field');
  } else {
    const { x, y, rx, ry } = draw.focal;
    assert.equal(x, draw.width / 2);
    assert.equal(y, draw.height / 2);
    assert.ok(Math.abs(rx - trigger) < 1e-5 && Math.abs(ry - trigger) < 1e-5,
      'the blue focal surface must coincide with the contact circle');
    assert.equal(draw.dots, dots.length, 'Canvas draws all terminal buds separately from zero markers');
    // Contacting buds take priority over other silhouettes within the same pixel.
    const depth = dot => touching(dot) ? (dot.depth - 1) / 2 : dot.depth;
    const uncast = dots.toSorted((a, b) => depth(b) - depth(a));
    for (let i = 0; i < uncast.length; i++)
      assert.ok(Math.abs(draw.radii[i] - uncast[i].radius) < 1e-5, 'Canvas and contact radii must agree');
    const affected = draw.cores.filter((rgb, i) => rgb !== uncast[i].uncast);
    assert.ok(affected.length > dots.length / 2, 'ambient illumination must reach even isolated Canvas buds');
  }
}

async function verifySilence(page) {
  assert.deepEqual(await page.evaluate(() => window.probe.mediaRequests), [],
    'no media capture, audio context or playback, even after gestures');
  assert.equal(await page.locator('audio, video').count(), 0);
}

async function verifySilentOrbit(page, canvas, touch) {
  const exchanges = [];
  function track(request) {
    if (request.url() === origin + '/api/memory') exchanges.push(request);
  }
  page.on('request', track);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await verifyLayout(page, false);
  const frames = () => page.evaluate(() => window.probe.frames(3));
  const trigger = expectedRadius(800, 520);
  const inside = d => Math.hypot(d.x - 400, d.y - 260) <= trigger + d.radius;
  let dots = projectedBuds(0.22);
  // A trusted tap on empty paper should neither play nor train the model.
  assert.ok(!dots.some(d => Math.hypot(d.x - 4, d.y - 4) <= d.radius));
  if (touch) await page.touchscreen.tap(4, 4);
  else await page.mouse.click(4, 4);
  await frames();
  let step = 0, entered = false, exited = false;
  async function turn(direction) {
    step += direction;
    const occupied = new Set(dots.filter(inside).map(d => d.node));
    dots = projectedBuds(0.22 + step * 0.05);
    const touching = new Set(dots.filter(inside).map(d => d.node));
    entered ||= [...touching].some(node => !occupied.has(node));
    exited ||= [...occupied].some(node => !touching.has(node));
    await canvas.evaluate((el, key) => {
      // One keyboard tap between animation frames turns exactly 0.05 radians.
      for (const type of ['keydown', 'keyup'])
        el.dispatchEvent(new KeyboardEvent(type, { key, cancelable: true }));
    }, direction > 0 ? 'ArrowRight' : 'ArrowLeft');
    await frames();
    const draw = await canvas.evaluate(el => window.probe.points(el));
    verifyContacts(draw, dots);
    assert.equal(draw.overlaid, false, 'contact illumination must not add an overlay');
    if (draw.view)
      assert.ok(Math.abs(draw.angle) < 1e-6 && draw.error < 1e-6,
        'manual orbit must move the camera without turning the sphere toward it');
  }
  await turn(-1);
  await turn(-1);
  await page.mouse.move(240, 220);
  await page.mouse.down();
  await page.mouse.move(240.25, 220);
  await frames();
  await page.mouse.move(240, 220);
  await page.mouse.up();
  await frames();
  await turn(1);
  assert.ok(entered && exited, 'exercise both contact entry and exit');
  await verifySilence(page);

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await frames();
  await canvas.press('Space');
  const stopped = async () => {
    await frames();
    assert.equal(await page.evaluate(() => window.probe.resources().pending), 0);
  };
  await stopped();
  await canvas.press('Space');
  const learned = () => page.evaluate(() => JSON.parse(localStorage.getItem('colonization.memory.v4')));
  assert.equal(await learned(), null, 'automatic contacts and synthetic events supply no training pairs');
  // A normal orbit should also drive the circle, with no direct bud selection.
  await page.keyboard.down('ArrowRight');
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(() => !!localStorage.getItem('colonization.memory.v4'));
  const evidence = await learned();
  assert.ok(evidence.tempo[0] > 0 && evidence.edges.length, 'two trusted gestures teach a transition');
  await frames();
  await page.keyboard.up('ArrowRight');
  assert.deepEqual(await learned(), evidence, 'automatic motion cannot record another observation');
  await canvas.press('r');
  await frames();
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
  await verifySilence(page);
  console.log('Verified silent contacts, steering, pause, replay and gesture memory.');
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
  const description = await canvas.getAttribute('aria-description');
  assert.doesNotMatch(description, /audio|sound|tone|blur|microphone|press m\b/i);
  assert.match(description, /red.*associated zeros.*gr[ae]y.*neighborhood/i);
  await verifyKeyboardFocus(canvas);
  await page.keyboard.press('m');
  await verifyKeyboardFocus(canvas);
  if (touch) await logo.tap();
  else await logo.click();
  await page.evaluate(() => window.probe.frames(2));
  await verifyKeyboardFocus(canvas);
  await verifySilence(page);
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
  await verifySilence(page);
  assert.equal(await page.locator(staticLogo).count(), 1);
  assert.equal(await page.locator('.drawing, .annotation, canvas, svg, aside').count(), 0);
  console.log('Verified the static logo and clean replacement without media capture.');
}

// Compare the entire physical trajectory with and without steering.
// The point buffer contains world positions before lensing or projection.
async function verifyShiftOrbit(page, canvas) {
  const dt = 1 / 60;
  const step = () => canvas.evaluate(async (el, dt) => {
    const probe = window.probe;
    probe.motionTime += 1000 * dt;
    probe.measureRoot = 'orbit';
    for (let n = 0; n < 120 && probe.measureRoot; n++) await probe.frames(1);
    if (probe.measureRoot) throw new Error('Missing orbit frame');
    return probe.points(el);
  }, dt);
  const yaw = ({ view }) => Math.atan2(-view[8], view[0]);
  async function fromRest() {
    // Reduced motion resets the mature tree, fluid and metric history.
    // Give each run exactly the same sequence of integration intervals.
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(async () => {
      await window.probe.frames(2);
      window.probe.motionTime = 0;
    });
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.evaluate(() => window.probe.frames(2));
    return step();
  }
  const rest = await fromRest(), idle = [];
  assert.equal(rest.positions.length, 3 * (rootCount + trace.buds.size));
  for (let i = 0; i < 6; i++) idle.push(await step());
  verifyFraming(rest);
  for (const sample of idle) verifyFraming(sample, rest);
  assert.ok(idle.at(-1).positions.some((x, i) => i >= 3 * rootCount && Math.abs(x - rest.positions[i]) > 1e-5),
    'gravity must move the buds with no camera input');
  function checkMotion(draw, reference) {
    verifyFraming(draw, reference);
    assert.ok(draw.radialError < 1e-6, 'steering must preserve the full root sphere');
    assert.equal(draw.positions.length, reference.positions.length);
    assert.ok(draw.positions.every((x, i) => Math.abs(x - reference.positions[i]) < 1e-6),
      'steering must leave every root and bud on its unforced trajectory');
  }
  for (const shifted of [false, true]) {
    let previous = await fromRest();
    checkMotion(previous, rest);
    if (shifted) await page.keyboard.down('Shift');
    await page.keyboard.down('ArrowRight');
    for (let i = 0; i < 5; i++) {
      const moving = await step();
      const turn = yaw(moving) - yaw(previous);
      assert.ok(Math.abs(turn - (shifted ? -1 : 1) * 0.8 * dt) < 1e-6,
        'the camera must turn at constant speed from the first frame, reversed by Shift');
      checkMotion(moving, idle[i]);
      previous = moving;
    }
    if (!shifted) {
      await page.keyboard.up('ArrowRight');
      const released = await step();
      checkMotion(released, idle[5]);
      assert.deepEqual(released.view, previous.view, 'releasing the arrow stops rotation immediately');
      continue;
    }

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
    assert.ok(paused.radialError < 1e-6);
    assert.deepEqual(paused.view, previous.view, 'pausing preserves the camera orientation');
    assert.equal(await page.evaluate(() => window.probe.resources().pending), 0);
    await page.keyboard.up('ArrowRight');
    await page.keyboard.up('Shift');
    await page.keyboard.press('Space');
    await page.evaluate(() => window.probe.frames(1)); // Resume starts at zero delta.
    const resumed = await step();
    assert.ok(resumed.radialError < 1e-6);
    assert.deepEqual(resumed.view, previous.view, 'Space must clear held keys before resuming');
    checkMotion(resumed, idle[5]); // Pausing must not erase orbital momentum.
  }
  console.log('Verified camera-only steering and matching gravity-driven root and bud trajectories.');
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
        if (mode === gl.POINTS && args[0] !== 0) {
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
    if (request.resourceType() === 'media' || /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(new URL(request.url()).pathname))
      errors.push('Unexpected media request ' + request.url());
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
    squareRadius: expectedRadius(800, 800) });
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
  // Leave enough time for the browser to attempt a first paint while
  // the shadow stylesheet is in flight. The intrinsic canvas dimensions
  // must never become the reference frame for the red sphere.
  let earlyDraw;
  await page.route('**/view-*.css', async route => {
    earlyDraw = await page.evaluate(async () => {
      await window.probe.frames(2);
      const host = document.querySelector('spec-z-app');
      const canvas = host.firstElementChild.shadowRoot.querySelector('canvas');
      return !!window.probe.points(canvas).zero;
    });
    await route.continue();
  }, { times: 1 });
  await page.reload();
  assert.equal(earlyDraw, false, 'wait for CSS sizing before the first projection');
  await verifyLayout(page, false);
  const canvas = page.locator('spec-z-app canvas');
  await verifyKeyboardFocus(canvas);
  await canvas.evaluate(el => el.blur());
  await verifyKeyboardFocus(canvas);
  const context = await canvas.evaluate(el => window.probe.context(el));
  assert.equal(context, force2D ? '2d' : 'webgl2');
  assert.ok(await page.evaluate(() => window.probe.paced()), 'WASM pacing active under the site policy');
  assert.deepEqual(await page.evaluate(() => window.probe.solvers()),
    ['diffusion', 'exchange', 'fluid', 'gravity', 'history', 'lighting', 'receivers', 'surface'], 'WebAssembly solvers active under the site policy');
  // Sample the same 200 ms of motion on both renderers. The fainter
  // wires give moving buds more weight in the ink comparison, so check
  // continuity every 50 ms while keeping the same 60 Hz simulation steps.
  // Compositing and decoding screenshots can cost several extra frames
  // on a software GPU. Do not count that time as motion of the tree.
  await page.evaluate(async () => {
    window.probe.motionTime = 0;
    await window.probe.frames(2);
  });
  const sample = () => canvas.evaluate(async el => {
    const probe = window.probe;
    probe.measureRoot = true;
    for (let n = 0; n < 120 && probe.measureRoot; n++) await probe.frames(1);
    if (probe.measureRoot) throw new Error('Missing geometry');
    return probe.points(el);
  });
  let prior = force2D ? undefined : await sample();
  await capture(page, false, true);
  for (let i = 0; i < 4; i++) {
    await page.evaluate(async () => {
      const probe = window.probe;
      await probe.frames(1); // The first frame after resume has zero delta.
      for (let step = 0; step < 3; step++) {
        probe.motionTime += 1000 / 60;
        await probe.frames(1);
      }
    });
    if (!force2D) {
      const current = await sample();
      verifyFraming(current, prior);
      assert.deepEqual(current.view, prior.view, 'the idle camera keeps its orientation');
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
  await verifySilence(page);
  await verifySilentOrbit(page, canvas, !force2D);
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
      await verifySilence(page);
      if (name === 'square') {
        assert.ok(draw.translucentCenter, 'two 13% surfaces should overlap at about 62/255 alpha');
        assert.ok(draw.redBridges && draw.grayLimbs, 'red shared-zero links and gray neighborhood links');
        if (dark) assert.ok(force2D ? draw.cores.includes('#ffffff') : draw.whiteCore, 'a bud core must reach #fff');
      }
      const dots = projectedBuds(0.22, clip.width, clip.height, dark);
      verifyContacts(draw, dots);
      if (!force2D) {
        assert.equal(draw.first, rootCount, 'WebGL must skip every root in the bud pass');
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
      await page.keyboard.press('-');
      await page.evaluate(() => window.probe.frames(6));
      assert.ok(still.png.equals((await capture(page, dark)).png), name + ' reduced motion should be still');
      if (name === 'square') {
        for (const gesture of [{ deltaY: -1200 }, { deltaY: 115, ctrlKey: true }]) {
          const handled = await canvas.evaluate((el, init) =>
            !el.dispatchEvent(new WheelEvent('wheel', { ...init, cancelable: true })), gesture);
          assert.ok(handled, 'trackpad zoom should consume the gesture over the canvas');
          await page.evaluate(() => window.probe.frames(6));
          assert.equal(await page.evaluate(() => window.probe.resources().pending), 0);
          assert.ok(!still.png.equals(await page.screenshot({ clip })), 'zoom should redraw a still frame');
          const current = await canvas.evaluate(el => window.probe.points(el));
          assert.deepEqual(current.zero, draw.zero, 'manual zoom must leave the zero sphere fixed');
          if (!force2D) {
            const ratio = current.projectionX / draw.projectionX;
            assert.ok(gesture.ctrlKey ? ratio < 0.4 : ratio > 6, 'manual zoom passes the old limits');
            assert.equal(current.cssUnit, draw.cssUnit);
          }
          await page.keyboard.press('0');
          await page.evaluate(() => window.probe.frames(6));
          // Canvas can blend overlapping translucent strokes in a different
          // order after clipping. Compare every bud directly on that path.
          if (force2D) assert.deepEqual(await canvas.evaluate(el => window.probe.points(el)), draw);
          else assert.ok(still.png.equals(await page.screenshot({ clip })), '0 restores the all-bud fit');
        }
      }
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
