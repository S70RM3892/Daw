// The mixer graph. Built against any BaseAudioContext so that realtime playback
// and offline (WAV export) rendering share exactly the same signal path.
import { faderGain, isAudible } from '../model.js';
import { synthNoteOn } from './synth.js';
import { drumHit, makeNoiseBuffer } from './drums.js';

/**
 * Synthetic room impulse response: a short pre-delay, a few early reflections, then a noise tail
 * that gets darker as it decays (high frequencies die first, as in a real room). The two channels
 * use independent noise, which makes the reverb wide.
 */
function makeImpulse(ctx, seconds = 2.8) {
  const sr = ctx.sampleRate;
  const len = Math.floor(sr * seconds);
  const pre = Math.floor(sr * 0.012);
  const buf = ctx.createBuffer(2, len, sr);
  let seed = 987654321;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x80000000 - 1; };
  let energy = 0;
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = pre; i < len; i++) {
      const x = (i - pre) / (len - pre);
      const a = 0.12 + 0.88 * Math.exp(-6 * x); // one-pole lowpass that closes over time
      lp += a * (rnd() - lp);
      d[i] = lp * Math.exp(-5.5 * x) * Math.min(1, (i - pre) / (sr * 0.004));
    }
    for (let k = 0; k < 7; k++) { // early reflections
      const at = pre + Math.floor(sr * (0.006 + 0.07 * Math.abs(rnd())));
      d[at] += (k % 2 ? -1 : 1) * 0.9 * (1 - k / 9);
    }
    for (let i = 0; i < len; i++) energy += d[i] * d[i];
  }
  // Fixed overall energy, so the send level means the same at every sample rate.
  const scale = Math.sqrt((2 * sr * 0.08) / energy);
  for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] *= scale; }
  return buf;
}

const driveCurves = new Map();
/** Soft-clip curve for the Drive effect (tanh, normalised so full scale stays full scale). */
function driveCurve(amount) {
  const key = Math.round(amount * 50);
  if (!driveCurves.has(key)) {
    const k = 1 + (key / 50) * 9;
    const c = new Float32Array(1025);
    for (let i = 0; i < c.length; i++) c[i] = Math.tanh(k * (i / 512 - 1)) / Math.tanh(k);
    driveCurves.set(key, c);
  }
  return driveCurves.get(key);
}

export class Graph {
  constructor(ctx, { live = false } = {}) {
    this.ctx = ctx;
    this.live = live;
    this.project = null;
    this.sf = null; // SoundFont, set once it has loaded
    this.tracks = new Map();

    this.master = ctx.createGain();
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -3;
    this.limiter.knee.value = 0;
    this.limiter.ratio.value = 20;
    this.limiter.attack.value = 0.003;
    this.limiter.release.value = 0.1;
    this.master.connect(this.limiter).connect(ctx.destination);

    this.reverb = ctx.createConvolver();
    this.reverb.buffer = makeImpulse(ctx);
    this.reverb.connect(this.master);

    this.noise = makeNoiseBuffer(ctx);

    if (live) {
      this.analyser = ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.limiter.connect(this.analyser);
    }
  }

  set(param, value, tc = 0.015) {
    if (this.live) param.setTargetAtTime(value, this.ctx.currentTime, tc);
    else param.value = value;
  }

  makeTrack() {
    const ctx = this.ctx;
    const t = {
      input: ctx.createGain(),
      drive: ctx.createWaveShaper(),
      driveAmt: 0,
      chorusWet: ctx.createGain(),
      lfos: [],
      eqLow: ctx.createBiquadFilter(),
      eqMid: ctx.createBiquadFilter(),
      eqHigh: ctx.createBiquadFilter(),
      delay: ctx.createDelay(2.5),
      feedback: ctx.createGain(),
      delayWet: ctx.createGain(),
      fader: ctx.createGain(),
      pan: ctx.createStereoPanner(),
      send: ctx.createGain(),
    };
    t.eqLow.type = 'lowshelf';
    t.eqLow.frequency.value = 200;
    t.eqMid.type = 'peaking';
    t.eqMid.frequency.value = 1000;
    t.eqMid.Q.value = 0.9;
    t.eqHigh.type = 'highshelf';
    t.eqHigh.frequency.value = 5000;
    t.delayWet.gain.value = 0;
    t.send.gain.value = 0;

    t.drive.oversample = '2x'; // curve stays null (= bypass) until Drive is turned up
    t.chorusWet.gain.value = 0;
    t.input.connect(t.drive).connect(t.eqLow).connect(t.eqMid).connect(t.eqHigh);
    // Stereo chorus: two slowly wobbling short delays, one per side.
    [[0.013, 0.61, -0.8], [0.019, 0.83, 0.8]].forEach(([base, rate, side]) => {
      const d = ctx.createDelay(0.05);
      d.delayTime.value = base;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = rate;
      const depth = ctx.createGain();
      depth.gain.value = 0.0032;
      lfo.connect(depth).connect(d.delayTime);
      lfo.start();
      const p = ctx.createStereoPanner();
      p.pan.value = side;
      t.eqHigh.connect(d).connect(p).connect(t.chorusWet);
      t.lfos.push(lfo);
    });
    t.chorusWet.connect(t.fader);
    t.eqHigh.connect(t.fader);
    t.eqHigh.connect(t.delay);
    t.delay.connect(t.feedback).connect(t.delay);
    t.delay.connect(t.delayWet).connect(t.fader);
    t.fader.connect(t.pan).connect(this.master);
    t.pan.connect(t.send).connect(this.reverb);

    if (this.live) {
      t.analyser = ctx.createAnalyser();
      t.analyser.fftSize = 512;
      t.pan.connect(t.analyser);
    }
    return t;
  }

