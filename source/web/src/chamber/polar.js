// Angular columns start at twelve o'clock and wrap clockwise.
const tau = 2 * Math.PI;
const rows = 384;
const cols = 1024;

// A row of radius y has about 2πy pixel centres. Use fewer angular bins
// than pixels, including at small radii, so every bin reaches the image.
function width(y) {
  return Math.min(cols, 4 * y);
}

function wrap(x, n) {
  return x < 0 ? x + n : x >= n ? x - n : x;
}

// Both paths take every rank. Small apertures animate individual curves.
// Denser apertures accumulate their coverage at raster resolution.
export function createField(count) {
  const paths = count <= 2048 ? new Float64Array(count * 4) : null;
  const raster = paths ? null : density();
  let n = 0;
  return {
    add(radius, phase, delta, w) {
      if (paths) {
        const i = n * 4;
        paths[i] = radius;
        paths[i + 1] = phase;
        paths[i + 2] = delta;
        paths[i + 3] = w;
      } else {
        raster.add(radius, phase, delta, w);
      }
      n++;
    },
    finish() {
      if (n !== count) throw new RangeError('Incomplete spectral field');
      return paths ? { count, paths } : { count, ...raster.finish() };
    },
  };
}

// A ramp 1/L, 2/L, …, 1 has just three nonzero second differences.
// Paint it on a doubled circle, then integrate twice and fold. Work is
// linear in the number of ranks plus the raster size, even for long arcs.
const stride = 2 * cols + 2;
function paint(arcs, tips, row, n, end, length, slope) {
  const i = row * stride + n + end + 1;
  arcs[i - length] += slope;
  arcs[i] -= 1 + slope;
  arcs[i + 1] += 1;
  tips[row * cols + end]++;
}

function density() {
  const arcs = new Float64Array(2 * rows * stride);
  const tips = new Uint32Array(2 * rows * cols);
  const motion = new Float64Array(rows);
  const size = new Uint32Array(rows);

  function add(radius, phase, delta, w) {
    const row = (radius * (rows - 1) + 0.5) | 0;
    const n = width(row);
    const length = Math.max(1, (n * w + 0.5) | 0);
    const slope = 1 / length;
    const step = n / tau;
    const a = phase * step + 0.5;
    paint(arcs, tips, row, n, wrap(a | 0, n), length, slope);
    paint(arcs, tips, row + rows, n, wrap(Math.floor(a + delta * step), n), length, slope);
    size[row]++;
    motion[row] += delta;
  }

  function finish() {
    // Two channels per crossing, with a row count and angular motion.
    const pixels = new Uint8ClampedArray(4 * rows * cols);
    for (let y = 0; y < rows; y++) {
      if (!size[y]) continue;
      const n = width(y);
      motion[y] *= n / (tau * size[y]);
      for (const row of [y, y + rows]) {
        const start = row * stride;
        let slope = 0, value = 0;
        for (let x = start; x < start + 2 * n; x++) {
          slope += arcs[x];
          value += slope;
          arcs[x] = value;
        }
        // Compress accumulated coverage locally to keep dense arcs and
        // phase peaks distinct without throwing away overlapping ranks.
        const base = size[y] / n;
        const norm = 1.5 + 0.45 * size[y];
        for (let x = 0; x < n; x++) {
          const i = start + x;
          const ink = tips[row * cols + x];
          const j = 2 * (row * cols + x);
          pixels[j] = 255 * (1 - Math.exp(-(arcs[i] + arcs[i + n]) / norm));
          pixels[j + 1] = 255 * ink / (ink + 0.5 + 3 * base);
        }
      }
    }
    return { pixels, motion, size };
  }
  return { add, finish };
}

