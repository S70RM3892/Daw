// Loop station. A handful of slots, each holding one audio loop a whole number of bars long.
// Every loop starts recording on a bar line and is exactly N bars long, so all slots stay in
// time with each other (and with the song, if it was playing when the first loop was started).
//
// The looper has its own clock and its own output (straight into the master limiter), so
// "app sound" recordings pick up the keys, pads and song but never the loops themselves.
import { encodeWav } from './wav.js';

export const SLOTS = 6;
const FADE = 0.004; // seconds of fade at the loop seam, to avoid clicks

export class Looper {
  constructor(engine) {
    this.engine = engine;
    this.slots = Array.from({ length: SLOTS }, () => ({ state: 'empty', buffer: null, prev: null, len: 0, start: 0, volume: 0.8, src: null, gain: null }));
    this.source = 'mic'; // 'mic' | 'app'
    this.bars = 2;
    this.click = true;
    this.origin = null; // AudioContext time of bar 1 of the looper clock; null = clock stopped
    this.bpm = 120;
    this.rec = null; // the one recording in progress
    this.onChange = () => {};
  }

  get ctx() { return this.engine.ctx; }
  get bar() { return 240 / this.bpm; }

  /** Create the recorder node and connect the chosen input. Needs a user gesture the first time. */
  async ensure() {
    const ctx = this.engine.ensure();
    if (!this.node) {
      await ctx.audioWorklet.addModule(new URL('./rec-worklet.js', import.meta.url));
      this.node = new AudioWorkletNode(ctx, 'bf-recorder', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 2, channelCountMode: 'explicit' });
      this.node.port.onmessage = (e) => this.onBlock(e.data);
      // Keep the node pulled by the audio graph (silently).
      const sink = ctx.createGain();
      sink.gain.value = 0;
      this.node.connect(sink).connect(ctx.destination);
      this.out = ctx.createGain();
      this.out.connect(this.engine.graph.limiter);
    }
    if (this.wired !== this.source) {
      if (this.source === 'mic') {
        this.stream ||= await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        this.mic ||= ctx.createMediaStreamSource(this.stream);
        if (this.wired === 'app') this.engine.graph.master.disconnect(this.node);
        this.mic.connect(this.node);
      } else {
        this.mic?.disconnect();
        this.engine.graph.master.connect(this.node);
      }
      this.wired = this.source;
    }
  }

  /** Stop using the microphone (turns the system's recording indicator off). */
  releaseMic() {
    if (this.wired === 'mic') this.wired = null;
    this.mic?.disconnect();
    this.mic = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  // ---- clock ----

  startClock() {
    const { engine, ctx } = this;
    const now = ctx.currentTime;
    this.bpm = engine.project.bpm;
    if (engine.playing) {
      // Line up with the song: bar 1 of the looper = the next bar line of the transport.
      let beat = Math.ceil(engine.currentBeat() / 4) * 4;
      if (engine.beatToTime(beat) - now < 0.15) beat += 4;
      this.origin = engine.beatToTime(beat);
      this.countIn = 0;
    } else {
      this.origin = now + 0.12;
      this.countIn = 1; // one bar of clicks before the first recording
    }
    this.clickCursor = 0;
    this.timer = setInterval(() => this.tick(), 40);
  }

  stopClock() {
    clearInterval(this.timer);
    this.origin = null;
  }

  tick() {
    const now = this.ctx.currentTime;
    const spb = 60 / this.bpm;
    const until = Math.floor((now + 0.2 - this.origin) / spb);
    for (; this.clickCursor <= until; this.clickCursor++) {
      const t = this.origin + this.clickCursor * spb;
      // Always click through a count-in; otherwise only when the click is switched on.
      const counting = this.rec && this.rec.fresh && t < this.rec.t0 - 0.01;
      if (t >= now && (this.click || counting)) this.engine.graph.click(t, this.clickCursor % 4 === 0);
    }
    const r = this.rec;
    if (r && r.slot.state === 'armed' && now >= r.t0) { r.slot.state = 'recording'; this.onChange(); }
  }

  /** Bar position inside the looper clock, for display. */
  beatInBar() {
    if (this.origin == null) return -1;
    const b = ((this.ctx.currentTime - this.origin) * this.bpm) / 60;
    return b < 0 ? -1 : Math.floor(b) % 4;
  }

  // ---- recording ----

  /** Record a new loop into an empty slot, or overdub onto one that has a loop. */
  async record(i) {
    if (this.rec) return;
    await this.ensure();
    const slot = this.slots[i];
    const ctx = this.ctx;
    const overdub = !!slot.buffer;
    const fresh = this.origin == null;
    if (fresh) this.startClock();
    const now = ctx.currentTime + 0.06;
    let t0;
    let len;
    if (overdub) {
      len = slot.len;
      t0 = slot.start + Math.ceil((now - slot.start) / len) * len; // next time this loop comes round
      if (slot.state !== 'playing') this.play(i);
    } else {
      len = this.bars * this.bar;
      t0 = fresh ? this.origin + this.countIn * this.bar : this.origin + Math.ceil((now - this.origin) / this.bar) * this.bar;
    }
    // The microphone hears things late by the output + input delay; shift the cut to compensate.
    const lat = this.source === 'mic'
      ? (ctx.outputLatency || 0) + (ctx.baseLatency || 0) + (this.stream.getAudioTracks()[0]?.getSettings?.().latency || 0)
      : 0;
    this.rec = { slot, i, t0, len, lat, overdub, fresh, blocks: [], was: slot.state };
    slot.state = 'armed';
    this.onChange();
  }

  cancel() {
    const r = this.rec;
    if (!r) return;
    this.rec = null;
    r.slot.state = r.overdub ? (r.slot.src ? 'playing' : 'stopped') : 'empty';
    this.idleCheck();
    this.onChange();
  }

  onBlock(block) {
    const r = this.rec;
    if (!r) return;
    const sr = this.ctx.sampleRate;
    const first = Math.round((r.t0 + r.lat) * sr);
    const n = Math.round(r.len * sr);
    if (block.frame + block.l.length > first) r.blocks.push(block);
    if (block.frame + block.l.length >= first + n) this.finish(r, first, n);
  }

  finish(r, first, n) {
    const ctx = this.ctx;
    const sr = ctx.sampleRate;
    const data = [new Float32Array(n), new Float32Array(n)];
    for (const b of r.blocks) {
      const from = Math.max(0, first - b.frame);
      const to = Math.min(b.l.length, first + n - b.frame);
      if (to <= from) continue;
      data[0].set(b.l.subarray(from, to), b.frame + from - first);
      data[1].set(b.r.subarray(from, to), b.frame + from - first);
    }
    const fade = Math.min(Math.floor(FADE * sr), n >> 1);
    for (const d of data) for (let k = 0; k < fade; k++) { d[k] *= k / fade; d[n - 1 - k] *= k / fade; }

    const slot = r.slot;
    if (r.overdub) {
      slot.prev = slot.buffer;
      for (let ch = 0; ch < 2; ch++) { const old = slot.buffer.getChannelData(ch); for (let k = 0; k < n && k < old.length; k++) data[ch][k] += old[k]; }
    } else {
      slot.prev = null;
      slot.len = r.len;
      slot.start = r.t0;
    }
    const buf = ctx.createBuffer(2, n, sr);
    buf.copyToChannel(data[0], 0);
    buf.copyToChannel(data[1], 1);
    slot.buffer = buf;
    this.rec = null;
    this.play(r.i);
  }

  // ---- playback ----

  play(i) {
    const slot = this.slots[i];
    if (!slot.buffer) return;
    const ctx = this.ctx;
    this.silence(slot);
    slot.gain = ctx.createGain();
    slot.gain.gain.value = slot.volume * slot.volume * 1.5;
    slot.gain.connect(this.out);
    const src = ctx.createBufferSource();
    src.buffer = slot.buffer;
    src.loop = true;
    src.connect(slot.gain);
    const at = ctx.currentTime + 0.02;
    const phase = (((at - slot.start) % slot.len) + slot.len) % slot.len; // join in time, not from the top
    src.start(at, phase);
    slot.src = src;
    slot.state = 'playing';
    this.onChange();
  }

  silence(slot) {
    if (!slot.src) return;
    const t = this.ctx.currentTime;
    slot.gain.gain.setTargetAtTime(0, t, 0.008);
    slot.src.stop(t + 0.06);
    slot.src = null;
  }

  stop(i) {
    const slot = this.slots[i];
    if (!slot.buffer) return;
    this.silence(slot);
    slot.state = 'stopped';
    this.onChange();
  }

  /** The big button: record when empty, cancel while recording, otherwise play / stop. */
  tap(i) {
    const slot = this.slots[i];
    if (this.rec?.slot === slot) return this.cancel();
    if (slot.state === 'empty') return this.record(i);
    if (slot.state === 'playing') return this.stop(i);
    return this.play(i);
  }

  setVolume(i, v) {
    const slot = this.slots[i];
    slot.volume = v;
    if (slot.src) slot.gain.gain.setTargetAtTime(v * v * 1.5, this.ctx.currentTime, 0.02);
  }

  /** Take back the last overdub. */
  undo(i) {
    const slot = this.slots[i];
    if (!slot.prev || this.rec?.slot === slot) return;
    slot.buffer = slot.prev;
    slot.prev = null;
    if (slot.state === 'playing') this.play(i);
    else this.onChange();
  }

  clear(i) {
    const slot = this.slots[i];
    if (this.rec?.slot === slot) this.rec = null;
    this.silence(slot);
    Object.assign(slot, { state: 'empty', buffer: null, prev: null, len: 0 });
    this.idleCheck();
    this.onChange();
  }

  stopAll() { this.slots.forEach((s, i) => { if (s.state === 'playing') this.stop(i); }); }
  playAll() { this.slots.forEach((s, i) => { if (s.state === 'stopped') this.play(i); }); }

  /** With nothing recorded and nothing pending the clock stops, so the next loop sets a new tempo. */
  idleCheck() {
    if (this.origin != null && !this.rec && this.slots.every((s) => !s.buffer)) this.stopClock();
  }

  /** 0..1 position of slot i inside its loop (or inside the recording), -1 when idle. */
  progress(i) {
    const slot = this.slots[i];
    if (!this.ctx) return -1;
    const now = this.ctx.currentTime;
    if (this.rec?.slot === slot && !(this.rec.overdub && now < this.rec.t0)) {
      return now < this.rec.t0 ? 0 : Math.min(1, (now - this.rec.t0) / this.rec.len);
    }
    if (slot.state !== 'playing' || !slot.len) return -1;
    return ((((now - slot.start) % slot.len) + slot.len) % slot.len) / slot.len;
  }

  /** Seconds until the armed recording starts (for the count-down), or 0. */
  countdown() {
    const r = this.rec;
    return r && r.slot.state === 'armed' ? Math.max(0, r.t0 - this.ctx.currentTime) : 0;
  }

  /** The loop in slot i as WAV bytes. */
  wav(i) {
    const b = this.slots[i].buffer;
    return b ? encodeWav([b.getChannelData(0), b.getChannelData(1)], b.sampleRate) : null;
  }
}
