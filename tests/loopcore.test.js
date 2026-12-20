import test from 'node:test';
import assert from 'node:assert/strict';
import { LoopCore, XF } from '../js/audio/loopcore.js';

const SR = 48000;
/** Drive the core. `input(frame)` gives the input sample; returns the dry + fx output. */
function run(core, frames, input = () => 0) {
  const out = new Float32Array(frames);
  for (let done = 0; done < frames;) {
    const n = Math.min(128, frames - done);
    const inL = new Float32Array(n);
    for (let k = 0; k < n; k++) inL[k] = input(core.frame + k);
    const d = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
    core.process(inL, inL, d[0], d[1], d[2], d[3], n);
    for (let k = 0; k < n; k++) out[done + k] = d[0][k] + d[2][k];
    done += n;
  }
  return out;
}
const ramp = (f) => ((f % 1000) + 1) / 2000; // a signal whose value identifies the frame

test('first loop: press to start, press to end; its length sets the tempo, playback is seamless', () => {
  const c = new LoopCore(SR);
  run(c, 1000);
  c.press(0);
  assert.equal(c.tracks[0].state, 'rec');
  run(c, SR * 2, ramp); // 2 seconds
  c.press(0);
  const t = c.tracks[0];
  assert.equal(t.state, 'play');
  assert.equal(t.len, SR * 2);
  assert.equal(Math.round(c.bpm), 120); // 2 s = one bar at 120
  assert.equal(c.measure, SR * 2);
  const out = run(c, SR * 4);
  // the loop repeats exactly, starting the very next frame
  for (const i of [XF + 5, 5000, 50000, SR * 2 - XF - 5]) {
    assert.ok(Math.abs(out[i] - ramp(1000 + i)) < 1e-6, `frame ${i}`);
    assert.ok(Math.abs(out[i + SR * 2] - out[i]) < 1e-6, `repeat ${i}`);
  }
  assert.ok(Math.abs(out[0]) < 1e-3 && Math.abs(out[SR * 2 - 1]) < 1e-3, 'seam is faded');
});

test('tempo guess keeps the tempo between 80 and 160 by doubling or halving the bar count', () => {
  for (const [sec, bars] of [[8, 4], [1, 0.5], [3, 1], [1.6, 1]]) {
    const c = new LoopCore(SR);
    c.press(0); run(c, SR * sec); c.press(0);
    assert.ok(c.bpm >= 80 && c.bpm < 160, `${sec}s -> ${c.bpm}`);
    assert.ok(Math.abs(c.measure * bars - SR * sec) < 1, `${sec}s is ${bars} bars`);
  }
});

test('later loops wait for the bar line and snap their length to whole bars', () => {
  const c = new LoopCore(SR);
  c.press(0); run(c, SR * 2); c.press(0); // bar = 2 s
  run(c, SR * 0.5);
  c.press(1);
  assert.equal(c.tracks[1].state, 'wait');
  run(c, SR * 1.5 + 10);
  assert.equal(c.tracks[1].state, 'rec');
  assert.equal(c.tracks[1].origin, SR * 4); // exactly on the bar
  run(c, SR * 3.4); // 1.7 bars -> rounds to 2
  c.press(1);
  assert.equal(c.tracks[1].state, 'rec', 'keeps recording up to the bar line');
  run(c, SR * 0.7);
  assert.equal(c.tracks[1].state, 'play');
  assert.equal(c.tracks[1].len, SR * 4);
});

test('stopping late wraps the extra audio onto the start of the loop', () => {
  const c = new LoopCore(SR);
  c.quantize = 'off';
  c.press(0); run(c, SR * 2); c.press(0);
  c.press(1);
  run(c, SR * 2 + 4800, () => 0.25); // 1.05 bars
  c.press(1);
  const t = c.tracks[1];
  assert.equal(t.len, SR * 2);
  assert.ok(Math.abs(t.buf[0][2000] - 0.5) < 1e-6, 'tail added to the head');
  assert.ok(Math.abs(t.buf[0][20000] - 0.25) < 1e-6);
});

test('a slightly late press still starts on the bar; quantize off starts at once', () => {
  const c = new LoopCore(SR);
  c.press(0); run(c, SR * 2); c.press(0);
  run(c, SR * 2 + 1000); // 1000 frames (21 ms) after a bar line
  c.press(1);
  assert.equal(c.tracks[1].state, 'rec');
  assert.equal(c.tracks[1].origin, SR * 4);
});

