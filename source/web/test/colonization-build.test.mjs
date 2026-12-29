import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';
import packed, { light } from '../.generated/zero-piano.js';
import { budVoices } from '../src/colonization/piano.js';
import { lightRows, projectLight } from '../src/colonization/zero-light.js';
import { pianoRows } from '../src/colonization/zero-piano.js';
import { treeField } from '../src/colonization/field.js';
import { collisionBridges } from '../src/colonization/spatial.js';
import { growthTrace } from '../src/colonization/trace.js';
import { branchSignals, displayColor } from '../src/colonization/signals.js';
import { primesThrough } from '../src/k-theory/k0.js';

const configFile = fileURLToPath(new URL('../vite.config.mjs', import.meta.url));

const projection = new URL('../.generated/colony.json', import.meta.url);

function checkProjection(config) {
  assert.equal(config.define.__COLONY__, readFileSync(projection, 'utf8'));
}

test('shared zeros can cancel or reinforce along the link without borrowing unshared phases', () => {
  // The columns are out of order, 5 is empty and the last zero selects only 11.
  const bytes = projectLight({
    primes: [11, 5, 2, 7], counts: [3, 0, 4, 2],
    heights: [0, Math.PI, 2 * Math.PI, 4 * Math.PI, 1.5 * Math.PI],
    picks: [2, 0, 0, 2, 3, 2, 2, 3, 0], offsets: [0, 2, 4, 6, 8, 9],
  });
  const decode = data => lightRows([[2], [7], [11]], Buffer.from(data).toString('base64'));
  const [bright, dark, empty] = decode(bytes);
  const power = (field, k) => field[2 * k] ** 2 + field[2 * k + 1] ** 2;
  assert.ok(Math.abs(power(bright, 0) - 2) < 1e-6);
  assert.ok(power(dark, 0) < 1e-28);
  assert.ok(power(bright, 2) < 1e-28);
  assert.ok(Math.abs(power(dark, 4) - 2) < 1e-6);
  assert.deepEqual(empty, new Float32Array(10));
  assert.throws(() => decode(bytes.slice(4)), RangeError);
  new DataView(bytes.buffer).setFloat32(4, NaN, true);
  assert.throws(() => decode(bytes), RangeError);
});

test('tied captures divide the collision weight and preserve the pair field in either direction', () => {
  const field = Float32Array.of(1, 0, 0, 1, -1, 0, 0, -1, 1, 0);
  const nodes = [
    { parent: -1, birth: 0, position: [-1, 0, 0] },
    { parent: -1, birth: 0, position: [1, 0, 0] },
    { parent: 0, birth: 1, position: [0, 1, 0] },
    { parent: 0, birth: 1, position: [0, -1, 0] },
  ];
  const targets = [
    { label: 2, partner: 7, weight: 6, eligible: [0], death: 1, position: [0, 0, 0], field },
    { label: 7, partner: 2, weight: 6, eligible: [1], death: 0, position: [1, 0, 0], field },
  ];
  for (const order of [targets, targets.toReversed()]) {
    const bridges = collisionBridges({ nodes, roots: 2, targets: order });
    assert.equal(bridges.length, 2);
    assert.ok(bridges.every(b => b.field === field && b.weight === 3));
  }
});

