// Realtime transport. Timing follows the "two clocks" pattern: a coarse JS timer wakes up
// every 25 ms and schedules everything in the next ~120 ms against AudioContext.currentTime,
// which is sample accurate. See https://web.dev/articles/audio-scheduling
import { Graph } from './graph.js';
import { eventsInWindow, audioClipsAt, projectEnd } from '../model.js';
import { encodeWav } from './wav.js';
import { SoundFont } from './sf2.js';

const SOUNDFONT_URL = 'assets/GeneralUser-GS.sf2';

const TICK_MS = 25;
const LOOKAHEAD = 0.12;
const RENDER_RATE = 48000;

export class Engine {
  constructor(store) {
    this.store = store;
    this.ctx = null;
    this.graph = null;
    this.buffers = new Map(); // bufferId -> AudioBuffer
    this.peaks = new Map(); // bufferId -> { data: Float32Array, perSec }
    this.playing = false;
    this.position = 0; // beat where playback (re)starts
    this.metronome = false;
    this.voices = new Set();
    this.sources = new Set();
    this.live = new Map();
    this.segments = [];
    this.onState = () => {};
    this.sf = null;
    this.sfLoading = null;
  }

  /** Fetch and parse the GM sample bank (about 30 MB) the first time it is needed. */
  loadSoundFont() {
    this.sfLoading ||= fetch(SOUNDFONT_URL)
      .then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.arrayBuffer(); })
      .then((ab) => {
        this.sf = new SoundFont(ab);
        if (this.graph) this.graph.sf = this.sf;
        return this.sf;
      })
      .catch((err) => { this.sfLoading = null; throw err; });
    return this.sfLoading;
  }

  get project() {
    return this.store.project;
  }

  /** Create / resume the AudioContext. Must be called from a user gesture the first time. */
  ensure() {
    if (!this.ctx) {
      this.ctx = new AudioContext({ latencyHint: 'interactive' });
      this.graph = new Graph(this.ctx, { live: true });
      this.graph.sf = this.sf;
      this.graph.sync(this.project);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  sync() {
    if (!this.graph) return;
    this.graph.sync(this.project);
    if (this.playing && this.anchor.bpm !== this.project.bpm) {
      const now = this.ctx.currentTime;
      this.anchor = { time: now, beat: this.currentBeat(), bpm: this.project.bpm };
      this.segments = [this.anchor];
    }
  }

  async decode(arrayBuffer) {
    const ctx = new OfflineAudioContext(2, 1, RENDER_RATE);
    return ctx.decodeAudioData(arrayBuffer);
  }

  addBuffer(id, buffer) {
    this.buffers.set(id, buffer);
    const perSec = 200;
    const step = Math.floor(buffer.sampleRate / perSec);
    const n = Math.ceil(buffer.length / step);
    const data = new Float32Array(n);
    for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
      const d = buffer.getChannelData(ch);
      for (let i = 0; i < n; i++) {
        let m = data[i];
        const end = Math.min(d.length, (i + 1) * step);
        for (let j = i * step; j < end; j++) {
          const v = d[j] < 0 ? -d[j] : d[j];
          if (v > m) m = v;
        }
        data[i] = m;
      }
    }
    this.peaks.set(id, { data, perSec });
  }

  // ---- transport ----

  beatToTime(beat) {
    return this.anchor.time + ((beat - this.anchor.beat) * 60) / this.anchor.bpm;
  }

  currentBeat() {
    if (!this.playing) return this.position;
    const now = this.ctx.currentTime;
    let seg = this.segments[0];
    for (const s of this.segments) if (s.time <= now) seg = s;
    while (this.segments.length > 1 && this.segments[1].time <= now) this.segments.shift();
    return Math.max(seg.beat, seg.beat + ((now - seg.time) * seg.bpm) / 60);
  }

  play() {
    if (this.playing) return;
    const ctx = this.ensure();
    const t0 = ctx.currentTime + 0.06;
    this.anchor = { time: t0, beat: this.position, bpm: this.project.bpm };
    this.segments = [this.anchor];
    this.cursor = this.position;
    this.playing = true;
    this.startAudioAt(this.position, t0);
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.tick();
    this.onState();
  }

  stop() {
    if (!this.playing) return;
    clearInterval(this.timer);
    this.playing = false;
    const now = this.ctx.currentTime;
    for (const v of this.voices) v.kill(now);
    this.voices.clear();
    this.stopSourcesAt(now);
    this.onState();
  }

  toggle() {
    if (this.playing) this.stop();
    else this.play();
  }

  seek(beat) {
    const was = this.playing;
    if (was) this.stop();
    this.position = Math.max(0, beat);
    if (was) this.play();
    else this.onState();
  }

  tick() {
    const p = this.project;
    const now = this.ctx.currentTime;
    // Background tabs throttle timers to ~1 s, so look much further ahead there.
    const horizon = now + (document.hidden ? 1.5 : LOOKAHEAD);
    for (const v of this.voices) if (v.endTime < now) this.voices.delete(v);

    for (let guard = 0; guard < 256; guard++) {
      const endBeat = this.anchor.beat + ((horizon - this.anchor.time) * this.anchor.bpm) / 60;
      const looping = p.loop.on && p.loop.end > p.loop.start && this.cursor < p.loop.end;
      const limit = looping ? Math.min(endBeat, p.loop.end) : endBeat;
      if (limit > this.cursor) {
        this.scheduleWindow(this.cursor, limit);
        this.cursor = limit;
      }
      if (!(looping && endBeat >= p.loop.end)) break;
      const t = this.beatToTime(p.loop.end);
      this.anchor = { time: t, beat: p.loop.start, bpm: p.bpm };
      this.segments.push(this.anchor);
      this.cursor = p.loop.start;
      this.stopSourcesAt(t);
      this.startAudioAt(p.loop.start, t);
    }
  }

  scheduleWindow(a, b) {
    const spb = 60 / this.anchor.bpm;
    for (const ev of eventsInWindow(this.project, a, b)) {
      const time = this.beatToTime(ev.beat);
      if (ev.kind === 'audio') {
        this.startClip(ev.trackId, ev.clip, time, 0);
      } else {
        const v = this.graph.noteOn(ev.trackId, ev.pitch, ev.vel, time, ev.length * spb);
        if (v) this.voices.add(v);
      }
    }
    if (this.metronome) {
      for (let k = Math.ceil(a - 1e-9); k < b - 1e-9; k++) this.graph.click(this.beatToTime(k), k % 4 === 0);
    }
  }

  startAudioAt(beat, time) {
    for (const { trackId, clip } of audioClipsAt(this.project, beat)) {
      this.startClip(trackId, clip, time, ((beat - clip.start) * 60) / this.project.bpm);
    }
  }

  startClip(trackId, clip, when, skip) {
    const dur = (clip.length * 60) / this.project.bpm - skip;
    const src = this.graph.playBuffer(trackId, this.buffers.get(clip.bufferId), when, (clip.offset || 0) + skip, dur);
    if (!src) return;
    this.sources.add(src);
    src.onended = () => this.sources.delete(src);
  }

  stopSourcesAt(t) {
    for (const s of this.sources) {
      try { s.stop(t); } catch { /* already stopped */ }
    }
  }

  // ---- live input (computer keyboard / MIDI / editor preview) ----

  liveOn(trackId, pitch, vel = 0.8) {
    const ctx = this.ensure();
    const key = `${trackId}:${pitch}`;
    this.live.get(key)?.release(ctx.currentTime);
    const v = this.graph.noteOn(trackId, pitch, vel, ctx.currentTime);
    if (v) this.live.set(key, v);
  }

  liveOff(trackId, pitch) {
    const key = `${trackId}:${pitch}`;
    const v = this.live.get(key);
    if (!v) return;
    v.release(this.ctx.currentTime);
    this.live.delete(key);
  }

  /** Short audition note used by the editors. */
  preview(trackId, pitch, vel = 0.8) {
    const ctx = this.ensure();
    this.graph.noteOn(trackId, pitch, vel, ctx.currentTime, 0.2);
  }

  /** Peak level 0..1 of a track (or the master when id is null). */
  level(id) {
    const an = id == null ? this.graph?.analyser : this.graph?.tracks.get(id)?.analyser;
    if (!an) return 0;
    const buf = (this._lv ||= new Float32Array(1024)).subarray(0, an.fftSize);
    an.getFloatTimeDomainData(buf);
    let m = 0;
    for (let i = 0; i < buf.length; i++) {
      const v = buf[i] < 0 ? -buf[i] : buf[i];
      if (v > m) m = v;
    }
    return m;
  }
}

