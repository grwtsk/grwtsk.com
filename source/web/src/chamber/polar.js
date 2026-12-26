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

// Violet is weak, blue is the mean, turquoise is strong. A bounded ratio
// preserves contrast even when the aperture changes by orders of magnitude.
function tone(sum, coverage, mean) {
  return sum > 0 && coverage > 0 ? Math.round(255 * sum / (sum + coverage * mean)) : 0;
}

function palette(weak, middle, strong, ink) {
  return Array.from({ length: 256 }, (_, i) => {
    const t = i / 255;
    const a = t < 0.5 ? weak : middle, b = t < 0.5 ? middle : strong;
    const f = t < 0.5 ? 2 * t : 2 * t - 1;
    const arc = a.map((v, j) => Math.round(v + f * (b[j] - v)));
    const tip = arc.map(v => Math.round(v * 0.7 + ink * 0.3));
    return { arc, tip, stroke: 'rgb(' + arc.join(',') + ')', fill: 'rgb(' + tip.join(',') + ')' };
  });
}
const lightPalette = palette([103, 68, 179], [9, 84, 210], [0, 135, 114], 0);
const darkPalette = palette([167, 130, 245], [77, 169, 255], [67, 244, 199], 255);

// Both paths take every rank. Small apertures animate individual curves.
// Denser apertures accumulate their coverage at raster resolution.
export function createField(count) {
  const paths = count <= 2048 ? new Float64Array(count * 4) : null;
  const amplitudes = paths ? new Float64Array(count) : null;
  const raster = paths ? null : density();
  let n = 0, total = 0;
  return {
    add(radius, phase, delta, w, amplitude = w) {
      total += amplitude;
      if (paths) {
        const i = n * 4;
        paths[i] = radius;
        paths[i + 1] = phase;
        paths[i + 2] = delta;
        paths[i + 3] = w;
        amplitudes[n] = amplitude;
      } else {
        raster.add(radius, phase, delta, w, amplitude);
      }
      n++;
    },
    finish() {
      if (n !== count) throw new RangeError('Incomplete spectral field');
      const mean = total / (count || 1);
      if (!paths) return { count, ...raster.finish(mean) };
      const tones = Uint8Array.from(amplitudes, value => tone(value, 1, mean));
      return { count, paths, tones };
    },
  };
}

// A ramp 1/L, 2/L, …, 1 has just three nonzero second differences.
// Paint it on a doubled circle, then integrate twice and fold. Work is
// linear in the number of ranks plus the raster size, even for long arcs.
const stride = 2 * cols + 2;
function integrate(arcs, start, n) {
  let slope = 0, value = 0;
  for (let x = start; x < start + 2 * n; x++) {
    slope += arcs[x];
    value += slope;
    arcs[x] = value;
  }
}