test('overdub adds to the loop, undo removes it, redo brings it back', () => {
  const c = new LoopCore(SR);
  c.press(0); run(c, SR, () => 0.2); c.press(0);
  run(c, SR);
  c.press(0);
  assert.equal(c.tracks[0].state, 'dub');
  run(c, SR, () => 0.1);
  c.press(0);
  assert.equal(c.tracks[0].state, 'play');
  run(c, 1000);
  const t = c.tracks[0];
  assert.ok(Math.abs(t.buf[0][SR / 2] - 0.3) < 1e-6);
  assert.equal(t.alt && t.altKind, 'undo');
  c.undo(0);
  assert.ok(Math.abs(t.buf[0][SR / 2] - 0.2) < 1e-6);
  assert.equal(t.altKind, 'redo');
  c.undo(0);
  assert.ok(Math.abs(t.buf[0][SR / 2] - 0.3) < 1e-6);
  // undoing the first recording empties the track; redo restores it playing
  const c2 = new LoopCore(SR);
  c2.press(0); run(c2, SR, () => 0.2); c2.press(0);
  c2.undo(0);
  assert.equal(c2.tracks[0].state, 'empty');
  c2.undo(0);
  assert.equal(c2.tracks[0].state, 'play');
  assert.equal(c2.tracks[0].len, SR);
});

test('record -> overdub order, and replace mode overwrites', () => {
  const c = new LoopCore(SR);
  c.recAction = 'dub';
  c.press(0); run(c, SR, () => 0.2); c.press(0);
  assert.equal(c.tracks[0].state, 'dub');
  c.press(0);
  assert.equal(c.tracks[0].state, 'play');
  c.set(0, 'dubMode', 'replace1');
  run(c, SR - 100); // just before the loop start
  c.press(0); run(c, SR, () => 0.05); c.press(0); run(c, 1000);
  assert.ok(Math.abs(c.tracks[0].buf[0][SR / 2] - 0.05) < 1e-6);
});

test('input latency is compensated: the loop lines up with what was played, not what arrived', () => {
  const lat = 2400; // 50 ms
  const c = new LoopCore(SR);
  c.lat = lat;
  const played = (f) => (f >= 10000 && f < 10100 ? 0.8 : 0); // a click performed at frame 10000
  const heard = (f) => played(f - lat); // it reaches the input 50 ms later
  c.press(0); run(c, SR, heard); c.press(0);
  run(c, SR);
  const t = c.tracks[0];
  assert.ok(t.buf[0][10050] > 0.7, 'click sits at the performed position');
  assert.equal(t.buf[0][10050 + lat], 0);
  // the last 50 ms of the performance arrive after the second press and must still be captured
  const c2 = new LoopCore(SR);
  c2.lat = lat;
  c2.press(0); run(c2, SR, (f) => (f - lat >= SR - 1000 && f - lat < SR - 900 ? 0.8 : 0)); c2.press(0);
  run(c2, lat + 10, (f) => (f - lat >= SR - 1000 && f - lat < SR - 900 ? 0.8 : 0));
  assert.ok(c2.tracks[0].buf[0][SR - 950] > 0.7);
});

test('the first loop only compensates the input delay; loops played along to something use the full round trip', () => {
  const c = new LoopCore(SR);
  c.lat = 2400;
  c.latFree = 480;
  const hit = (at) => (f) => (f >= at && f < at + 100 ? 0.8 : 0);
  c.press(0); run(c, SR, hit(5000 + 480)); c.press(0); // performed at 5000, arrives 480 later
  run(c, 1000);
  assert.ok(c.tracks[0].buf[0][5050] > 0.7);
  c.quantize = 'off';
  const at = c.frame + 100;
  c.press(1); run(c, SR, hit(at + 7000 + 2400)); c.press(1);
  run(c, 3000);
  assert.ok(c.tracks[1].buf[0][7150] > 0.7, 'second loop uses the round trip');
});

