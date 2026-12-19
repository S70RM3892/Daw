// The mixer graph. Built against any BaseAudioContext so that realtime playback
// and offline (WAV export) rendering share exactly the same signal path.
import { faderGain, isAudible } from '../model.js';
import { synthNoteOn } from './synth.js';
import { drumHit, makeNoiseBuffer } from './drums.js';

function makeImpulse(ctx, seconds = 2.4) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  let seed = 987654321;
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      d[i] = ((seed / 0x80000000) - 1) * Math.exp((-5 * i) / len);
    }
  }
  return buf;
}

export class Graph {
  constructor(ctx, { live = false } = {}) {
    this.ctx = ctx;
    this.live = live;
    this.project = null;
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

    t.input.connect(t.eqLow).connect(t.eqMid).connect(t.eqHigh);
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
    }
    for (const [id, t] of this.tracks) {
      if (alive.has(id)) continue;
      t.pan.disconnect();
      t.delayWet.disconnect();
      t.feedback.disconnect();
      this.tracks.delete(id);
    }
  }

  /** Start a note. `dur` (seconds) schedules the note-off; omit it for a held live note. */
  noteOn(trackId, pitch, vel, time, dur) {
    const tr = this.project?.tracks.find((x) => x.id === trackId);
    const t = this.tracks.get(trackId);
    if (!tr || !t) return null;
    if (tr.type === 'drums') return drumHit(this.ctx, t.input, this.noise, pitch, vel, time);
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
