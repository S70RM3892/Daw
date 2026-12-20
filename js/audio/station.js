// Loop station, main-thread half: owns the audio nodes (input -> INPUT FX -> loop engine ->
// TRACK FX -> output), the rhythm guide, settings and memories. The loops themselves live in
// the AudioWorklet (station-worklet.js / loopcore.js).
import { NTRACK } from './loopcore.js';
import { FxChain, fxType } from './stationfx.js';
import { drumHit } from './drums.js';
import { storage } from '../storage.js';

const KEY = 'bf.station';
export const MEMORIES = 8;

const pat = (s) => [...s.replace(/ /g, '')].map((c) => (c === 'x' ? 1 : c === 'o' ? 0.55 : 0));
/** Rhythm guides: 16 steps per bar. Rows are General MIDI drum notes. */
export const RHYTHMS = [
  { name: 'Click', rows: { 37: pat('x... o... o... o...') } },
  { name: 'Rock', rows: { 36: pat('x... .... x.x. ....'), 38: pat('.... x... .... x...'), 42: pat('x.x. x.x. x.x. x.x.') } },
  { name: 'Pop', rows: { 36: pat('x... ..x. x... ....'), 38: pat('.... x... .... x...'), 42: pat('x.o. x.o. x.o. x.o.') } },
  { name: 'Hip Hop', rows: { 36: pat('x... ...x ..x. ....'), 38: pat('.... x... .... x...'), 42: pat('x.x. x.x. x.x. x.xo') } },
  { name: 'House', rows: { 36: pat('x... x... x... x...'), 39: pat('.... x... .... x...'), 46: pat('..x. ..x. ..x. ..x.') } },
  { name: 'Funk', rows: { 36: pat('x..x .... ..x. .x..'), 38: pat('.... x..o .o.. x...'), 42: pat('xoxo xoxo xoxo xoxo') } },
  { name: 'Trap', rows: { 36: pat('x... .... ..x. ....'), 39: pat('.... .... x... ....'), 42: pat('x.x. x.xx x.x. xxxx') } },
  { name: 'D&B', rows: { 36: pat('x... .... ..x. ....'), 38: pat('.... x... .... x...'), 42: pat('x.x. x.x. x.x. x.x.') }, double: true },
  { name: 'Reggae', rows: { 36: pat('.... .... x... ....'), 37: pat('.... .... x... ....'), 42: pat('..x. ..x. ..x. ..x.') } },
  { name: 'Latin', rows: { 36: pat('x... ..x. x... ..x.'), 37: pat('x..x ..x. ..x. x...'), 56: pat('x.x. xx.x .x.x x.x.') } },
];

const TRACK_DEFAULTS = { level: 1, pan: 0, fx: false, reverse: false, oneShot: false, speed: 1, startMode: 'immediate', stopMode: 'immediate', dubMode: 'overdub', measure: 'free' };
const slot = (type) => ({ type, v: fxType(type).def, sub: 0, moment: false });
const defaults = () => ({
  source: 'mic', inGain: 1, monitor: false,
  rhythm: { on: false, pat: 1, vol: 0.7 }, bpm: 120,
  recAction: 'play', quantize: 'measure', autoRec: false, autoSens: 0.05, bounce: false,
  latAuto: null, latTrim: 0, // milliseconds
  calSkip: false, // the "measure the delay first" notice was dismissed
  fx: { in: ['reverb', 'delay', 'octave', 'robot'].map(slot), tr: ['iso', 'repeat', 'scatter', 'vinyl'].map(slot) },
  tracks: Array.from({ length: NTRACK }, () => ({ ...TRACK_DEFAULTS })),
});

function loadSettings() {
  const d = defaults();
  try {
    const s = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!s) return d;
    const out = { ...d, ...s, rhythm: { ...d.rhythm, ...s.rhythm, on: false } };
    out.fx = { in: d.fx.in.map((x, i) => ({ ...x, ...s.fx?.in?.[i] })), tr: d.fx.tr.map((x, i) => ({ ...x, ...s.fx?.tr?.[i] })) };
    out.tracks = d.tracks.map((x, i) => ({ ...x, ...s.tracks?.[i] }));
    return out;
  } catch {
    return d;
  }
}

export class Station {
  constructor(engine) {
    this.engine = engine;
    this.s = loadSettings();
    this.ready = false;
    this.status = null;
    this.micError = null;
    this.fxOn = { in: [false, false, false, false], tr: [false, false, false, false] };
    this.taps = [];
    this.pending = new Map();
    this.rstep = null;
    this.onChange = () => {};
  }

