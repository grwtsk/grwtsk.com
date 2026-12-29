import {
  DataTexture, Group, LinearFilter, Mesh, PlaneGeometry, PointLight, ShaderMaterial, Vector3,
} from 'three';
import { receivers } from './light-field.js';
import { lightVolume, volumePitch } from './light-volume.js';
import { squareSide, touches } from './square.js';

// Keep phase separate from intensity. A bud has a single signed phase.
// An interior peak can have three different phases after the two fronts
// interfere. A neutral peak uses its luminance-weighted circular mean.
function setWave(lamp, power, colored, phase, offset = 0) {
  const { color, userData } = lamp, { wave, slot } = userData;
  let x = phase?.[offset] ?? 1, y = phase?.[offset + 1] ?? 0;
  if (!colored) {
    const r = 0.2126 * color.r, g = 0.7152 * color.g, b = 0.0722 * color.b;
    color.setScalar(r + g + b);
    if (slot < 0 && phase) {
      x = r * x + g * phase[offset + 2] + b * phase[offset + 4];
      y = r * y + g * phase[offset + 3] + b * phase[offset + 5];
      const norm = Math.hypot(x, y);
      if (norm) {
        x /= norm;
        y /= norm;
      } else {
        const k = offset + (g > r && g >= b ? 2 : b > r ? 4 : 0);
        x = phase[k];
        y = phase[k + 1];
      }
    }
  }
  for (let c = 0; c < 6; c += 2) {
    const energy = c === 0 ? color.r : c === 2 ? color.g : color.b;
    const magnitude = Math.sqrt(power * energy);
    if (colored && slot < 0 && phase) {
      x = phase[offset + c];
      y = phase[offset + c + 1];
    }
    wave[c] = magnitude * x;
    wave[c + 1] = magnitude * y;
  }
}

// Use the same already tone-mapped sRGB field on both renderers. The
// texture has its first row at the top, as in Canvas ImageData.
function glowMaterial() {
  return new ShaderMaterial({
    transparent: true, depthWrite: false, depthTest: false, toneMapped: false,
    uniforms: { volume: { value: null } },
    vertexShader: `varying vec2 sampleUV;
      void main() {
        sampleUV = vec2(uv.x, 1.0 - uv.y);
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }`,
    fragmentShader: `uniform sampler2D volume;
      varying vec2 sampleUV;
      void main() { gl_FragColor = texture2D(volume, sampleUV); }`,
  });
}

export function pointLights() {
  const group = new Group(), lamps = [], illuminate = receivers();
  const integrate = lightVolume(), projected = new Vector3();
  const glow = new Mesh(new PlaneGeometry(2, 2), glowMaterial());
  const volume = glow.material.uniforms.volume;
  glow.frustumCulled = false;
  glow.renderOrder = 1;
  glow.visible = false;
  group.add(glow);
  let field, scratch, surface, image, count = 0;
  // Wire positions have a separate index space and can receive light
  // even where they coincide with a bud.
  const receive = points => illuminate(points, lamps, count, false);

  function source(power, radius, slot) {
    if (count === lamps.length) {
      const lamp = new PointLight();
      lamp.userData.wave = new Float64Array(6);
      lamps.push(lamp);
      group.add(lamp);
    }
    const lamp = lamps[count++];
    lamp.visible = true;
    lamp.userData.slot = slot;
    lamp.distance = 2 * radius;
    lamp.intensity = power * radius * radius;
    return lamp;
  }

  function update(drawing, dark, width, height, camera) {
    const { light, points, links, contacts } = drawing;
    const previous = count;
    count = 0;
    const { start, count: visible } = points.drawRange;
    for (let slot = start; slot < start + visible; slot++) {
      const emitter = light.emitters[slot];
      if (!emitter || !(emitter.power > 0 && emitter.radius > 0)) continue;
      const lamp = source(emitter.power, emitter.radius, slot);
      lamp.position.fromBufferAttribute(points.attributes.position, slot);
      lamp.color.copy(emitter.color);
      setWave(lamp, emitter.power, !contacts || contacts.has(slot), emitter.phase);
    }
    // Each bridge supplies its own peaks packed as [t, r, g, b, power, radius].
    // Re-evaluate the world-space cubic as its handles move.
    if (links?.emission) {
      const { positions, handles, emission, phases } = links;
      const half = squareSide({ width, height }) / 2;
      for (let i = 0; i < links.quads.instanceCount; i++) {
        const peaks = emission[i];
        if (!peaks) continue;
        for (let j = 0; j < peaks.length; j += 6) {
          const t = peaks[j], power = peaks[j + 4], radius = peaks[j + 5];
          if (!(power > 0 && radius > 0 && t > 0 && t < 1)) continue;
          const lamp = source(power, radius, -1);
          lamp.color.fromArray(peaks, j + 1);
          const u = 1 - t;
          for (let axis = 0; axis < 3; axis++) {
            const m = 6 * i + axis;
            lamp.position.setComponent(axis, u ** 3 * positions[m] + 3 * u * u * t * handles[m] +
              3 * u * t * t * handles[m + 3] + t ** 3 * positions[m + 3]);
          }
          // Bridge peaks have no playable disc. Test their projected
          // half-power radius without expanding the audio contact area.
          projected.copy(lamp.position).applyMatrix4(camera.matrixWorldInverse);
          const depth = camera.isPerspectiveCamera ? -projected.z : 1;
          projected.applyMatrix4(camera.projectionMatrix);
          const colored = !contacts || (depth > 0 && Math.abs(projected.z) <= 1 &&
            touches(projected.x * width / 2, projected.y * height / 2,
              radius * camera.projectionMatrix.elements[5] * height / (2 * depth), half));
          setWave(lamp, power, colored, phases?.[i], j);
        }
      }
    }
    for (let i = count; i < previous; i++) {
      lamps[i].visible = false;
      lamps[i].intensity = 0;
    }
    if (count || previous) {
      illuminate(points, lamps, count, true);
      drawing.illuminate?.(receive);
    }
    glow.visible = count > 0;
    if (!count) return;
    const pitch = volumePitch(light.emitters, height, camera);
    field = integrate(lamps, count, camera, Math.ceil(width / pitch), Math.ceil(height / pitch), dark);
    if (volume.value?.image.data.buffer !== field.data.buffer) {
      volume.value?.dispose();
      volume.value = new DataTexture(new Uint8Array(field.data.buffer), field.width, field.height);
      volume.value.minFilter = volume.value.magFilter = LinearFilter;
    }
    volume.value.needsUpdate = true;
  }

  function paint(ctx, _project, width, height) {
    if (!count || !ctx.drawImage) return;
    if (!scratch) {
      scratch = (ctx.canvas.ownerDocument ?? document).createElement('canvas');
      surface = scratch.getContext('2d');
    }
    if (image?.width !== field.width || image.height !== field.height) {
      scratch.width = field.width;
      scratch.height = field.height;
      image = surface.createImageData(field.width, field.height);
    }
    image.data.set(field.data);
    surface.putImageData(image, 0, 0);
    ctx.save();
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(scratch, 0, 0, width, height);
    ctx.restore();
  }

  function dispose() {
    for (const lamp of lamps) lamp.dispose();
    volume.value?.dispose();
    volume.value = null;
    glow.geometry.dispose();
    glow.material.dispose();
    group.clear();
    group.removeFromParent();
    lamps.length = count = 0;
    scratch = surface = image = undefined;
  }
  return { group, update, paint, dispose };
}
