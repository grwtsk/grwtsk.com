import { focusAmount, focusBounds } from './focus.js';

const hex = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
const gray = hex.map(channel => '#' + channel.repeat(3));

// The matte follows the same paths, opacity and depth order as the drawing.
// Its unpremultiplied gray channel is the visible fraction sent to the blur.
export function canvasFocus(ctx) {
  let mask, layer, small, bounds, first, last;
  const shades = [];
  function begin(frame, camera, scale) {
    if (!ctx.drawImage) return;
    const { width, height, ownerDocument } = ctx.canvas;
    const create = options => ownerDocument.createElement('canvas').getContext('2d', options);
    mask ??= create({ willReadFrequently: true });
    layer ??= create();
    small ??= create();
    if (mask.canvas.width !== width || mask.canvas.height !== height) {
      layer.canvas.width = mask.canvas.width = width;
      layer.canvas.height = mask.canvas.height = height;
    }
    const w = Math.max(1, Math.round(frame.width / 4)), h = Math.max(1, Math.round(frame.height / 4));
    if (small.canvas.width !== w || small.canvas.height !== h) {
      small.canvas.width = w;
      small.canvas.height = h;
    }
    mask.resetTransform();
    mask.clearRect(0, 0, width, height);
    mask.scale(frame.ratio, frame.ratio);
    bounds = focusBounds(frame, camera, scale);
    return matte;
  }

  function shade(xyz, j, memory) {
    const distance = Math.hypot(xyz[j], xyz[j + 1], xyz[j + 2]);
    return gray[Math.round(255 * focusAmount(distance, bounds, memory))];
  }

  function start(a, xyz, offset, memory) {
    first = a;
    mask.beginPath();
    mask.moveTo(a.x, a.y);
    shades.length = 1;
    shades[0] = shade(xyz, offset, memory);
  }

  function line(d, vertex, memory) {
    last = d;
    mask.lineTo(d.x, d.y);
    shades.push(shade(vertex, 0, memory));
  }

  function cubic(bx, by, cx, cy, d, xyz, offset, memory) {
    last = d;
    mask.bezierCurveTo(bx, by, cx, cy, d.x, d.y);
    shades.push(shade(xyz, offset + 3, memory));
  }

  // Short branches interpolate their endpoints. Long bridges carry a
  // sample at each of the same moving cubic vertices used for projection.
  function stroke(lo, hi = lo, light, at, steps) {
    const n = shades.length - 1;
    if ((first.x === last.x && first.y === last.y) ||
        (!light && n === 1 && shades[0] === shades[1])) {
      mask.strokeStyle = shades[0];
      mask.globalAlpha = light ? lo * light[at] : lo;
    } else {
      const ramp = mask.createLinearGradient(first.x, first.y, last.x, last.y);
      for (let k = 0; k <= n; k++) {
        const t = k / n;
        const alpha = light ? ((1 - t) * lo + t * hi) * light[at + 4 * Math.round(t * steps)] : lo;
        ramp.addColorStop(t, shades[k] + hex[Math.round(255 * alpha)]);
      }
      mask.strokeStyle = ramp;
      mask.globalAlpha = 1;
    }
    mask.stroke();
  }

  function bud(x, y, radius, xyz, offset, memory) {
    mask.globalAlpha = 1;
    mask.fillStyle = shade(xyz, offset, memory);
    mask.beginPath();
    mask.arc(x, y, radius, 0, 2 * Math.PI);
    mask.fill();
  }
  const matte = { start, line, cubic, stroke, bud };

  function apply(frame) {
    if (!mask) return;
    const { canvas } = ctx, { width, height } = canvas;
    // Read only the software matte. Using its existing coverage as
    // another opacity factor would double-count antialiasing on wires.
    const pixels = mask.getImageData(0, 0, width, height), values = pixels.data;
    // At very low coverage, unpremultiplication can round gray above
    // the outer limit. Keep the same saturation as the WebGL pass.
    const limit = Math.round(255 * focusAmount(bounds.outer, bounds));
    for (let i = 0; i < values.length; i += 4) values[i + 3] = Math.min(limit, values[i]);
    mask.putImageData(pixels, 0, 0);

    // Split the visible image before filtering. A distant bud at the
    // projected center still contributes its own blurred light.
    layer.globalCompositeOperation = 'copy';
    layer.drawImage(canvas, 0, 0);
    layer.globalCompositeOperation = 'destination-in';
    layer.drawImage(mask.canvas, 0, 0);
    small.globalCompositeOperation = 'copy';
    small.imageSmoothingQuality = 'medium';
    small.drawImage(layer.canvas, 0, 0, small.canvas.width, small.canvas.height);
    layer.globalCompositeOperation = 'copy';
    layer.filter = 'blur(' + 4 * frame.ratio + 'px)';
    layer.drawImage(small.canvas, 0, 0, width, height);
    layer.filter = 'none';
    ctx.save();
    ctx.resetTransform();
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = ctx.createPattern(mask.canvas, 'no-repeat');
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = 'lighter';
    ctx.drawImage(layer.canvas, 0, 0);
    ctx.restore();
  }
  function dispose() {
    for (const context of [mask, small, layer]) if (context) context.canvas.width = context.canvas.height = 0;
  }
  return { begin, apply, dispose };
}