test('the compact projection covers every ordinate and every selected prime reaches a bud', () => {
  const text = readFileSync(projection, 'utf8');
  const state = JSON.parse(text);
  assert.ok(Buffer.byteLength(text) < 64 * 1024, 'the zero ring needs no per-ordinate position table');
  assert.equal(state.ordinates, 6_000_000);
  assert.ok(!('count' in state));
  const catalog = JSON.parse(readFileSync(new URL('../.generated/bud-primes.json', import.meta.url)));
  assert.equal(state.incidences, 17_999_488);
  assert.equal(catalog.selection.incidences, state.incidences);
  assert.equal(catalog.selection.oneSided, 0);
  assert.equal(catalog.selection.refined, 25);
  assert.equal(state.first, 14.134725570678711);
  assert.equal(state.last, 3112287.1270923615);
  assert.equal(state.range.rule, 'first-shared-phase-crossing');
  assert.equal(state.range.lastPrime, 271);
  assert.equal(state.range.previousPrime, 269);
  assert.deepEqual(state.range.critical, { rank: 865694, height: 526265.1056842804 });
  assert.deepEqual(catalog.range, state.range);
  assert.deepEqual(catalog.crossings, { pairs: 1653, minSupport: 6870 });
  const primes = [...primesThrough(state.range.lastPrime)];
  const completed = primes.map(() => 0);
  const crossings = new Uint32Array(primes.length ** 2);
  const sharedCount = new Uint32Array(primes.length ** 2);
  const optical = new Float64Array(10 * sharedCount.length);
  const wave = new Float64Array(10);
  const membersAt = new Uint32Array(primes.length);
  assert.deepEqual(state.primes.map(([p]) => p), primes);
  let total = 0, pairs = 0;
  for (const [, count, color] of state.primes) {
    assert.ok(Number.isSafeInteger(count) && count > 0 && count <= state.ordinates);
    assert.equal(color.length, 3);
    assert.ok(color.every(n => Number.isSafeInteger(n) && n > 0));
    assert.equal(color[0] + color[1] + color[2], count * (count - 1) / 2);
    total += count;
    pairs += count * (count - 1) / 2;
  }
  assert.equal(total, state.incidences);
  assert.equal(pairs, 2_793_352_052_218);
  assert.equal(catalog.collisions, pairs);
  assert.equal(new Set(state.primes.map(row => row[2].join(','))).size, primes.length);

  // Independently tally all six million heights, without reusing the
  // selector. Compute both neighboring phase distances in radians.
  const power = new Float64Array(88 * primes.length);
  const real = new Float64Array(power.length), imag = new Float64Array(power.length);
  const logs = Float64Array.from(primes, Math.log), phase = new Float64Array(primes.length);
  const histogram = Array(primes.length + 1).fill(0), sizes = new Uint32Array(primes.length);
  const density = new Array(Math.ceil(Math.sqrt(state.ordinates))).fill(0);
  const moments = primes.map(() => [0, 0]);
  let current = 0, prevX = 0, prevY = 0;
  let directed = 0;
  let ticks = 0, rank = 0;
  {
    const bytes = readFileSync(new URL('../.generated/prime-ordinates.bin', import.meta.url));
    for (let i = 0; i < bytes.length; i += 3, rank++) {
      ticks += bytes.readUIntLE(i, 3);
      const height = ticks / 524288;
      const u = Math.cos(height), v = Math.sin(height);
      for (let stop = 0; stop <= 4; stop++) {
        const angle = height + height * stop / 4;
        wave[2 * stop] = Math.cos(angle);
        wave[2 * stop + 1] = Math.sin(angle);
      }
      current += prevX * v - prevY * u;
      prevX = u;
      prevY = v;
      const turn = Math.atan2(v, u) / (2 * Math.PI);
      density[Math.floor((turn < 0 ? 1 + turn : turn) * density.length)]++;
      const key = Math.round(69 + 12 * Math.log2(17 * height / 440));
      let left = Infinity, right = Infinity, members = 0, sides = 0;
      for (let j = 0; j < logs.length; j++) {
        const angle = height * logs[j], turns = Math.floor(angle / (2 * Math.PI));
        const x = phase[j] = angle - (2 * turns + 1) * Math.PI;
        // The first possible pair on this row is a lower bound.
        // Compare the histogram with the actual shared-pair search.
        if (sides !== 3 && Math.abs(x) < Math.PI / 2) {
          sides |= x < 0 ? 1 : 2;
          if (sides === 3) {
            completed[j]++;
            if (j === primes.length - 1) assert.equal(rank + 1, state.range.critical.rank);
          }
        }
        if (x < 0) left = Math.min(left, -x);
        else right = Math.min(right, x);
      }
      const radius = Math.max(left, right);
      assert.ok(radius < Math.PI / 2);
      for (let j = 0; j < logs.length; j++) if (Math.abs(phase[j]) <= radius) {
        const index = 88 * j + (key - 21) % 88, weight = 1 / (0.25 + height ** 2);
        power[index] += weight;
        real[index] += u * weight;
        imag[index] += v * weight;
        sizes[j]++;
        moments[j][0] += u;
        moments[j][1] += v;
        for (let k = 0; k < members; k++) {
          const i = membersAt[k];
          const pair = j * primes.length + i;
          if (phase[i] * phase[j] < 0) crossings[pair]++;
          sharedCount[pair]++;
          for (let q = 0; q < 10; q++) optical[10 * pair + q] += wave[q];
        }
        membersAt[members++] = j;
      }
      histogram[members]++;
      directed += members * (members - 1);
    }
  }
  assert.equal(rank, state.ordinates);
  assert.equal(ticks / 524288, state.last);
  const bytes = Buffer.from(packed, 'base64');
  assert.deepEqual(histogram.slice(0, histogram.findLastIndex(Boolean) + 1), catalog.selection.histogram);
  assert.equal(histogram[23], 2);
  assert.deepEqual(completed, catalog.range.completed);
  const positivePairs = crossings.filter(n => n > 0);
  assert.equal(positivePairs.length, catalog.crossings.pairs);
  assert.equal(Math.min(...positivePairs), catalog.crossings.minSupport);
  assert.deepEqual([...sizes], state.primes.map(row => row[1]));
  assert.equal(bytes.length, 12 * power.length);
  for (const [i, total] of power.entries()) {
    assert.equal(bytes.readFloatLE(i * 12), Math.fround(total));
    assert.equal(bytes.readFloatLE(i * 12 + 4), Math.fround(real[i]));
    assert.equal(bytes.readFloatLE(i * 12 + 8), Math.fround(imag[i]));
  }
  const keyboard = pianoRows(state.primes, packed);
  assert.equal(keyboard.size, primes.length);
  assert.equal(new Set([...keyboard.values()].map(row => row.mass.join())).size, primes.length);
  for (const row of keyboard.values()) {
    assert.ok(row.mass.every(x => x > 0));
    assert.ok(Math.abs(row.mass.reduce((sum, x) => sum + x, 0) - 1) < 1e-12);
    assert.ok(row.mass.every((value, k) => Math.hypot(row.real[k], row.imag[k]) < value));
  }
  const mass = new Map(state.primes.map(([p, m]) => [p, m * (m - 1) / 2]));
  state.light = lightRows(state.primes, light);
  const field = treeField(state);
  assert.equal(field.circular, true);
  for (const key of ['groups', 'axes', 'incidence']) assert.ok(!(key in state));
  const { roots: marks, ...vortex } = state.vortex;
  assert.deepEqual(catalog.vortex, vortex);
  assert.deepEqual(catalog.roots, marks);
  assert.deepEqual(catalog.primes, primes);
  assert.deepEqual(marks.map(r => r.prime), primes);
  assert.ok(vortex.primeCount >= primes.length + 2, 'every displayed prime leads a triangle');
  assert.ok(vortex.lastPrime > primes.at(-1));
  assert.ok(vortex.real > 0 && vortex.imaginary > 0);
  assert.deepEqual(vortex.zeros.density, density);
  assert.equal(density.reduce((a, b) => a + b), state.ordinates);
  assert.ok(density.every(n => n > 0));
  assert.ok(Math.abs(vortex.zeros.current - current / (state.ordinates - 1)) < 1e-12);
  assert.equal(vortex.primeSpin, vortex.imaginary / vortex.real);
  assert.equal(field.axialSpeed, vortex.zeros.current);
  assert.equal(vortex.spin, vortex.zeros.current * vortex.primeSpin);
  const angles = marks.map(m => Math.atan2(m.y, m.x)).sort((a, b) => a - b);
  for (const [i, angle] of angles.entries())
    assert.ok(angle - (i ? angles[i - 1] : angles.at(-1) - 2 * Math.PI) < Math.PI / 4,
      'the active root directions cover the circle');
  assert.equal(field.spin, vortex.spin);
  assert.equal(field.roots.length, primes.length);
  assert.equal(new Set(field.roots.map(p => p.join())).size, primes.length);
  assert.deepEqual(field.rootLabels, primes.map(p => [p]));
  // Check the counterclockwise phase using the unspent arc. The marks
  // near the end of the display are too close to subtract from 2π reliably.
  const ray = Math.atan2(vortex.imaginary, vortex.real);
  const turn = 2 * Math.PI;
  assert.ok(Math.abs(marks[0].remaining - turn) < 1e-12);
  for (const [i, [x, y, z]] of field.roots.entries()) {
    const { x: u, y: v, mass, arc, remaining } = marks[i];
    assert.ok(mass > 0 && arc > 0 && remaining > arc);
    assert.ok(Math.abs(arc * vortex.imaginary / (turn * mass) - 1) < 1e-12);
    if (i + 1 < marks.length) {
      const next = marks[i + 1].remaining;
      assert.ok(next < remaining);
      assert.ok(Math.abs((arc + next) / remaining - 1) < 1e-12);
    }
    assert.deepEqual([marks[i].sumX, marks[i].sumY], moments[i]);
    const start = ray - remaining + Math.atan2(moments[i][1], moments[i][0]);
    assert.ok(Math.hypot(u - Math.cos(start), v - Math.sin(start)) < 1e-12);
    assert.equal(z, 0);
    assert.ok(Math.abs(Math.PI * (x * x + y * y) - 0.6118) < 1e-12);
    assert.ok(Math.abs(x * v - y * u) < 1e-12 && x * u + y * v > 0);
  }
  const permitted = new Map(primes.map((p, i) => [p, [i]]));
  assert.equal(field.ordinates, state.ordinates);
  assert.equal(field.collisions, pairs);
  const channels = [0, 1, 2].map(c => state.primes.reduce((sum, row) => sum + row[2][c], 0));
  assert.deepEqual(channels, [2470393051760, 299564799920, 23394200538]);
  for (const dark of [false, true]) {
    const display = state.primes.map(([, , rgb]) =>
      displayColor({ rgb }, dark, undefined, field.colorRange).getHex());
    for (const hex of display) assert.equal(hex, (hex & 255) * 0x010101);
    assert.ok(new Set(display).size >= 32, 'the collision shares must produce distinct grey levels');
  }
  assert.equal(field.attractors.length, primes.length * (primes.length - 1));
  const contacts = new Set();
  const octants = new Set();
  let shared = 0;
  const fields = new Map();
  for (const { label, partner, position, weight, eligible, field: samples } of field.attractors) {
    assert.ok(mass.has(label) && mass.has(partner) && label !== partner);
    contacts.add(label + '/' + partner);
    assert.deepEqual(eligible, permitted.get(label));
    assert.ok(Math.hypot(...position) < 1);
    octants.add(position.map(x => x > 0).join());
    const common = (1 + Math.sqrt(1 + 8 * weight)) / 2;
    assert.ok(Number.isSafeInteger(common) && common >= 2);
    const p = eligible[0], q = permitted.get(partner)[0];
    const pair = Math.max(p, q) * primes.length + Math.min(p, q);
    assert.equal(sharedCount[pair], common);
    assert.ok(samples instanceof Float32Array && samples.length === 10);
    for (let n = 0; n < 10; n++)
      assert.equal(samples[n], Math.fround(optical[10 * pair + n] / Math.sqrt(common)));
    fields.set(label + '/' + partner, samples);
    shared += common;
  }
  assert.equal(shared, directed);
  assert.equal(contacts.size, field.attractors.length);
  assert.equal(octants.size, 8);
  const trace = growthTrace(field);
  assert.equal(trace.reason, 'exhausted');
  assert.equal(trace.remaining, 0);
  assert.equal(trace.targets.length, contacts.size);
  assert.equal(trace.targets.length, 3306);
  assert.equal(trace.iteration, 45);
  const growingRoots = new Set(trace.nodes.map(n => n.parent).filter(i => i >= 0 && i < trace.roots));
  assert.equal(growingRoots.size, primes.length);
  assert.equal(trace.iteration, trace.duration);
  assert.equal(trace.limbs.length, trace.nodes.length - trace.roots);
  assert.ok(trace.iteration <= field.maxSteps && trace.nodes.length <= field.maxNodes);

  // The control hull proves the entire continuous curve stays in the ball.
  // The fixed solver steps supply chords. Ratios count actual joint depth.
  const depth = new Uint32Array(trace.nodes.length);
  const fib = [1, 1];
  for (let i = trace.roots; i < trace.nodes.length; i++) {
    const { parent, position } = trace.nodes[i];
    const d = depth[i] = depth[parent] + 1;
    if (fib.length <= d + 1) fib.push(fib[d] + fib[d - 1]);
    const { start, end, control1, control2 } = trace.limbs[i - trace.roots];
    assert.equal(start, trace.nodes[parent].position);
    assert.equal(end, position);
    assert.ok(Math.hypot(...control1) <= 1 && Math.hypot(...control2) <= 1);
    assert.ok(Math.abs(Math.hypot(...end.map((x, j) => x - start[j])) - field.step) < 1e-12);
    const before = trace.limbs[parent - trace.roots];
    for (let j = 0; j < 3; j++) {
      const tangent = before ? start[j] - before.control2[j] : (end[j] - start[j]) / 2;
      assert.ok(Math.abs(control1[j] - start[j] - tangent) < 1e-12);
    }
    const handle = Math.hypot(...end.map((x, j) => x - control2[j]));
    assert.ok(Math.abs(handle - field.step * fib[d] / (2 * fib[d + 1])) < 1e-12);
  }

  // Witness every reported capture independently of the solver's grid.
  // The capturing node must be born in the recorded generation and
  // descend from an eligible root, including direct captures at birth 0.
  const lineage = [];
  const byRoot = field.roots.map(() => []);
  for (const [i, { parent, birth, position }] of trace.nodes.entries()) {
    const root = parent < 0 ? i : lineage[parent];
    lineage.push(root);
    (byRoot[root][birth] ??= []).push(position);
    if (parent >= 0) {
      assert.ok(trace.votes[i].length > 0);
      for (const vote of trace.votes[i]) {
        assert.equal(vote.label, primes[root]);
        assert.equal(vote.field, fields.get(vote.label + '/' + vote.partner));
      }
    }
  }
  const bridges = collisionBridges(trace);
  assert.equal(bridges.length, catalog.crossings.pairs);
  for (const { a, b, field: samples } of bridges) {
    const p = primes[lineage[a]], q = primes[lineage[b]];
    assert.equal(samples, fields.get(p + '/' + q));
    assert.equal(samples, fields.get(q + '/' + p));
  }
  for (const { death, eligible, position: [x, y, z], label, partner } of trace.targets) {
    assert.ok(Number.isInteger(death) && death >= 0 && death <= trace.duration);
    assert.ok(eligible.some(root => byRoot[root][death]?.some(([a, b, c]) =>
      Math.hypot(a - x, b - y, c - z) <= field.kill)), `unwitnessed capture ${label} to ${partner}`);
  }
  const signals = branchSignals(trace);
  const buds = new Set();
  const terminal = [0, 0, 0];
  for (let i = trace.roots; i < signals.length; i++) {
    if (!signals[i].leaf) continue;
    assert.ok(signals[i].weight > 0);
    for (const vote of trace.votes[i]) {
      buds.add(vote.label);
      for (let c = 0; c < 3; c++) terminal[c] += vote.color[c];
    }
  }
  assert.deepEqual([...buds].sort((a, b) => a - b), primes);
  const rootLight = [0, 0, 0];
  for (const root of signals.slice(0, trace.roots))
    for (let c = 0; c < 3; c++) rootLight[c] += root.rgb[c];
  assert.ok(terminal.every(Number.isSafeInteger));
  assert.deepEqual(rootLight, terminal);
});