test('stop modes, restart in phase, one-shot, reverse, half speed, all start / stop', () => {
  const c = new LoopCore(SR);
  c.press(0); run(c, SR, ramp); c.press(0);
  // loop end: keeps playing to the end of the loop
  c.set(0, 'stopMode', 'loop');
  run(c, 1000);
  c.stop(0);
  assert.equal(c.tracks[0].state, 'play');
  run(c, SR);
  assert.equal(c.tracks[0].state, 'stop');
  // restart joins at the position the loop would have reached
  run(c, 12345);
  c.press(0);
  assert.equal(c.tracks[0].pos, (c.frame - c.tracks[0].origin) % SR);
  // immediate stop fades within XF frames
  c.set(0, 'stopMode', 'immediate');
  c.stop(0); run(c, XF + 1);
  assert.equal(c.tracks[0].state, 'stop');
  // one shot plays once from the top
  c.set(0, 'oneShot', true);
  c.press(0);
  assert.equal(c.tracks[0].pos, 0);
  run(c, SR + 10);
  assert.equal(c.tracks[0].state, 'stop');
  c.set(0, 'oneShot', false);
  // reverse plays the buffer backwards
  c.set(0, 'reverse', true);
  c.press(0);
  const p0 = c.tracks[0].pos;
  const out = run(c, 2000);
  assert.ok(Math.abs(out[1500] - c.tracks[0].buf[0][((p0 - 1500) % SR + SR) % SR]) < 1e-6);
  c.set(0, 'reverse', false);
  // half speed takes twice as long
  c.set(0, 'speed', 0.5);
  const a = c.tracks[0].pos;
  run(c, 1000);
  assert.ok(Math.abs(((c.tracks[0].pos - a + SR) % SR) - 500) < 1e-6);
  c.set(0, 'speed', 1);
  // all stop, all start from the top
  c.allToggle(); run(c, XF + 1);
  assert.equal(c.tracks[0].state, 'stop');
  c.allToggle();
  assert.equal(c.tracks[0].state, 'play');
  assert.equal(c.tracks[0].pos, 0);
});

test('fixed bar count ends the recording by itself; rhythm grid quantizes the first loop', () => {
  const c = new LoopCore(SR);
  c.holdClock = true;
  c.setClock(0, 120); // rhythm running: bar = 2 s
  c.set(0, 'measure', 2);
  run(c, SR * 2 + 500);
  c.press(0);
  assert.equal(c.tracks[0].state, 'rec');
  run(c, SR * 4);
  assert.equal(c.tracks[0].state, 'play');
  assert.equal(c.tracks[0].len, SR * 4);
  c.clear(0);
  assert.notEqual(c.clock0, null, 'rhythm keeps the grid');
  c.holdClock = false;
  c.clearClock();
  assert.equal(c.clock0, null);
});

test('auto rec waits for sound; bounce records the other tracks too', () => {
  const c = new LoopCore(SR);
  c.autoRec = true;
  c.press(0);
  run(c, 5000);
  assert.equal(c.tracks[0].state, 'wait');
  run(c, SR, () => 0.3);
  assert.equal(c.tracks[0].state, 'rec');
  assert.equal(c.tracks[0].origin, 5000);
  c.press(0);
  c.autoRec = false;
  c.bounce = true;
  c.quantize = 'off';
  c.press(1); run(c, SR, () => 0); c.press(1);
  run(c, 10);
  assert.ok(Math.abs(c.tracks[1].buf[0][SR / 2] - 0.3) < 1e-6, 'track 1 was bounced into track 2');
});

test('beat repeat loops a slice in time and returns to the loop; scatter, shift and vinyl stay finite', () => {
  const c = new LoopCore(SR);
  c.press(0); run(c, SR * 2, ramp); c.press(0); // bar 2 s, beat 0.5 s = 24000 frames
  c.set(0, 'fx', true);
  run(c, 24000);
  c.setBeatFx('repeat', 0.5, 0); // v 0.5 -> index 3 -> 1/2 beat = 12000 frames
  const out = run(c, 36000);
  for (const i of [500, 5000, 11000]) assert.ok(Math.abs(out[i] - out[i + 12000]) < 1e-6 && Math.abs(out[i] - out[i + 24000]) < 1e-6, `slice repeats at ${i}`);
  c.setBeatFx(null);
  const after = run(c, 2000);
  assert.ok(Math.abs(after[1000] - c.tracks[0].buf[0][(c.frame - 1000 - c.tracks[0].origin) % (SR * 2)]) < 1e-6, 'back in time');
  for (const type of ['scatter', 'shift', 'vinyl']) {
    c.setBeatFx(type, 0.6, 1);
    const o = run(c, 30000);
    c.setBeatFx(null);
    run(c, 30000);
    assert.ok(o.every((v) => Number.isFinite(v) && Math.abs(v) < 2), type);
  }
  assert.equal(c.tracks[0].lag, 0);
  assert.equal(c.tracks[0].pos, (c.frame - c.tracks[0].origin) % (SR * 2));
});

test('dump and load round-trip', () => {
  const c = new LoopCore(SR);
  c.press(0); run(c, SR, ramp); c.press(0);
  const data = { bpm: c.bpm, measure: c.measure, loopLen: c.loopLen, tracks: [c.dump(0), null, null, null, null] };
  const d = new LoopCore(SR);
  run(d, 777);
  d.load(data);
  assert.equal(d.tracks[0].state, 'stop');
  d.allToggle();
  const out = run(d, 3000);
  assert.ok(Math.abs(out[2000] - c.tracks[0].buf[0][2000]) < 1e-6);
});
