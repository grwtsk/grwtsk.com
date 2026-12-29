import assert from 'node:assert/strict';
import test from 'node:test';
import { angularFrequency, budResonance, spectrumReader, spectrumResponse } from '../src/colonization/resonance.js';

const turn = 2 * Math.PI;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} differs from ${b}`);
const hz = d => 1024 * angularFrequency(d) / turn;
const tone = f => ({ binHz: f, power: [0, 1] });

for (const [rate, fftSize] of [[44100, 4096], [96000, 8192]]) {
  test(`the piano analyser retains every positive FFT bin at ${rate} Hz`, () => {
    const context = { currentTime: 0, sampleRate: rate };
    let levels = new Float32Array(fftSize / 2).fill(-Infinity);
    const analyser = {
      get frequencyBinCount() { return this.fftSize / 2; },
      getFloatFrequencyData(bins) { bins.set(levels); },
    };
    const sample = spectrumReader(context, analyser);
    assert.equal(analyser.fftSize, fftSize);
    assert.equal(analyser.smoothingTimeConstant, 0);
    const spectrum = sample(), { binHz, power } = spectrum;
    assert.equal(binHz, rate / fftSize);
    assert.deepEqual(power, new Float64Array(fftSize / 2));
    levels = Float32Array.from(power, (_, i) => -(i % 141));
    levels[4] = NaN;
    levels[8] = Infinity;
    levels[12] = 6;
    context.currentTime = 0.06;
    assert.equal(sample(), spectrum);
    assert.equal(spectrum.power, power);
    const attack = power.slice();
    for (let i = 0; i < power.length; i++) {
      if (i === 0 || i === 4 || i === 8) assert.equal(attack[i], 0);
      else {
        const target = i === 12 ? 1 : 10 ** (-(i % 141) / 10);
        assert.ok(Math.abs(attack[i] / target - (1 - Math.exp(-1))) < 1e-12);
      }
    }
    levels.fill(-Infinity);
    levels[0] = levels[1] = 0;
    context.currentTime += 0.24;
    assert.equal(sample(), spectrum);
    assert.equal(power[0], 0);
    assert.ok(Math.abs(power[1] - (1 - (1 - attack[1]) * Math.exp(-4))) < 1e-12);
    for (let i = 2; i < power.length; i++) {
      if (!attack[i]) assert.equal(power[i], 0);
      else assert.ok(Math.abs(power[i] / attack[i] - 1 / Math.E) < 1e-12);
    }
  });
}

test('a 64-fold increase in collision volume halves the resonance frequency', () => {
  const bank = spectrumResponse();
  const small = Math.cbrt(1), large = Math.cbrt(64);
  near(hz(small), 2 * hz(large));
  for (const d of [small, large]) {
    const response = f => {
      bank.read(tone(f));
      return bank.response(angularFrequency(d), 0.08 * d ** 2);
    };
    const peak = response(hz(d));
    near(peak, 1);
    assert.ok(response(0.98 * hz(d)) < peak);
    assert.ok(response(1.02 * hz(d)) < peak);
    // Both peaks are in the old midrange, with opposite preferences.
    assert.equal(response(hz(small)) > response(hz(large)), d === small);
  }
});

test('each positive bin contributes its own velocity gain, from the lowest to the last', () => {
  const bank = spectrumResponse();
  for (const [rate, size] of [[44100, 4096], [96000, 8192]]) {
    const binHz = rate / size;
    const power = Float64Array.from({ length: size / 2 }, (_, j) => (j + 1) / 1e8);
    bank.read({ binHz, power });
    for (const d of [0.05, 1, 1.48, 2.28]) {
      const omega = angularFrequency(d), tau = 0.08 * d * d, Q = omega * tau;
      let expected = 0;
      for (let j = 1; j < power.length; j++) {
        const r = j * binHz / hz(d);
        expected += power[j] / (1 + (Q * (r - 1 / r)) ** 2);
      }
      near(bank.response(omega, tau), expected);
    }
    const omega = angularFrequency(1);
    for (const j of [1, 2, power.length - 1]) {
      power.fill(0);
      power[j] = 1;
      assert.ok(bank.read({ binHz, power }));
      assert.ok(bank.response(omega, 0.08) > 0);
    }
    power.fill(0);
    power[0] = 1;
    assert.equal(bank.read({ binHz, power }), false);
    assert.equal(bank.response(omega, 0.08), 0);
  }
});

test('response follows physical frequency across sample rates and viscosity changes the width', () => {
  const bank = spectrumResponse();
  const frequency = angularFrequency(1);
  bank.read({ binHz: 10, power: [0, 0, 0, 0.03] });
  const power = bank.response(frequency, 0.08);
  bank.read({ binHz: 15, power: [0, 0, 0.03] });
  near(bank.response(frequency, 0.08), power);
  assert.ok(bank.response(frequency, 0.04) > power);
  bank.read(tone(hz(1)));
  near(bank.response(frequency, 0.08), bank.response(frequency, 0.04));
  for (const bad of [{}, { binHz: 0, power: [0, 1] }, { binHz: 1, power: [0, -1] },
    { binHz: 1, power: [0, NaN] }]) assert.throws(() => bank.read(bad), RangeError);
});

test('pressure follows the terminal Bézier tangent and continuous phase as a bud grows', () => {
  const nodes = [{ position: [0, 0, 0] }, { position: [1, 1, 0], parent: 0 }];
  const limbs = [{ control2: [1, 0.5, 0] }];
  const modes = budResonance({ nodes, limbs, roots: 1 }, [1], 0.035);
  let phase = 0;
  for (const [d, dt] of [[0.5, 0.04], [1, 0.01], [1.5, 0.025], [2, 0.0625]]) {
    modes.tune({ binHz: hz(d), power: [0, 0.0001] }, [d], 1);
    const u = [0, 0, 0], step = angularFrequency(d) * dt;
    modes.excite(0, dt, u);
    near(u[0], 0);
    near(u[1], 0.08 * d * 0.5 * (Math.sin(phase + step) - Math.sin(phase)) / step);
    near(u[2], 0);
    phase += step;
  }
});