test('every playable bud uses the complex sum of the phases on each key', () => {
  const state = JSON.parse(readFileSync(projection, 'utf8'));
  const keyboard = pianoRows(state.primes, packed);
  const trace = growthTrace(treeField(state));
  const parents = new Set(trace.nodes.map(node => node.parent));
  let count = 0;
  for (let i = trace.roots; i < trace.nodes.length; i++) {
    if (parents.has(i)) continue;
    const votes = trace.votes[i];
    const weight = votes.reduce((sum, v) => sum + v.weight, 0);
    const notes = budVoices(votes, keyboard);
    assert.equal(notes.length, 88);
    for (const [rank, note] of notes.entries()) {
      const gain = part => 0.8 * votes.reduce((sum, v) =>
        sum + (v.weight / weight) * keyboard.get(v.label)[part][rank], 0);
      assert.equal(note.rank, rank);
      assert.ok(Math.abs(note.frequency / (27.5 * 2 ** (rank / 12)) - 1) < 1e-12);
      assert.ok(Math.abs(note.sine - gain('real')) < 1e-12);
      assert.ok(Math.abs(note.cosine - gain('imag')) < 1e-12);
      assert.ok(Math.abs(note.level - Math.hypot(gain('real'), gain('imag'))) < 1e-12);
    }
    count++;
  }
  const catalog = JSON.parse(readFileSync(new URL('../.generated/bud-primes.json', import.meta.url)));
  assert.equal(count, catalog.budCount);
});

