import { AmbientLight, Color, Group, PointLight, Vector3 } from 'three';
import { diffuseField } from './diffuse-field.js';
import { receivers } from './light-field.js';
import { channelPower, lightVolume, unitEnergy } from './light-volume.js';
import { circleRadius, touches } from './circular-contact.js';

// Keep phase separate from intensity. A bud has a single signed phase.
// An interior peak can have three different phases after the two fronts
// interfere. A neutral peak uses its luminance-weighted circular mean.
function setWave(lamp, metric, power, colored, phase, offset = 0) {
  const { color, userData } = lamp, { wave, slot } = userData;
  // Stationary emitter to a unit-lapse observer. Invariance of Iν/ν³
  // gives g⁴ after frequency integration, hence g² for each signed wave.
  // Sample at the physical source once, before interference and diffusion.
  const p = lamp.position, radius = lamp.distance / 2;
  const g = metric?.lapse?.(p.x, p.y, p.z) ?? 1;
  power *= g ** 4;
  lamp.intensity = power * radius * radius;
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

export function pointLights({ worker = false } = {}) {
  const group = new Group(), lamps = [], illuminate = receivers();
  const integrate = lightVolume(), projected = new Vector3(), shift = [0, 0, 0];
  const ambient = new AmbientLight(0xffffff, 0);
  group.add(ambient);
  let count = 0, field, model, slots;
  // Wire positions have a separate index space and can receive light
  // even where they coincide with a bud.
  const receive = points => illuminate(points, lamps, count, false);

  function source(radius, slot) {
    if (count === lamps.length) {
      // A worker never traverses a scene graph. Avoid a transform,
      // shadow camera and event dispatcher for every bridge peak.
      const lamp = worker ? { position: new Vector3(), color: new Color(), userData: {} } : new PointLight();
      lamp.userData.wave = new Float64Array(6);
      lamps.push(lamp);
      if (!worker) group.add(lamp);
    }
    const lamp = lamps[count++];
    lamp.visible = true;
    lamp.userData.slot = slot;
    lamp.distance = 2 * radius;
    return lamp;
  }

  // Keep the lens and contact tests in the same coordinates and
  // precision on both paths. The compute pass constructs the complex waves.
  function opticalSource(lamp, _metric, power, colored, phase, offset = 0) {
    const data = lamp.userData;
    data.power = power;
    data.colored = colored;
    data.phase = phase;
    data.offset = offset;
  }

  function update(drawing, _dark, width, height, camera, metric, compute = false) {
    const waveAt = compute ? opticalSource : setWave;
    const { light, points, links, contacts } = drawing;
    const previous = count;
    count = 0;
    const { start, count: visible } = points.drawRange;
    // Render each bud with its own emitted power |E_c|². The direct
    // receiver pass excludes self-illumination to avoid counting it twice.
    const { emission } = points.attributes;
    if (emission) {
      emission.array.fill(0);
      emission.needsUpdate = true;
    }
    for (let slot = start; slot < start + visible; slot++) {
      const emitter = light.emitters[slot];
      if (!emitter || !(emitter.power > 0 && emitter.radius > 0)) continue;
      const lamp = source(emitter.radius, slot);
      lamp.position.fromBufferAttribute(points.attributes.position, slot);
      lamp.color.copy(emitter.color);
      waveAt(lamp, metric, emitter.power, !contacts || contacts.has(slot), emitter.phase);
      if (emission && !compute) {
        const { wave } = lamp.userData;
        for (let c = 0; c < 3; c++) emission.array[3 * slot + c] = channelPower(wave, c);
      }
    }
    // Each bridge supplies its own peaks packed as [t, r, g, b, power, radius].
    // Re-evaluate the world-space cubic as its handles move.
    if (links?.emission) {
      const { positions, handles, emission, phases } = links;
      const triggerRadius = drawing.projection?.triggerRadius ?? circleRadius({ width, height });
      for (let i = 0; i < links.quads.instanceCount; i++) {
        const peaks = emission[i];
        if (!peaks) continue;
        for (let j = 0; j < peaks.length; j += 6) {
          const t = peaks[j], power = peaks[j + 4], radius = peaks[j + 5];
          if (!(power > 0 && radius > 0 && t > 0 && t < 1)) continue;
          const lamp = source(radius, -1);
          lamp.color.fromArray(peaks, j + 1);
          const u = 1 - t;
          for (let axis = 0; axis < 3; axis++) {
            const m = 6 * i + axis;
            lamp.position.setComponent(axis, u ** 3 * positions[m] + 3 * u * u * t * handles[m] +
              3 * u * t * t * handles[m + 3] + t ** 3 * positions[m + 3]);
          }
          // Bridge peaks have no playable disc. Test their projected
          // half-power radius without expanding the audio contact area.
          const lens = drawing.projection?.lens;
          projected.copy(lamp.position);
          if (lens) {
            lens.offset(projected.x, projected.y, projected.z, shift);
            projected.x += shift[0];
            projected.y += shift[1];
            projected.z += shift[2];
          }
          projected.applyMatrix4(camera.matrixWorldInverse);
          const depth = camera.isPerspectiveCamera ? -projected.z : 1;
          projected.applyMatrix4(camera.projectionMatrix);
          const colored = !contacts || (depth > 0 && Math.abs(projected.z) <= 1 &&
            touches(projected.x * width / 2, projected.y * height / 2,
              radius * camera.projectionMatrix.elements[5] * height / (2 * depth), triggerRadius));
          waveAt(lamp, metric, power, colored, phases?.[i], j);
        }
      }
    }
    for (let i = count; i < previous; i++) {
      lamps[i].visible = false;
      lamps[i].intensity = 0;
    }
    // Retain the total flux for the Three.js light. The geometry samples
    // its spatial distribution in world coordinates before projection.
    if (light !== model || light.emitters.length !== slots) {
      model = light;
      slots = light.emitters.length;
      field = diffuseField(light.emitters, points.attributes.position.array);
      ambient.userData.sample = field?.sample;
      ambient.userData.sampleRGB = field?.sampleRGB;
    }
    if (compute) {
      field?.begin(lamps, count);
      return { lamps, count, field };
    }
    const energy = integrate(lamps, count, field);
    const white = light.restingVolume ? unitEnergy * light.restingVolume : 1;
    ambient.intensity = (0.2126 * energy[0] + 0.7152 * energy[1] + 0.0722 * energy[2]) / white;
    ambient.visible = ambient.intensity > 0;
    if (count || previous || field) {
      illuminate(points, lamps, count, true);
      drawing.illuminate?.(receive, ambient, field);
    }
  }

  function dispose() {
    if (!worker) for (const lamp of lamps) lamp.dispose();
    ambient.dispose();
    group.clear();
    group.removeFromParent();
    lamps.length = count = 0;
  }
  return { group, ambient, update, dispose };
}
