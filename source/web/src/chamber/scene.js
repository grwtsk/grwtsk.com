import { near, opacity, pitch, project } from './helix.js';

// A segment is two world-space endpoints, linear RGB, opacity and CSS
// width. Negative widths indicate a circular point of that radius.
const stride = 11;
export function segments(capacity) {
  const data = new Float32Array(capacity * stride);
  let used = 0;
  return {
    add(a, b, color, alpha, width) {
      data.set(a, used);
      data.set(b, used + 3);
      data.set(color, used + 6);
      data[used + 9] = alpha;
      data[used + 10] = width;
      used += stride;
    },
    finish() { return data.subarray(0, used); },
  };
}

// Each segment expands into a thin strip in the image plane. Preserve
// homogeneous depth at both ends so crossing strands occlude correctly.
const vertex = `#version 300 es
precision highp float;
layout(location=0) in vec3 a;
layout(location=1) in vec3 b;
layout(location=2) in vec4 tint;
layout(location=3) in float size;
uniform vec4 X, Y, Z;
uniform vec2 viewport;
uniform float offsetZ, travel;
out vec4 color;
out vec2 edge;
flat out float mark;
vec3 view(vec3 p) {
  vec4 v = vec4(p.xy, p.z + offsetZ, 1.);
  return vec3(dot(X, v), dot(Y, v), dot(Z, v));
}
void main() {
  vec3 p = view(a), q = view(b);
  float u = float((gl_VertexID % 4) / 2), v = float(gl_VertexID % 2) * 2. - 1.;
  vec3 t = mix(p, q, u);
  vec2 delta = q.xy / max(q.z, .001) - p.xy / max(p.z, .001);
  vec2 normal = vec2(-delta.y, delta.x) / max(length(delta), .00001);
  mark = size;
  edge = vec2(2.*u - 1., v);
  vec2 shift = size < 0. ? edge * (0.6 - size) : normal * v * (0.6 + size * .5);
  vec2 xy = t.xy + t.z * shift;
  gl_Position = vec4(2. * xy * vec2(1.,-1.) / viewport, t.z - 2. * ${near}, t.z);
  if (min(p.z,q.z) <= ${near}) gl_Position = vec4(2.,2.,2.,1.);
  float depth = ((a.z + b.z)*.5 + offsetZ) / ${pitch} + travel;
  float fade = size < 0. || size > 1. ? 1. : exp(-${1.6 * Math.log((1+Math.sqrt(5))/2)} * abs(depth));
  color = vec4(tint.rgb, tint.a * fade);
}`;
const fragment = `#version 300 es
precision highp float;
in vec4 color;
in vec2 edge;
flat in float mark;
out vec4 pixel;
void main() {
  float r = mark < 0. ? -mark : mark * .5;
  float d = (mark < 0. ? length(edge) : abs(edge.y)) * (r + .6);
  float aa = max(.25, fwidth(d));
  float coverage = clamp(.5 + (r - d) / aa, 0., 1.);
  if (coverage * color.a < .002) discard;
  pixel = vec4(color.rgb, color.a * coverage);
}`;

function program(gl) {
  const id = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS))
      throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(id, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(id);
  if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(id));
  return id;
}