async function bundle(mode) {
  let config;
  const { output } = await build({
    mode,
    configFile,
    build: { write: false },
    logLevel: 'silent',
    plugins: [{ name: 'inspect-build', configResolved(resolved) { config = resolved; } }],
  });
  const files = new Map(output.map(item => [item.fileName, item]));
  const chunks = output.filter(item => item.type === 'chunk');
  const modules = chunks.flatMap(chunk => chunk.moduleIds);
  const html = files.get('index.html').source;
  assert.equal(config.publicDir, '');
  assert.ok(!files.has('colony.json'));
  assert.ok(!modules.some(id => /\/src\/colonization\/(compile|bank)\.js$/.test(id)));
  assert.match(html, /<spec-z-app><\/spec-z-app>/);
  assert.match(html, /<footer>\s*<span class="footer-logo"[^>]*><\/span>\s*<\/footer>/);
  assert.equal(chunks.filter(chunk => chunk.isEntry).length, 1);
  assert.ok(modules.some(id => id.endsWith('/src/main.js')));
  assert.ok(!output.some(item => /spectrum\/|\.wasm$|\.bin$/.test(item.fileName)));
  assert.ok(!output.some(item => /^piano\/|\.mp3$/i.test(item.fileName)));
  assert.doesNotMatch(html, /piano-samples|\.mp3|<audio\b/);
  return { config, files, chunks, modules, html };
}

