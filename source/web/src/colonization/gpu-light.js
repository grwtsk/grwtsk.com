import { interference } from './gpu-interference.js';
import { diffusion, heat } from './gpu-diffusion.js';
import { exterior } from './gpu-exterior.js';

// One invocation per source. Carry separate real and imaginary parts in
// linear RGB until detection. Rendering never feeds the motion solver.
const sources = /* wgsl */ `
struct Parameters {
  dims: vec3u, outer: u32,
  origin: vec3f, scale: f32,
  extent: vec3u, dense: u32,
  count: u32, buds: u32, wires: u32, profiles: u32,
  unitEnergy: f32, reference: f32, cells: u32, side: u32,
  spacing: f32, metricFactor: f32,
}
struct Lamp {
  position: vec3f, radius: f32,
  re: vec3f, slot: f32,
  im: vec3f, pad: f32,
}
struct Term {
  p: vec3f, d: f32, a: f32, b: f32, filler: vec2f,
}
@group(0) @binding(0) var<uniform> params: Parameters;
@group(0) @binding(1) var<storage, read_write> lamps: array<Lamp>;
@group(0) @binding(2) var<storage, read> lut: array<vec2f>;
@group(0) @binding(3) var<storage, read> terms: array<Term>;
@group(0) @binding(4) var<storage, read> cells: array<u32>;
@group(0) @binding(5) var<storage, read_write> blocks: array<vec4f>;
@group(0) @binding(6) var<storage, read_write> grid: array<vec4f>;
@group(0) @binding(7) var<storage, read_write> scratch: array<vec4f>;
@group(0) @binding(8) var<storage, read> points: array<vec4f>;
@group(0) @binding(9) var<storage, read_write> result: array<vec4f>;
@group(0) @binding(10) var<storage, read> sources: array<vec4f>;
@group(0) @binding(13) var<storage, read_write> masks: array<u32>;
@group(0) @binding(14) var<storage, read> potential: array<f32>;

const weights = vec3f(0.2126, 0.7152, 0.0722);

// Reconstruct g² at the source from the periodic snapshot. This copy
// is read-only and cannot change the lapse used for particle transport.
fn sourceRate(p: vec3f) -> f32 {
  let n = params.side;
  let q = p / params.spacing + 0.5 * f32(n - 1u);
  let base = vec3u(floor(q) - f32(n) * floor(q / f32(n)));
  let t = fract(q);
  var psi = 0.0;
  for (var i = 0u; i < 8u; i++) {
    let delta = (vec3u(i) >> vec3u(0u, 1u, 2u)) & vec3u(1u);
    let cell = (base + delta) % vec3u(n);
    let w = select(1.0 - t, t, delta != vec3u(0u));
    psi += w.x * w.y * w.z * potential[(cell.z * n + cell.y) * n + cell.x];
  }
  return 1.0 + params.metricFactor * psi;
}

@compute @workgroup_size(64)
fn emit(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.count) { return; }
  let p = sources[4u*i];
  let c = sources[4u*i + 1u];
  let a = sources[4u*i + 2u];
  let b = sources[4u*i + 3u];
  var re = a.xyz;
  var im = b.xyz;
  var rgb = c.rgb;
  if (b.w == 0.0) {
    let w = rgb * weights;
    rgb = vec3f(w.x + w.y + w.z);
    if (c.w < 0.0) {
      var phase = vec2f(dot(w, re), dot(w, im));
      if (length(phase) > 0.0) { phase = normalize(phase); }
      else {
        let best = select(select(0u, 2u, w.z > w.x), 1u, w.y > w.x && w.y >= w.z);
        phase = vec2f(re[best], im[best]);
      }
      re = vec3f(phase.x);
      im = vec3f(phase.y);
    }
  }
  let g2 = sourceRate(p.xyz);
  let magnitude = sqrt((a.w * g2 * g2) * rgb);
  lamps[i] = Lamp(p.xyz, p.w, magnitude * re, c.w, magnitude * im, 0.0);
}

fn termPower(t: Term) -> vec3f {
  let a = lamps[u32(t.a)];
  if (t.a == t.b) {
    return (params.unitEnergy * a.radius * a.radius * a.radius / params.reference)
      * (a.re * a.re + a.im * a.im);
  }
  return crossTerm(a, lamps[u32(t.b)], t.d) / params.reference;
}
`;

// Split heavily occupied cells into small blocks. Each lane prepares
// one source, then gathers one of the 64 target voxels. A second pass
// merges blocks in fixed order without floating-point atomics.
const deposit = /* wgsl */ `
var<workgroup> wxs: array<vec4f,64>;
var<workgroup> wys: array<vec4f,64>;
var<workgroup> wzs: array<vec4f,64>;
var<workgroup> rgbPower: array<vec3f,64>;

@compute @workgroup_size(64)
fn splat(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
  let offset = params.cells + 1u + 2u * group.x;
  let count = cells[offset + 1u];
  if (lane < count) {
    let term = terms[cells[offset] + lane];
    wxs[lane] = fieldBasis(term.p.x);
    wys[lane] = fieldBasis(term.p.y);
    wzs[lane] = fieldBasis(term.p.z);
    rgbPower[lane] = termPower(term);
  }
  workgroupBarrier();
  var rgb = vec3f(0.0);
  for (var i = 0u; i < count; i++) {
    let w = wzs[i][lane >> 4u] * wys[i][(lane >> 2u) & 3u] * wxs[i][lane & 3u];
    rgb += w * rgbPower[i];
  }
  blocks[group.x * 64u + lane] = vec4f(rgb, 0.0);
}

@compute @workgroup_size(4,4,4)
fn assemble(@builtin(global_invocation_id) id: vec3u) {
  let n = params.extent;
  var rgb = vec3f(0.0);
  // Four heat steps fit inside the six-cell halo. The padded area
  // and the two outermost layers cannot receive a dense deposit.
  if (all(id >= vec3u(2u)) && all(id + 1u < n)) {
    for (var z = 0u; z < 4u; z++) {
      for (var y = 0u; y < 4u; y++) {
        let cell = ((id.z + 1u - z) * n.y + id.y + 1u - y) * n.x + id.x - 2u;
        var first = cells[cell];
        for (var x = 0u; x < 4u; x++) {
          let end = cells[cell + x + 1u];
          for (var k = first; k < end; k++) {
            rgb += blocks[64u*k + z*16u + 4u*y + 3u-x].rgb;
          }
          first = end;
        }
      }
    }
  }
  grid[(id.z * params.dims.y + id.y) * params.dims.x + id.x] = vec4f(rgb, 0.0);
}
`;