const surfaces = new WeakMap();
function surface(ctx) {
  const cached = surfaces.get(ctx);
  if (cached) return cached;
  const side = 2 * rows;
  const layer = document.createElement('canvas');
  layer.width = layer.height = side;
  const buffer = layer.getContext('2d');
  const image = buffer.createImageData(side, side);
  const polar = new Int32Array(side * side);
  for (let i = 0; i < polar.length; i++) {
    const x = (i % side) - rows + 0.5;
    const y = Math.floor(i / side) - rows + 0.5;
    const row = Math.round(Math.sqrt(x * x + y * y));
    if (row >= rows) continue;
    const n = width(row);
    const col = Math.round(Math.atan2(x, -y) * n / tau);
    polar[i] = row * cols + wrap(col, n);
  }
  const result = { layer, buffer, image, polar, shift: new Int32Array(2 * rows) };
  surfaces.set(ctx, result);
  return result;
}

function drawDensity(ctx, field, R, mix, dark) {
  const { pixels, motion } = field;
  const { layer, buffer, image, polar, shift } = surface(ctx);
  // Move each row at its mean angular velocity and blend the forward
  // and backward projections. Both endpoint images use the original
  // individual phases, even when several different speeds share a row.
  for (let y = 0; y < rows; y++) {
    shift[y] = Math.round(mix * motion[y]);
    shift[y + rows] = Math.round((mix - 1) * motion[y]);
  }
  const out = image.data;
  const ink = dark ? 250 : 30;
  const blue = dark ? [146, 199, 255] : [6, 76, 185];
  for (let i = 0; i < polar.length; i++) {
    const bin = polar[i];
    const row = Math.floor(bin / cols);
    const col = bin % cols;
    const n = width(row);
    const j = 2 * (row * cols + wrap(col - shift[row], n));
    const k = 2 * ((row + rows) * cols + wrap(col - shift[row + rows], n));
    const dot = pixels[j + 1] * (1 - mix) + pixels[k + 1] * mix;
    const arc = (pixels[j] * (1 - mix) + pixels[k] * mix) * (1 - dot / 255);
    const alpha = dot + arc;
    out[4 * i + 3] = alpha;
    if (!alpha) continue;
    const f = dot / alpha;
    out[4 * i] = blue[0] + f * (ink - blue[0]);
    out[4 * i + 1] = blue[1] + f * (ink - blue[1]);
    out[4 * i + 2] = blue[2] + f * (ink - blue[2]);
  }
  buffer.putImageData(image, 0, 0);
  const r = R * rows / (rows - 1);
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(layer, -r, -r, 2 * r, 2 * r);
}

export function drawField(ctx, field, R, scale, mix, dark) {
  if (field.pixels) return drawDensity(ctx, field, R, mix, dark);
  const { paths, count } = field;
  const density = Math.max(1, Math.sqrt(count / 150));
  ctx.lineWidth = 1.65 * scale / density;
  ctx.lineCap = 'butt';
  ctx.strokeStyle = dark ? '#92c7ff' : '#064cb9';
  ctx.fillStyle = dark ? '#fafafa' : '#1e1e1e';
  // Batch the gradient into opacity steps instead of allocating a conic
  // gradient and rasterizing a bounding square for every single curve.
  const steps = 4;
  for (let k = 0; k < steps; k++) {
    ctx.globalAlpha = ((k + 0.5) * 0.68) / (steps * Math.sqrt(density));
    ctx.beginPath();
    for (let i = 0; i < paths.length; i += 4) {
      const r = R * paths[i];
      const length = tau * paths[i + 3] / steps;
      const a = paths[i + 1] - tau / 4 + mix * paths[i + 2] - length * (steps - k);
      ctx.moveTo(r * Math.cos(a), r * Math.sin(a));
      ctx.arc(0, 0, r, a, a + length);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.beginPath();
  for (let i = 0; i < paths.length; i += 4) {
    const r = R * paths[i];
    const a = paths[i + 1] - tau / 4 + mix * paths[i + 2];
    const x = r * Math.cos(a), y = r * Math.sin(a);
    const size = scale * (1.05 + paths[i + 3]) / Math.sqrt(density);
    ctx.moveTo(x + size, y);
    ctx.arc(x, y, size, 0, tau);
  }
  ctx.fill();
}