function density() {
  const arcs = new Float64Array(2 * rows * stride);
  const tips = new Uint32Array(2 * rows * cols);
  const arcSum = new Float64Array(arcs.length);
  const tipSum = new Float64Array(tips.length);
  const motion = new Float64Array(rows);
  const size = new Uint32Array(rows);

  function paint(row, n, end, length, slope, amplitude) {
    const i = row * stride + n + end + 1;
    arcs[i - length] += slope;
    arcs[i] -= 1 + slope;
    arcs[i + 1]++;
    const weighted = slope * amplitude;
    arcSum[i - length] += weighted;
    arcSum[i] -= amplitude + weighted;
    arcSum[i + 1] += amplitude;
    const tip = row * cols + end;
    tips[tip]++;
    tipSum[tip] += amplitude;
  }

  function add(radius, phase, delta, w, amplitude) {
    const row = (radius * (rows - 1) + 0.5) | 0;
    const n = width(row);
    const length = Math.max(1, (n * w + 0.5) | 0);
    const slope = 1 / length;
    const step = n / tau;
    const a = phase * step + 0.5;
    const first = wrap(a | 0, n);
    const last = wrap(Math.floor(a + delta * step), n);
    paint(row, n, first, length, slope, amplitude);
    paint(row + rows, n, last, length, slope, amplitude);
    size[row]++;
    motion[row] += delta;
  }

  function finish(mean) {
    // Two channels per crossing, with a row count and angular motion.
    const pixels = new Uint8ClampedArray(4 * rows * cols);
    const tones = new Uint8Array(pixels.length);
    for (let y = 0; y < rows; y++) {
      if (!size[y]) continue;
      const n = width(y);
      motion[y] *= n / (tau * size[y]);
      for (const row of [y, y + rows]) {
        const start = row * stride;
        integrate(arcs, start, n);
        integrate(arcSum, start, n);
        // Compress coverage for opacity. For hue use the mean contribution
        // of the overlapping ranks, weighted by their local ramp coverage.
        const base = size[y] / n;
        const norm = 1.5 + 0.45 * size[y];
        for (let x = 0; x < n; x++) {
          const i = start + x;
          const coverage = arcs[i] + arcs[i + n];
          const ink = tips[row * cols + x];
          const j = 2 * (row * cols + x);
          pixels[j] = 255 * (1 - Math.exp(-coverage / norm));
          pixels[j + 1] = 255 * ink / (ink + 0.5 + 3 * base);
          tones[j] = tone(arcSum[i] + arcSum[i + n], coverage, mean);
          tones[j + 1] = tone(tipSum[row * cols + x], ink, mean);
        }
      }
    }
    return { pixels, tones, motion, size };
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

function drawDensity(ctx, field, R, mix, palette) {
  const { pixels, tones, motion } = field;
  const { layer, buffer, image, polar, shift } = surface(ctx);
  // Move each row at its mean angular velocity and blend the forward
  // and backward projections. Both endpoint images use the original
  // individual phases, even when several different speeds share a row.
  for (let y = 0; y < rows; y++) {
    shift[y] = Math.round(mix * motion[y]);
    shift[y + rows] = Math.round((mix - 1) * motion[y]);
  }
  const out = image.data;
  for (let i = 0; i < polar.length; i++) {
    const bin = polar[i];
    const row = Math.floor(bin / cols);
    const col = bin % cols;
    const n = width(row);
    const j = 2 * (row * cols + wrap(col - shift[row], n));
    const k = 2 * ((row + rows) * cols + wrap(col - shift[row + rows], n));
    const dotA = pixels[j + 1] * (1 - mix), dotB = pixels[k + 1] * mix;
    const arcA = pixels[j] * (1 - mix), arcB = pixels[k] * mix;
    const dot = dotA + dotB;
    const arc = (arcA + arcB) * (1 - dot / 255);
    const alpha = dot + arc;
    out[4 * i + 3] = alpha;
    if (!alpha) continue;
    // An empty endpoint contributes neither hue nor opacity.
    const stroke = palette[arc ? Math.round((tones[j] * arcA + tones[k] * arcB) / (arcA + arcB)) : 0].arc;
    const tip = palette[dot ? Math.round((tones[j + 1] * dotA + tones[k + 1] * dotB) / dot) : 0].tip;
    const f = dot / alpha;
    out[4 * i] = stroke[0] + f * (tip[0] - stroke[0]);
    out[4 * i + 1] = stroke[1] + f * (tip[1] - stroke[1]);
    out[4 * i + 2] = stroke[2] + f * (tip[2] - stroke[2]);
  }
  buffer.putImageData(image, 0, 0);
  const r = R * rows / (rows - 1);
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(layer, -r, -r, 2 * r, 2 * r);
}

const groups = new WeakMap();
function byTone(field) {
  if (!groups.has(field)) {
    // Batch similar hues for canvas strokes. Keep each occurrence, including
    // coincident ones, and draw the strongest contributions last.
    const batches = Array.from({ length: 16 }, () => []);
    for (let i = 0; i < field.count; i++) batches[field.tones[i] >> 4].push(i * 4);
    groups.set(field, batches);
  }
  return groups.get(field);
}

export function drawField(ctx, field, R, scale, mix, dark) {
  const palette = dark ? darkPalette : lightPalette;
  if (field.pixels) return drawDensity(ctx, field, R, mix, palette);
  const { paths, count } = field;
  const density = Math.max(1, Math.sqrt(count / 150));
  ctx.lineWidth = 1.65 * scale / density;
  ctx.lineCap = 'butt';
  const batches = byTone(field);
  const steps = 4;
  for (let k = 0; k < steps; k++) {
    ctx.globalAlpha = ((k + 0.5) * 0.68) / (steps * Math.sqrt(density));
    for (let b = 0; b < batches.length; b++) {
      if (!batches[b].length) continue;
      ctx.strokeStyle = palette[b * 17].stroke;
      ctx.beginPath();
      for (const i of batches[b]) {
        const r = R * paths[i];
        const length = tau * paths[i + 3] / steps;
        const a = paths[i + 1] - tau / 4 + mix * paths[i + 2] - length * (steps - k);
        ctx.moveTo(r * Math.cos(a), r * Math.sin(a));
        ctx.arc(0, 0, r, a, a + length);
      }
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  for (let b = 0; b < batches.length; b++) {
    if (!batches[b].length) continue;
    ctx.fillStyle = palette[b * 17].fill;
    ctx.beginPath();
    for (const i of batches[b]) {
      const r = R * paths[i];
      const a = paths[i + 1] - tau / 4 + mix * paths[i + 2];
      const x = r * Math.cos(a), y = r * Math.sin(a);
      const size = scale * (1.05 + paths[i + 3]) / Math.sqrt(density);
      ctx.moveTo(x + size, y);
      ctx.arc(x, y, size, 0, tau);
    }
    ctx.fill();
  }
}