// Buds and unlit wire endpoints receive direct waves. An incident wave
// on a lit wire already carries the signed sum. Its ambient field is
// still sampled, as are all the original bridge subdivision points.
const gather = /* wgsl */ `
// Conservative support intervals, one bit per emitter. Only the bin
// number wraps. The final 3D test still uses the original separation.
var<workgroup> axes: array<atomic<u32>,768>;
fn bins(p: vec3f) -> vec3i {
  return vec3i(floor(p * (16.0 * params.scale)));
}

@compute @workgroup_size(32)
fn intervals(@builtin(global_invocation_id) id: vec3u,
             @builtin(local_invocation_index) lane: u32) {
  if (id.x < params.count) {
    let lamp = lamps[id.x];
    let r = vec3f(lamp.radius * 1.000001);
    let lo = bins(lamp.position - r);
    let hi = bins(lamp.position + r);
    for (var k = 0u; k < 3u; k++) {
      let span = min(255, hi[k] - lo[k]);
      for (var j = 0; j <= span; j++) {
        atomicOr(&axes[256u*k + (u32(lo[k]+j) & 255u)], 1u << lane);
      }
    }
  }
  workgroupBarrier();
  let words = (params.count + 31u) >> 5u;
  for (var j = lane; j < 768u; j += 32u) {
    masks[j * words + id.x / 32u] = atomicLoad(&axes[j]);
  }
}

@compute @workgroup_size(64)
fn illuminate(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  let n = params.buds + params.wires;
  if (i >= n) { return; }
  let point = points[i];
  let ambient = sampleField(point.xyz);
  result[i] = ambient;
  if (point.w == -2.0) { return; }
  var re = vec3f(0.0);
  var im = vec3f(0.0);
  var emission = vec3f(0.0);
  let words = (params.count + 31u) >> 5u;
  let base = ((vec3u(bins(point.xyz)) & vec3u(255u)) + vec3u(0u,256u,512u)) * words;
  for (var k = 0u; k < words; k++) {
    var hits = masks[base.x + k] & masks[base.y + k] & masks[base.z + k];
    while (hits != 0u) {
      let j = 32u * k + countTrailingZeros(hits);
      hits &= hits - 1u;
      let lamp = lamps[j];
      let dp = (point.xyz - lamp.position) - sources[4u*params.count + j].xyz;
      let square = dot(dp, dp);
      let radius2 = lamp.radius * lamp.radius;
      if (square >= radius2) { continue; }
      if (i < params.buds && lamp.slot == point.w) {
        emission = lamp.re * lamp.re + lamp.im * lamp.im;
        continue;
      }
      let phase = directWave(square / radius2);
      re += phase.x * lamp.re - phase.y * lamp.im;
      im += phase.x * lamp.im + phase.y * lamp.re;
    }
  }
  var incoming = re * re + im * im;
  if (i < params.buds) {
    incoming *= 0.07957747154594767;
    let pigment = points[n + i];
    let source = emission + pigment.rgb * (ambient.yzw + incoming);
    let brightness = dot(source, weights) * (1.0 - exp(-pigment.w / 1.5));
    result[2u*n + i] = vec4f(emission, brightness);
  }
  result[n + i] = vec4f(incoming, 0.0);
}

@compute @workgroup_size(64)
fn profiles(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.profiles * 17u) { return; }
  let n = params.buds + params.wires;
  let j = n + params.buds + (i / 17u) * 3u;
  let a = points[j];
  let b = points[j + 1u];
  let c = points[j + 2u];
  let t = f32(i % 17u) / 16.0;
  let u = 1.0 - t;
  let p = u*u*u*a.xyz + 3.0*u*u*t*vec3f(b.zw, c.x) +
          3.0*u*t*t*c.yzw + t*t*t*vec3f(a.w, b.xy);
  result[2u*n + params.buds + i] = sampleField(p);
}

var<workgroup> peaks: array<f32, 128>;
@compute @workgroup_size(128)
fn whitePoint(@builtin(local_invocation_index) lane: u32) {
  let off = 2u*(params.buds + params.wires);
  var peak = 0.0;
  for (var i = lane; i < params.buds; i += 128u) {
    peak = max(peak, result[off + i].w);
  }
  peaks[lane] = peak;
  workgroupBarrier();
  for (var size = 64u; size > 0u; size = size >> 1u) {
    if (lane < size) { peaks[lane] = max(peaks[lane], peaks[lane + size]); }
    workgroupBarrier();
  }
  if (lane == 0u) { result[off].w = peaks[0]; }
}
`;

export const lightingShader = sources + interference + deposit + heat + exterior + diffusion + gather;