function gpu(gl) {
  const id = program(gl);
  const loc = name => gl.getUniformLocation(id, name);
  const X = loc('X'), Y = loc('Y'), Z = loc('Z');
  const viewport = loc('viewport'), travel = loc('travel'), offsetZ = loc('offsetZ');
  gl.useProgram(id);
  // Pack each layer once. A single indexed draw per turn also avoids
  // emulating thousands of tiny instances on software WebGL drivers.
  const buffers = new Map();
  const indices = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices);
  let capacity = 0;
  function bind(data) {
    const count = data.length / stride;
    if (count > capacity) {
      capacity = count;
      const index = new Uint32Array(6 * count);
      for (let i = 0, j = 0; i < count; i++, j += 4)
        index.set([j, j + 1, j + 2, j + 2, j + 1, j + 3], i * 6);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, index, gl.STATIC_DRAW);
    }
    let buffer = buffers.get(data);
    if (!buffer) {
      buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      const vertices = new Float32Array(4 * data.length);
      for (let i = 0; i < data.length; i += stride) {
        const record = data.subarray(i, i + stride);
        for (let j = 0; j < 4; j++) vertices.set(record, 4 * i + stride * j);
      }
      gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
      buffers.set(data, buffer);
    } else gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const [i, size, start] of [[0, 3, 0], [1, 3, 3], [2, 4, 6], [3, 1, 10]]) {
      gl.enableVertexAttribArray(i);
      gl.vertexAttribPointer(i, size, gl.FLOAT, false, 4 * stride, 4 * start);
    }
  }
  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.enable(gl.BLEND);
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  return (view, layers) => {
    for (const [data, buffer] of buffers) {
      if (layers.some(layer => layer.data === data)) continue;
      gl.deleteBuffer(buffer);
      buffers.delete(data);
    }
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.uniform4fv(X, view.x);
    gl.uniform4fv(Y, view.y);
    gl.uniform4fv(Z, view.z);
    gl.uniform2f(viewport, view.width, view.height);
    gl.uniform1f(travel, view.travel);
    for (const { data, offset = 0, foreground } of layers) {
      if (foreground) gl.clear(gl.DEPTH_BUFFER_BIT);
      gl.uniform1f(offsetZ, pitch * offset);
      if (!data.length) continue;
      bind(data);
      gl.drawElements(gl.TRIANGLES, 6 * data.length / stride, gl.UNSIGNED_INT, 0);
    }
  };
}

// Software projection for browsers without WebGL2. Traverse far turns
// first. Points are always drawn last so they remain selectable.
function software(ctx) {
  return (view, layers) => {
    const { width, height } = view, w = ctx.canvas.width, h = ctx.canvas.height;
    ctx.setTransform(w / width, 0, 0, h / height, w / 2, h / 2);
    ctx.clearRect(-width / 2, -height / 2, width, height);
    for (const { data, offset = 0, foreground } of layers) {
      for (let i = 0; i < data.length; i += stride) {
        const a = project(view, data.subarray(i, i + 3), offset);
        const b = project(view, data.subarray(i + 3, i + 6), offset);
        if (!a || !b) continue;
        const depth = (data[i + 2] + data[i + 5]) / (2 * pitch) + offset + view.travel;
        ctx.globalAlpha = data[i + 9] * (foreground ? 1 : opacity(depth));
        const color = 'rgb(' + Math.round(255 * data[i + 6]) + ',' +
          Math.round(255 * data[i + 7]) + ',' + Math.round(255 * data[i + 8]) + ')';
        const size = data[i + 10];
        ctx.beginPath();
        if (size < 0) {
          ctx.fillStyle = color;
          ctx.arc(a.x, a.y, -size, 0, 2 * Math.PI);
          ctx.fill();
        } else {
          ctx.lineWidth = size;
          ctx.strokeStyle = color;
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }
    ctx.globalAlpha = 1;
  };
}

const scenes = new WeakMap();
export function renderScene(canvas, view, layers) {
  let scene = scenes.get(canvas);
  if (!scene) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: true });
    if (gl) {
      let render = gpu(gl);
      canvas.addEventListener('webglcontextlost', event => event.preventDefault());
      canvas.addEventListener('webglcontextrestored', () => {
        render = gpu(gl);
        scene.paint(scene.view, scene.layers);
      });
      scene = { type: 'webgl2', paint: (v, l) => { if (!gl.isContextLost()) render(v, l); } };
    } else scene = { type: 'canvas', paint: software(canvas.getContext('2d')) };
    scenes.set(canvas, scene);
  }
  scene.view = view;
  scene.layers = layers;
  scene.paint(view, layers);
  return scene.type;
}
