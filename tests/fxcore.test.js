import test from 'node:test';
import assert from 'node:assert/strict';
import { FxCore } from '../js/audio/fxcore.js';
import { Calibrator } from '../js/audio/loopcore.js';

const SR = 48000;
function run(fx, frames, input) {
  const out = new Float32Array(frames);
  for (let done = 0; done < frames; done += 128) {
    const i = new Float32Array(128);
    for (let k = 0; k < 128; k++) i[k] = input(done + k);
    const l = new Float32Array(128), r = new Float32Array(128);
    fx.process(i, i, l, r, 128, done);
    out.set(l.subarray(0, Math.min(128, frames - done)), done);
  }
  return out;
}
const sine = (f) => (n) => Math.sin((2 * Math.PI * f * n) / SR);
const crossings = (a, from) => { let c = 0; for (let i = from + 1; i < a.length; i++) if (a[i - 1] <= 0 && a[i] > 0) c++; return c; };

test('pitch shifter moves a tone by the chosen interval', () => {
  for (const [v, ratio] of [[1, 2], [0, 0.5], [0.5, 1]]) {
    const fx = new FxCore(SR, 'pitch');
    fx.v = v;
    const out = run(fx, SR * 2, sine(220));
    const hz = crossings(out, SR);
    assert.ok(Math.abs(hz - 220 * ratio) < 220 * ratio * 0.04, `v=${v}: ${hz} Hz`);
    let peak = 0;
    for (let i = SR; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
    assert.ok(peak > 0.5 && peak < 1.3, `level ${peak}`);
  }
});

test('slicer gates in time with the beat; roll repeats the captured slice; others stay finite', () => {
  const s = new FxCore(SR, 'slicer');
  s.v = 0; // one gate per beat
  s.setClock(0, 24000);
  const o = run(s, 48000, () => 1);
  assert.ok(o[6000] > 0.99 && o[18000] < 0.01 && o[30000] > 0.99);

  const r = new FxCore(SR, 'roll');
  r.v = 0.3; // half a beat = 12000 frames
  r.setClock(0, 24000);
  run(r, 12800, sine(100));
  r.setOn(true);
  const ramp = (n) => ((n % 5000) / 5000) - 0.5;
  const out = run(r, 48000, ramp);
  for (const i of [200, 5000, 11000]) assert.ok(Math.abs(out[i] - out[i + 12000]) < 1e-6 && Math.abs(out[i + 12000] - out[i + 24000]) < 1e-6);
  r.setOn(false);
  const thru = run(r, 256, () => 0.25);
  assert.equal(thru[100], 0.25);

  for (const type of ['octave', 'harmony', 'lofi', 'robot']) {
    for (const v of [0, 0.5, 1]) {
      const fx = new FxCore(SR, type);
      fx.v = v;
      const out2 = run(fx, SR, sine(180));
      let peak = 0;
      for (const x of out2) peak = Math.max(peak, Math.abs(x));
      assert.ok(Number.isFinite(peak) && peak > 0.05 && peak < 4, `${type} v=${v} peak ${peak}`);
    }
  }
});

test('latency calibration finds the round-trip delay', () => {
  const cal = new Calibrator(SR);
  const delay = 3333;
  const line = new Float32Array(1 << 16);
  let w = 0;
  cal.start();
  let res = null;
  for (let b = 0; b < 2000 && !res; b++) {
    const inp = new Float32Array(128), l = new Float32Array(128), r = new Float32Array(128);
    for (let k = 0; k < 128; k++) inp[k] = line[(w + k - delay) & 65535] * 0.3 + 0.001 * Math.sin(b + k);
    res = cal.process(inp, l, r, 128);
    for (let k = 0; k < 128; k++) line[(w + k) & 65535] = l[k];
    w += 128;
  }
  assert.ok(res && Math.abs(res.frames - delay) < 130, JSON.stringify(res)); // within one block (the test feeds back per block)
  const deaf = new Calibrator(SR);
  deaf.start();
  let r2 = null;
  for (let b = 0; b < 2000 && !r2; b++) r2 = deaf.process(new Float32Array(128), new Float32Array(128), new Float32Array(128), 128);
  assert.equal(r2.frames, null);
});