  get ctx() { return this.engine.ctx; }
  get hasLoops() { return !!this.status?.tracks.some((t) => t.len > 0 || t.state === 'rec'); }
  get bpm() { return this.status?.clock0 != null ? this.status.bpm : this.s.bpm; }

  save() {
    localStorage.setItem(KEY, JSON.stringify(this.s));
  }

  /** Build the audio graph. Must be called from a tap (it starts audio and asks for the microphone). */
  async ensure() {
    if (this.ready) return;
    if (this.starting) return this.starting;
    this.starting = (async () => {
      const ctx = this.engine.ensure();
      await ctx.audioWorklet.addModule(new URL('./station-worklet.js', import.meta.url));
      await ctx.audioWorklet.addModule(new URL('./fx-worklet.js', import.meta.url));
      const graph = this.engine.graph;
      this.env = { bpm: this.s.bpm, impulse: graph.reverb.buffer, clock: null };
      this.node = new AudioWorkletNode(ctx, 'bf-station', {
        numberOfInputs: 1, numberOfOutputs: 2, outputChannelCount: [2, 2], channelCount: 2, channelCountMode: 'explicit',
      });
      this.node.port.onmessage = (e) => this.message(e.data);
      this.inGain = ctx.createGain();
      this.inFx = new FxChain(ctx, this.env);
      this.trFx = new FxChain(ctx, this.env, { allowBeat: true, onBeat: () => this.sendBeat() });
      this.monitor = ctx.createGain();
      this.rhythmOut = ctx.createGain();
      this.out = ctx.createGain();
      this.inGain.connect(this.inFx.input);
      this.inFx.output.connect(this.node);
      this.inFx.output.connect(this.monitor).connect(this.out);
      this.node.connect(this.out, 0);
      this.node.connect(this.trFx.input, 1);
      this.trFx.output.connect(this.out);
      this.rhythmOut.connect(this.out);
      // Straight to the limiter (not the master bus), so "app sound" never records the loops.
      this.out.connect(graph.limiter);
      for (const [name, chain] of [['in', this.inFx], ['tr', this.trFx]]) {
        this.s.fx[name].forEach((f, i) => {
          if (!chain.types().some((x) => x.id === f.type)) f.type = 'lpf';
          chain.slots[i].v = f.v;
          chain.slots[i].sub = f.sub;
          chain.setType(i, f.type);
        });
      }
      this.inGain.gain.value = this.s.inGain;
      this.monitor.gain.value = this.s.monitor ? 1 : 0;
      this.rhythmOut.gain.value = this.s.rhythm.vol;
      this.s.tracks.forEach((t, i) => { for (const [key, value] of Object.entries(t)) this.post({ t: 'set', i, key, value }); });
      for (const key of ['recAction', 'quantize', 'autoRec', 'autoSens', 'bounce']) this.post({ t: 'global', key, value: this.s[key] });
      this.ready = true;
      this.timer = setInterval(() => this.tick(), 25);
      await this.setSource(this.s.source);
      if (this.s.rhythm.on) this.setRhythm({ on: true });
      this.onChange();
    })();
    return this.starting;
  }

  post(m, transfer) { this.node?.port.postMessage(m, transfer || []); }

  message(m) {
    if (m.t === 'status') {
      const prev = this.status;
      this.status = m;
      this.offset = m.ctxFrame - m.frame;
      const clock = m.clock0 == null ? null : { frame0: m.clock0 + this.offset, beat: m.measure / 4 };
      const bpm = this.bpm;
      if (bpm !== this.env.bpm || clock?.frame0 !== this.env.clock?.frame0 || clock?.beat !== this.env.clock?.beat) {
        this.env.bpm = bpm;
        this.env.clock = clock;
        this.inFx.retime();
        this.trFx.retime();
      }
      if (!prev || prev.clock0 !== m.clock0 || prev.tracks.some((t, i) => t.state !== m.tracks[i].state || t.alt !== m.tracks[i].alt || t.len !== m.tracks[i].len || t.stopping !== m.tracks[i].stopping)) this.onChange();
    } else if (m.t === 'dump' || m.t === 'cal') {
      const key = m.t === 'dump' ? m.id : 'cal';
      this.pending.get(key)?.(m);
      this.pending.delete(key);
    }
  }

  // ---- input ----

