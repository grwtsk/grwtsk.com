import { DataTexture, DynamicDrawUsage, FloatType, InstancedBufferAttribute, RGBAFormat } from 'three';

// Only bridges outside the dense lattice need lookup rows. Keep the
// original instance order for drawing, using a separate row per exterior
// curve. Every profile index fits exactly in a float vertex attribute.
export function installProfiles(mesh, columns, rows) {
  const index = new InstancedBufferAttribute(new Float32Array(columns * rows), 1);
  mesh.setAttribute('profileIndex', index.setUsage(DynamicDrawUsage));
  mesh.userData.atlas = { columns, rows, count: 0 };
  uploadProfiles(mesh, 0);
  function release() {
    mesh.userData.profile.dispose();
    mesh.userData.profile = null;
    mesh.removeEventListener('dispose', release);
  }
  mesh.addEventListener('dispose', release);
}

export function uploadProfiles(mesh, count) {
  const { atlas, profile } = mesh.userData;
  atlas.count = count;
  const rows = Math.max(1, Math.ceil(count / atlas.columns));
  if (!profile || rows > profile.image.height || (count && 4 * rows < profile.image.height)) {
    // Float texture dimensions are immutable. Grow in powers of two and
    // shrink only after a large contraction, e.g. a rewind or grid reset.
    profile?.dispose();
    const { array, stride } = mesh.attributes.ambientStart.data;
    const height = Math.min(atlas.rows, 2 ** Math.ceil(Math.log2(rows)));
    const width = atlas.columns * stride / 4;
    const data = array.subarray(0, 4 * width * height);
    mesh.userData.profile = new DataTexture(data, width, height, RGBAFormat, FloatType);
    mesh.userData.profile.needsUpdate = true;
  } else if (count) profile.needsUpdate = true;
}

export function profileInputs(mesh, interior, skipHidden = false) {
  const { branchStart, control1, profileIndex, color } = mesh.attributes;
  const xyz = branchStart.data.array, handles = control1.data.array;
  const rgba = color.data.array;
  const { atlas } = mesh.userData;
  const indices = profileIndex.array;
  profileIndex.needsUpdate = true;
  if (!interior) {
    // Canvas and WebGL without linear float textures use full profiles.
    for (let i = 0; i < mesh.instanceCount; i++) indices[i] = i;
    return { xyz, handles, count: mesh.instanceCount };
  }
  atlas.xyz ??= new Float32Array(xyz.length);
  atlas.handles ??= new Float32Array(handles.length);
  let count = 0;
  for (let i = 0; i < mesh.instanceCount; i++) {
    // A lit bridge is replaced by its spans. Its transparent parent
    // exits the shader before any texture lookup.
    if (skipHidden && rgba[8 * i + 3] === 0 && rgba[8 * i + 7] === 0) {
      indices[i] = 0;
      continue;
    }
    // The cubic lies in its control hull. Match the vertex shader's
    // strict float32 comparison, including equality at the boundary.
    const j = 6 * i;
    let k = j;
    while (k < j + 6 && Math.abs(xyz[k]) < interior && Math.abs(handles[k]) < interior) k++;
    if (k === j + 6) {
      indices[i] = 0;
      continue;
    }
    indices[i] = count;
    for (let c = 0; c < 6; c++) {
      atlas.xyz[6 * count + c] = xyz[j + c];
      atlas.handles[6 * count + c] = handles[j + c];
    }
    count++;
  }
  return { xyz: atlas.xyz, handles: atlas.handles, count };
}