test('the shell excludes the active renderer and its data', async () => {
  const { config, files, modules } = await bundle('shell');
  assert.equal(basename(config.build.outDir), '.shell');
  assert.equal(config.define?.__COLONY__, undefined);
  assert.ok(!modules.some(id => /\/src\/colonization\/|\/node_modules\/three\//.test(id)));
  assert.deepEqual([...files.keys()].map(name => name.split('.').at(-1)).sort(), ['css', 'html', 'js', 'webp']);
});

test('development selects the active view without changing the generated document', async t => {
  const server = await createServer({
    configFile,
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
    logLevel: 'silent',
  });
  t.after(() => server.close());
  assert.equal(server.config.publicDir, '');
  checkProjection(server.config);
  assert.ok(server.config.server.fs.deny.includes('colony.json'));
  assert.ok(server.config.server.fs.deny.includes('prime-ordinates.bin'));
  const source = readFileSync(new URL('../.generated/index.html', import.meta.url), 'utf8');
  assert.match(source, /src="\/src\/main\.js"/);
  const page = await server.transformIndexHtml('/', source);
  assert.match(page, /src="\/src\/colonization\/entry\.js"/);
  assert.doesNotMatch(page, /src="\/src\/main\.js"/);
});

async function checkView(mode, directory, base) {
  const { config, files, chunks, modules, html } = await bundle(mode);
  assert.equal(basename(config.build.outDir), directory);
  assert.equal(config.base, base);
  checkProjection(config);
  assert.ok(modules.some(id => id.endsWith('/src/colonization/entry.js')));
  assert.ok(modules.some(id => id.includes('/node_modules/three/')));
  assert.ok(!modules.some(id => id.endsWith('/src/colonization/annotations.js')));
  assert.ok(!modules.some(id => id.endsWith('/src/chamber/piano.js')));
  for (const chunk of chunks) {
    assert.doesNotMatch(chunk.code, /__COLONY__/);
    assert.doesNotMatch(chunk.code, /getUserMedia|createMediaStreamSource|Ambient microphone/i);
    assert.doesNotMatch(chunk.code, /decodeAudioData|createBufferSource|piano-samples|\.mp3/);
    for (const id of [...chunk.imports, ...chunk.dynamicImports]) assert.ok(files.has(id), id);
  }
  const entry = chunks.find(chunk => chunk.isEntry);
  assert.match(entry.code, /createOscillator/);
  assert.match(entry.code, /['"]sine['"]/);
  assert.ok(html.includes(`src="${base}${entry.fileName}"`));
  const sheets = [...files.keys()].filter(name => name.endsWith('.css'));
  assert.equal(sheets.length, 2);
  const shell = sheets.find(name => html.includes(`href="${base}${name}"`));
  assert.ok(shell);
  const view = sheets.find(name => name !== shell);
  assert.ok(!html.includes(view), 'the view stylesheet stays scoped to the presentation');
  assert.doesNotMatch(files.get(view).source, /\.annotation\b|\b(?:svg|polyline)\b/);
  assert.ok(chunks.some(chunk => chunk.code.includes(basename(view))));
  const css = files.get(shell).source;
  const mark = [...files.keys()].find(name => name.endsWith('.webp'));
  assert.ok(mark && css.includes(base === '/' ? '/' + mark : './' + basename(mark)));
  return chunks;
}

test('the public build embeds the full-bank projection without shipping the source banks', async () => {
  const chunks = await checkView(undefined, 'dist', '/');
  const code = chunks.map(chunk => chunk.code).join('\n');
  assert.match(code, /three\.js authors/);
  assert.match(code, /Michael Mclaughlin/);
});

test('the standalone build keeps the same view with relative assets',
  () => checkView('colonization', '.colonization', './'));