  async setSource(source) {
    this.s.source = source;
    this.save();
    if (!this.ready) return;
    const master = this.engine.graph.master;
    if (this.tapped) { master.disconnect(this.inGain); this.tapped = false; }
    this.mic?.disconnect();
    if (source === 'app') {
      master.connect(this.inGain);
      this.tapped = true;
    } else {
      try {
        this.stream ||= await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        this.mic ||= this.ctx.createMediaStreamSource(this.stream);
        this.mic.connect(this.inGain);
        this.micError = null;
      } catch (err) {
        this.micError = err?.name || 'error';
      }
    }
    this.sendLatency();
    this.onChange();
  }

  /** Let go of the microphone (turns the system's recording indicator off). */
  releaseMic() {
    this.mic?.disconnect();
    this.mic = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  setInGain(v) { this.s.inGain = v; this.inGain?.gain.setTargetAtTime(v, this.ctx.currentTime, 0.02); this.save(); }
  setMonitor(on) { this.s.monitor = on; this.monitor?.gain.setTargetAtTime(on ? 1 : 0, this.ctx.currentTime, 0.02); this.save(); this.onChange(); }

  /** Round-trip delay (ms) the loop engine compensates for, and the part of it that is input only. */
  latency() {
    const ctx = this.ctx;
    if (!ctx || this.s.source === 'app') return { total: 0, input: 0 };
    const out = ((ctx.outputLatency || 0) + (ctx.baseLatency || 0)) * 1000;
    const guessIn = (this.stream?.getAudioTracks()[0]?.getSettings?.().latency || 0.01) * 1000;
    const total = Math.max(0, (this.s.latAuto ?? out + guessIn) + this.s.latTrim);
    return { total, input: Math.max(0, Math.min(total, total - out)) };
  }

  sendLatency() {
    if (!this.ready) return;
    const { total, input } = this.latency();
    const f = (ms) => Math.round((ms / 1000) * this.ctx.sampleRate);
    this.post({ t: 'global', key: 'lat', value: f(total) });
    this.post({ t: 'global', key: 'latFree', value: f(input) });
  }

  /** Play clicks and time them coming back through the microphone. Resolves to ms, or null if nothing was heard. */
  calibrate() {
    return new Promise((resolve) => {
      this.pending.set('cal', (m) => {
        const ms = m.frames == null ? null : (m.frames / this.ctx.sampleRate) * 1000;
        if (ms != null) { this.s.latAuto = Math.round(ms * 10) / 10; this.save(); this.sendLatency(); }
        resolve(ms);
      });
      this.post({ t: 'cal' });
    });
  }

  // ---- the buttons ----

  press(i) { this.post({ t: 'press', i }); }
  stop(i) { this.post({ t: 'stop', i }); }
  clear(i) { this.post({ t: 'clear', i }); }
  undo(i) { this.post({ t: 'undo', i }); }
  all() { this.post({ t: 'all' }); }

  setTrack(i, key, value) {
    this.s.tracks[i][key] = value;
    this.post({ t: 'set', i, key, value });
    this.save();
    this.onChange();
  }

  setGlobal(key, value) {
    this.s[key] = value;
    if (key === 'latTrim' || key === 'latAuto') this.sendLatency();
    else if (key === 'calSkip') { /* only stored */ }
    else this.post({ t: 'global', key, value });
    this.save();
    this.onChange();
  }

  // ---- effects ----

  chain(name) { return name === 'in' ? this.inFx : this.trFx; }

  setFx(name, i, patch) {
    const f = this.s.fx[name][i];
    const chain = this.chain(name);
    if (patch.type != null && patch.type !== f.type) {
      f.type = patch.type;
      f.v = fxType(f.type).def;
      f.sub = 0;
      chain.slots[i].v = f.v;
      chain.slots[i].sub = 0;
      chain.setType(i, f.type);
    }
    if (patch.v != null) { f.v = patch.v; chain.setValue(i, f.v); }
    if (patch.sub != null) { f.sub = patch.sub; chain.setSub(i, f.sub); }
    if (patch.moment != null) f.moment = patch.moment;
    if (patch.on != null) { this.fxOn[name][i] = patch.on; chain.setOn(i, patch.on); }
    this.save();
    this.onChange();
  }

  sendBeat() {
    const b = this.trFx?.beat();
    this.post({ t: 'bfx', type: b ? b.type : null, v: b ? b.v : 0.5, sub: b ? b.sub : 0 });
  }

  // ---- tempo and rhythm ----

  setBpm(bpm) {
    if (this.hasLoops) return; // the loops are the tempo now
    this.s.bpm = Math.min(300, Math.max(40, Math.round(bpm * 10) / 10));
    this.save();
    if (this.s.rhythm.on) this.post({ t: 'clock', bpm: this.s.bpm });
    this.onChange();
  }

  tap() {
    const now = performance.now();
    this.taps = this.taps.filter((t) => now - t < 2500).slice(-5);
    this.taps.push(now);
    if (this.taps.length >= 2) this.setBpm(60000 / ((now - this.taps[0]) / (this.taps.length - 1)));
  }

  setRhythm(patch) {
    const r = this.s.rhythm;
    Object.assign(r, patch);
    if (patch.vol != null) this.rhythmOut?.gain.setTargetAtTime(r.vol, this.ctx.currentTime, 0.02);
    if (patch.on != null && this.ready) {
      this.post({ t: 'global', key: 'holdClock', value: r.on });
      if (r.on) this.post({ t: 'clock', bpm: this.s.bpm }); // ignored when loops already set the tempo
      else this.post({ t: 'unclock' });
      this.rstep = null;
    }
    this.save();
    this.onChange();
  }

  frameTime(frame) { return (frame + this.offset) / this.ctx.sampleRate; }

  /** Schedule the rhythm guide a little ahead, on the loop engine's own clock. */
  tick() {
    const st = this.status;
    const r = this.s.rhythm;
    if (!st || !r.on || st.clock0 == null) { this.rstep = null; return; }
    const ctx = this.ctx;
    const def = RHYTHMS[r.pat] || RHYTHMS[0];
    const stepLen = st.measure / (def.double ? 32 : 16);
    const now = ctx.currentTime;
    if (this.rclock !== st.clock0 || this.rstep == null) {
      this.rclock = st.clock0;
      this.rstep = Math.max(0, Math.ceil((st.frame + 0.02 * ctx.sampleRate - st.clock0) / stepLen));
    }
    for (;;) {
      const t = this.frameTime(st.clock0 + this.rstep * stepLen);
      if (t > now + 0.15) break;
      if (t >= now) {
        for (const [pitch, row] of Object.entries(def.rows)) {
          const v = row[this.rstep % 16];
          if (v) drumHit(ctx, this.rhythmOut, this.engine.graph.noise, +pitch, v * 0.8, t);
        }
      }
      this.rstep++;
    }
  }

  /** Where we are in the bar: { beat: 0..3, bar } or null when there is no tempo yet. */
  beatNow() {
    const st = this.status;
    if (!st || st.clock0 == null || !this.ctx) return null;
    const f = this.ctx.currentTime * this.ctx.sampleRate - this.offset - st.clock0;
    if (f < 0) return null;
    const b = Math.floor(f / (st.measure / 4));
    return { beat: b % 4, bar: Math.floor(b / 4) };
  }

  // ---- memories and export ----

  dump() {
    return new Promise((resolve) => {
      const id = Math.random().toString(36).slice(2);
      this.pending.set(id, resolve);
      this.post({ t: 'dump', id });
    });
  }

  async saveMemory(n) {
    const d = await this.dump();
    await storage.putAudio(`station-mem-${n}`, { bpm: d.bpm, measure: d.measure, loopLen: d.loopLen, sr: d.sr, tracks: d.tracks, saved: Date.now(), fx: this.s.fx });
    const list = this.memoryList();
    list[n] = { saved: Date.now(), bpm: Math.round(d.bpm), tracks: d.tracks.filter(Boolean).length };
    localStorage.setItem(`${KEY}.mem`, JSON.stringify(list));
  }

  memoryList() {
    try { return JSON.parse(localStorage.getItem(`${KEY}.mem`) || '[]'); } catch { return []; }
  }

  /** Returns false when the memory is empty or was recorded at another sample rate. */
  async loadMemory(n) {
    const d = await storage.getAudio(`station-mem-${n}`);
    if (!d || d.sr !== this.ctx.sampleRate) return false;
    d.tracks.forEach((t, i) => { if (t?.settings) this.s.tracks[i] = { ...TRACK_DEFAULTS, ...t.settings }; });
    if (d.fx) {
      for (const name of ['in', 'tr']) d.fx[name].forEach((f, i) => { this.setFx(name, i, { on: false }); this.setFx(name, i, { type: f.type }); this.setFx(name, i, { v: f.v, sub: f.sub, moment: f.moment }); });
    }
    this.save();
    this.post({ t: 'load', data: { bpm: d.bpm, measure: d.measure, loopLen: d.loopLen, tracks: d.tracks } });
    return true;
  }
}