/**
 * Render the whole song offline. Returns an AudioBuffer.
 *
 * Voices are created a few seconds ahead of the render position instead of all up front:
 * every node that exists costs CPU for the whole render, so scheduling a full song at once
 * makes long projects take many minutes. Browsers without OfflineAudioContext.suspend()
 * fall back to scheduling everything (slower, same result).
 */
export async function renderProject(project, buffers, sf = null, sampleRate = RENDER_RATE) {
  const end = projectEnd(project);
  if (end <= 0) throw new Error('empty');
  const spb = 60 / project.bpm;
  const total = end * spb + 2.5;
  const ctx = new OfflineAudioContext(2, Math.ceil(total * sampleRate), sampleRate);
  const graph = new Graph(ctx);
  graph.sf = sf;
  graph.sync(project);

  let cursor = 0;
  const scheduleUntil = (seconds) => {
    const to = Math.min(end, seconds / spb);
    if (to <= cursor) return;
    for (const ev of eventsInWindow(project, cursor, to)) {
      const time = ev.beat * spb;
      if (ev.kind === 'audio') graph.playBuffer(ev.trackId, buffers.get(ev.clip.bufferId), time, ev.clip.offset || 0, ev.clip.length * spb);
      else graph.noteOn(ev.trackId, ev.pitch, ev.vel, time, ev.length * spb);
    }
    cursor = to;
  };

  const STEP = 2; // seconds per scheduling window; always stay one window ahead
  if (typeof ctx.suspend === 'function') {
    scheduleUntil(2 * STEP);
    for (let t = STEP; t < total - 0.01; t += STEP) {
      ctx.suspend(t).then(() => {
        scheduleUntil(t + 2 * STEP);
        ctx.resume();
      });
    }
  } else {
    scheduleUntil(Infinity);
  }
  return ctx.startRendering();
}

export function audioBufferToWav(buffer) {
  const chans = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) chans.push(buffer.getChannelData(c));
  return encodeWav(chans, buffer.sampleRate);
}