  /** Bring nodes in line with the project (create/remove tracks, update parameters). */
  sync(project) {
    this.project = project;
    this.set(this.master.gain, faderGain(project.masterVolume));
    const alive = new Set();
    for (const tr of project.tracks) {
      alive.add(tr.id);
      let t = this.tracks.get(tr.id);
      if (!t) {
        t = this.makeTrack();
        this.tracks.set(tr.id, t);
      }
      this.set(t.fader.gain, isAudible(project, tr) ? faderGain(tr.volume) : 0);
      this.set(t.pan.pan, tr.pan);
      this.set(t.eqLow.gain, tr.fx.eq.low);
      this.set(t.eqMid.gain, tr.fx.eq.mid);
      this.set(t.eqHigh.gain, tr.fx.eq.high);
      this.set(t.delay.delayTime, Math.min(2.4, (tr.fx.delay.time * 60) / project.bpm), 0.05);
      this.set(t.feedback.gain, Math.min(0.9, tr.fx.delay.feedback));
      this.set(t.delayWet.gain, tr.fx.delay.mix);
      this.set(t.send.gain, tr.fx.reverb * 0.9);
      this.set(t.chorusWet.gain, (tr.fx.chorus || 0) * 0.75);
      const drive = tr.fx.drive || 0;
      if (drive !== t.driveAmt) {
        t.driveAmt = drive;
        t.drive.curve = drive > 0.005 ? driveCurve(drive) : null;
      }
    }
    for (const [id, t] of this.tracks) {
      if (alive.has(id)) continue;
      t.pan.disconnect();
      t.delayWet.disconnect();
      t.feedback.disconnect();
      t.chorusWet.disconnect();
      for (const lfo of t.lfos) lfo.stop();
      this.tracks.delete(id);
    }
  }

  /** Start a note. `dur` (seconds) schedules the note-off; omit it for a held live note. */
  noteOn(trackId, pitch, vel, time, dur) {
    const tr = this.project?.tracks.find((x) => x.id === trackId);
    const t = this.tracks.get(trackId);
    if (!tr || !t) return null;
    if (tr.type === 'drums') {
      if (tr.kit === 'synth') return drumHit(this.ctx, t.input, this.noise, pitch, vel, time);
      return this.sf ? this.sf.noteOn(this.ctx, t.input, 128, tr.kit, pitch, vel, time) : null; // percussion rings out
    }
    if (tr.type === 'gm') {
      const v = this.sf ? this.sf.noteOn(this.ctx, t.input, 0, tr.gm.program, pitch, vel, time) : null;
      if (v && dur != null) v.release(time + dur);
      return v;
    }
    if (tr.type !== 'synth') return null;
    const voice = synthNoteOn(this.ctx, t.input, tr.synth, pitch, vel, time);
    if (dur != null) voice.release(time + dur);
    return voice;
  }

  playBuffer(trackId, buffer, when, offset, dur) {
    const t = this.tracks.get(trackId);
    if (!t || !buffer || dur <= 0 || offset >= buffer.duration) return null;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.connect(t.input);
    src.start(when, offset, dur);
    return src;
  }

  click(time, accent) {
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.frequency.value = accent ? 1760 : 1175;
    g.gain.setValueAtTime(0.25, time);
    g.gain.exponentialRampToValueAtTime(0.0001, time + 0.05);
    o.connect(g).connect(this.ctx.destination);
    o.start(time);
    o.stop(time + 0.06);
  }
}
