import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

test('the four coupled returns stay bounded through changing delays and release after excitation', () => {
  const program = readFileSync(
    new URL('../src/chamber/audio/four-returns.worklet.js', import.meta.url),
    'utf8',
  );
  const sampleRate = 48000,
    block = 128;
  let network,
    rehearsals = 0,
    minimumRegulation = 1;
  class Processor {
    port = {
      postMessage(message) {
        if (message.rehearsal) rehearsals++;
        if (Array.isArray(message))
          for (const meter of message) minimumRegulation = Math.min(minimumRegulation, meter[1]);
      },
    };
  }
  runInNewContext(program, {
    sampleRate,
    AudioWorkletProcessor: Processor,
    registerProcessor(name, Constructor) {
      assert.equal(name, 'four-returns');
      network = new Constructor();
    },
  });
  const outputs = Array.from({ length: 4 }, () => [new Float32Array(block)]);
  const input = new Float32Array(block),
    peaks = new Float64Array(4);
  let tail = 0;
  for (let offset = 0; offset < 12 * sampleRate; offset += block) {
    const t = offset / sampleRate;
    if (offset % (block * 20) === 0) {
      const data = [0.015, 0.027, 0.041, 0.046].map((d, i) => [
        d + 0.006 * Math.sin(t * 2 + i),
        3600,
        1,
        d,
        0.2,
        220,
        true,
      ]);
      network.port.onmessage({ data });
    }
    for (let j = 0; j < block; j++)
      input[j] = t < 9 ? 0.36 * Math.sin((2 * Math.PI * 220 * (offset + j)) / sampleRate) : 0;
    assert.equal(network.process([[input]], outputs), true);
    for (let i = 0; i < 4; i++)
      for (const sample of outputs[i][0]) {
        peaks[i] = Math.max(peaks[i], Math.abs(sample));
        if (t > 11.5) tail = Math.max(tail, Math.abs(sample));
      }
  }
  for (const peak of peaks) assert.ok(peak > 0 && peak < 1.1);
  assert.ok(rehearsals > 0);
  assert.ok(minimumRegulation < 1 && minimumRegulation > 0);
  assert.ok(tail < 0.001);
});
