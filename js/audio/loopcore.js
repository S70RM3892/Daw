// The loop station's engine: five loop tracks that record, play and overdub sample-accurately.
// Pure DSP with no Web Audio dependencies, so it runs inside an AudioWorklet and in unit tests.
//
// Behaviour follows hardware loop stations (BOSS RC-505mkII manuals were the reference):
//  - One button per track cycles record -> play -> overdub (or record -> overdub -> play).
//  - The first loop is as long as you make it; its length sets the tempo and the bar length.
//  - Later loops lock to that grid: they start on a bar (quantize) and their length snaps to bars.
//  - Loops remember the phase they were recorded at, so they always rejoin in time.

export const NTRACK = 5;
export const XF = 128; // frames of fade used to avoid clicks
export const DIVS = [4, 2, 1, 0.5, 0.25, 0.125, 0.0625]; // beat-effect lengths, in beats
const MAX_SECONDS = 600;

// BEAT SCATTER patterns: for each of 8 steps, [step to play instead, reversed?]
const SCATTER = [
  [[0, 0], [0, 0], [2, 0], [2, 1], [4, 0], [4, 0], [2, 0], [7, 1]],
  [[0, 0], [1, 0], [0, 0], [1, 0], [4, 0], [4, 1], [4, 0], [4, 1]],
  [[0, 0], [0, 1], [2, 0], [0, 0], [0, 1], [5, 0], [6, 0], [6, 0]],
  [[0, 0], [0, 0], [0, 0], [3, 1], [4, 0], [4, 0], [6, 1], [6, 1]],
];

const mod = (a, n) => ((a % n) + n) % n;

function newTrack() {
  return {
    buf: null, cap: 0, len: 0, origin: 0, pos: 0, written: 0,
    state: 'empty', // empty | wait | rec | play | dub | stop
    // settings
    level: 1, pan: 0, fx: false, reverse: false, oneShot: false, speed: 1,
    startMode: 'immediate', stopMode: 'immediate', dubMode: 'overdub', measure: 'free',
    // playback gain ramp
    g: 0, gTarget: 0, gStep: 1 / XF, stopping: null,
    // recording
    recStart: null, recEnd: null, after: 'play', auto: false, endFade: false, tailEnd: 0, tailOrigin: 0,
    dubG: 0, dubOff: null,
    alt: null, altKind: null, // the other side of undo / redo
    // beat effects and click-free jumps
    rlat: 0,
    lastRp: 0, xfN: 0, xfPos: 0, lag: 0, spd: 1, bx: null,
    peak: 0,
  };
}

export class LoopCore {
  constructor(sampleRate) {
    this.sr = sampleRate;
    this.frame = 0;
    this.tracks = Array.from({ length: NTRACK }, newTrack);
    this.bpm = 120;
    this.clock0 = null; // frame of a bar line; null while no tempo grid exists yet
    this.measure = 0; // frames per bar (may be fractional)
    this.loopLen = 0; // length of the first loop, used by MEASURE: AUTO
    this.holdClock = false; // the rhythm is running, keep the grid even with no loops
    this.recAction = 'play'; // what follows a first recording: 'play' or 'dub'
    this.quantize = 'measure'; // 'measure': recording starts on a bar line; 'off': immediately
    this.autoRec = false;
    this.autoSens = 0.05;
    this.bounce = false; // also record the other tracks
    this.lat = 0; // frames the input arrives late (speaker -> microphone round trip)
    // The first loop is played to nothing you hear, so only the input half of the delay applies.
    this.latFree = null; // frames; null = same as lat
    this.bfx = { type: null, v: 0.5, sub: 0 }; // active beat effect for tracks with FX on
    this.inPeak = 0;
    this.oL = new Float32Array(NTRACK);
    this.oR = new Float32Array(NTRACK);
  }

  get beat() { return this.clock0 == null ? this.sr * 0.5 : this.measure / 4; }

  // ---- buttons ----

  /** The main track button. */
  press(i) {
    const t = this.tracks[i];
    switch (t.state) {
      case 'empty': return this.startRec(t);
      case 'wait': return this.cancelRec(t);
      case 'rec': return this.endRec(t, this.recAction === 'dub' && !t.reverse && !t.oneShot ? 'dub' : 'play');
      case 'play':
        if (t.stopping) { t.stopping = null; t.gTarget = 1; return; } // changed your mind: keep playing
        if (t.oneShot) { t.pos = t.reverse ? t.len - 1 : 0; return; } // retrigger
        if (t.reverse || t.speed !== 1) return; // overdubbing needs normal playback
        return this.beginDub(t);
      case 'dub': return this.endDub(t);
      case 'stop': return this.startPlay(t);
    }
  }

  /** The track's stop button. */
  stop(i, immediate = false) {
    const t = this.tracks[i];
    if (t.state === 'wait') return this.cancelRec(t);
    if (t.state === 'rec') return this.endRec(t, 'stop');
    if (t.state === 'dub') this.endDub(t);
    if (t.state !== 'play') return;
    const mode = immediate || t.stopping ? 'immediate' : t.stopMode; // a second press stops at once
    t.stopping = mode;
    if (mode === 'loop') return;
    t.gStep = 1 / (mode === 'fade' ? Math.max(XF, Math.round(this.clock0 == null ? this.sr : this.measure)) : XF);
    t.gTarget = 0;
    if (t.g === 0) { t.state = 'stop'; t.stopping = null; } // not audible yet: nothing to fade
  }

  clear(i) {
    this.tracks[i] = Object.assign(newTrack(), this.settingsOf(this.tracks[i]));
    if (this.tracks.every((t) => t.len === 0 && t.state === 'empty')) {
      this.loopLen = 0;
      if (!this.holdClock) this.clock0 = null;
    }
  }

  settingsOf(t) {
    const { level, pan, fx, reverse, oneShot, speed, startMode, stopMode, dubMode, measure } = t;
    return { level, pan, fx, reverse, oneShot, speed, startMode, stopMode, dubMode, measure };
  }

  /** Undo the last recording / overdub on a track, or redo it. */
  undo(i) {
    const t = this.tracks[i];
    if (!t.alt || t.state === 'rec' || t.state === 'wait') return;
    if (t.state === 'dub') this.endDub(t);
    const cur = { buf: t.buf, cap: t.cap, len: t.len, origin: t.origin };
    Object.assign(t, t.alt);
    t.alt = cur;
    t.altKind = t.altKind === 'undo' ? 'redo' : 'undo';
    t.tailEnd = 0;
    t.dubG = 0;
    if (t.len === 0) { t.state = 'empty'; t.g = t.gTarget = 0; return; }
    if (t.state === 'empty') this.startPlay(t); // the phrase is back: let it play
    else if (t.state === 'play') { t.pos = this.syncPos(t); }
  }

  /** ALL START / STOP. */
  allToggle() {
    const busy = this.tracks.some((t) => ['play', 'dub', 'rec', 'wait'].includes(t.state));
    if (busy) {
      this.tracks.forEach((t, i) => this.stop(i, true));
      return;
    }
    // Everything restarts from the top, together.
    let any = false;
    for (const t of this.tracks) {
      if (t.state !== 'stop' || t.len === 0) continue;
      t.origin = this.frame;
      this.startPlay(t);
      any = true;
    }
    if (any && this.clock0 != null) this.clock0 = this.frame;
  }

  set(i, key, value) {
    const t = this.tracks[i];
    if (!(key in this.settingsOf(t))) return;
    t[key] = value;
    if ((key === 'reverse' || key === 'speed' || key === 'oneShot') && t.state === 'dub') this.endDub(t);
    if ((key === 'reverse' || key === 'speed') && t.state === 'play' && !t.reverse && t.speed === 1) t.pos = this.syncPos(t);
  }

  setBeatFx(type, v = 0.5, sub = 0) {
    this.bfx = { type, v, sub };
    for (const t of this.tracks) t.bx = null;
  }

  /** Start a tempo grid before any loop exists (rhythm on). Ignored once loops define it. */
  setClock(frame, bpm) {
    if (this.tracks.some((t) => t.len > 0 || t.state === 'rec')) return;
    this.bpm = bpm;
    this.measure = (240 / bpm) * this.sr;
    this.clock0 = frame;
    this.loopLen = 0;
  }

  clearClock() {
    if (this.tracks.some((t) => t.len > 0 || t.state === 'rec' || t.state === 'wait')) return;
    this.clock0 = null;
  }

  // ---- recording ----

  startRec(t) {
    t.alt = { buf: null, cap: 0, len: 0, origin: 0 }; // undo -> empty track
    t.altKind = 'undo';
    t.buf = null;
    t.cap = 0;
    t.len = 0;
    t.written = 0;
    t.auto = false;
    if (this.autoRec) { t.state = 'wait'; t.auto = true; t.recStart = null; return; }
    if (this.clock0 != null && this.frame < this.clock0) { t.state = 'wait'; t.recStart = this.clock0; return; } // grid starts shortly
    if (this.clock0 != null && this.quantize === 'measure' && this.frame > this.clock0) {
      const bars = (this.frame - this.clock0) / this.measure;
      const prev = Math.round(this.clock0 + Math.floor(bars) * this.measure);
      // Pressed a hair late: count it as on the bar. Otherwise wait for the next bar line.
      if (this.frame - prev < 0.06 * this.sr) return this.beginRec(t, prev);
      t.state = 'wait';
      t.recStart = Math.round(this.clock0 + Math.ceil(bars) * this.measure);
      return;
    }
    this.beginRec(t, this.frame);
  }

  beginRec(t, start) {
    t.state = 'rec';
    t.origin = start;
    t.recStart = null;
    t.recEnd = null;
    t.g = t.gTarget = 0;
    t.rlat = this.clock0 == null && this.latFree != null ? this.latFree : this.lat;
    this.grow(t, this.sr * 30);
    if (this.clock0 != null) {
      // A set number of bars ends the recording by itself.
      if (typeof t.measure === 'number') t.recEnd = start + Math.round(t.measure * this.measure);
      else if (t.measure === 'auto' && this.loopLen) t.recEnd = start + this.loopLen;
      t.after = this.recAction === 'dub' && !t.reverse && !t.oneShot ? 'dub' : 'play';
    }
  }

  cancelRec(t) {
    t.state = 'empty';
    t.alt = null;
    t.altKind = null;
    t.recStart = null;
  }

  endRec(t, after) {
    const now = this.frame;
    const raw = now - t.origin;
    if (raw < 0.1 * this.sr && this.clock0 == null) return; // ignore a bounce of the finger
    if (this.clock0 == null) {
      // First loop: its length is the loop, and it decides the tempo.
      // Assume a whole number of bars (1, 2, 4, ...) that puts the tempo between 80 and 160.
      let bars = 1;
      const bpmFor = (b) => (240 * b * this.sr) / raw;
      while (bpmFor(bars) < 80) bars *= 2;
      while (bpmFor(bars) >= 160) bars /= 2;
      this.measure = raw / bars;
      this.bpm = bpmFor(bars);
      this.clock0 = t.origin;
      return this.finalize(t, raw, after);
    }
    let target;
    if (t.recEnd != null) target = t.recEnd - t.origin;
    else target = Math.round(Math.max(1, Math.round(raw / this.measure)) * this.measure);
    if (t.origin + target > now) { // not there yet: keep recording up to the bar line
      t.recEnd = t.origin + target;
      t.after = after;
      return;
    }
    this.finalize(t, target, after);
  }

  finalize(t, len, after) {
    const now = this.frame;
    const [l, r] = t.buf;
    t.len = len;
    t.recEnd = null;
    t.endFade = t.written <= len;
    if (t.written > len) {
      // Stopped a little after the bar line: what was played past the end belongs to the start.
      for (let i = len; i < t.written; i++) { l[i - len] += l[i]; r[i - len] += r[i]; }
    } else {
      for (let i = Math.max(0, len - XF); i < t.written; i++) { const f = (len - 1 - i) / XF; l[i] *= f; r[i] *= f; }
    }
    t.tailEnd = now + t.rlat; // input that is still on its way through the latency
    t.tailOrigin = t.origin;
    if (!this.loopLen) this.loopLen = len;
    t.dubG = 0;
    t.dubOff = null;
    if (after === 'stop') { t.state = 'stop'; t.g = t.gTarget = 0; return; }
    t.state = 'play';
    t.stopping = null;
    t.pos = this.syncPos(t);
    t.lastRp = t.pos - (t.reverse ? -1 : 1) * t.speed;
    t.xfN = 0;
    t.g = t.gTarget = 1; // the loop continues without a gap
    if (after === 'dub') this.beginDub(t);
  }

  beginDub(t) {
    // Keep the phrase as it is now, so the overdub can be undone.
    t.alt = { buf: [t.buf[0].slice(0, t.len), t.buf[1].slice(0, t.len)], cap: t.len, len: t.len, origin: t.origin };
    t.altKind = 'undo';
    t.state = 'dub';
    t.dubOff = null;
  }

  endDub(t) {
    t.state = 'play';
    t.dubOff = this.frame;
  }

  grow(t, need) {
    if (need <= t.cap) return true;
    const cap = Math.min(MAX_SECONDS * this.sr, Math.max(need, t.cap * 2));
    if (cap <= t.cap) return false;
    const next = [new Float32Array(cap), new Float32Array(cap)];
    if (t.buf) { next[0].set(t.buf[0]); next[1].set(t.buf[1]); }
    t.buf = next;
    t.cap = cap;
    return true;
  }

  // ---- playback ----

  /** Where a loop should be right now so that it is in time with everything else. */
  syncPos(t) {
    if (t.oneShot) return t.reverse ? t.len - 1 : 0;
    const p = mod(this.frame - t.origin, t.len);
    return t.reverse ? t.len - 1 - p : p;
  }

  startPlay(t) {
    if (!t.len) return;
    t.state = 'play';
    t.stopping = null;
    t.pos = this.syncPos(t);
    t.lastRp = t.pos;
    t.xfN = 0;
    t.lag = 0;
    t.spd = 1;
    t.gStep = 1 / (t.startMode === 'fade' ? Math.max(XF, Math.round(this.clock0 == null ? this.sr : this.measure)) : XF);
    t.gTarget = 1;
  }

  /** Read position after the beat effects, for tracks that have FX switched on. */
  readPos(t, rate) {
    const b = this.bfx;
    const vinyl = t.fx && b.type === 'vinyl';
    if (vinyl || t.spd !== 1 || t.lag !== 0) {
      // Turntable brake: the platter slows to a stop; on release it spins back up and catches up.
      const k = vinyl ? 0.00002 + 0.0006 * b.v ** 2 : 0.004;
      t.spd += ((vinyl ? 0 : 1) - t.spd) * k;
      t.lag += (1 - t.spd) * rate;
      if (!vinyl && t.spd > 0.995) { t.spd = 1; t.lag = 0; }
      return t.pos - t.lag;
    }
    if (!t.fx || !b.type) return t.pos;
    const beat = this.beat;
    const div = DIVS[Math.min(DIVS.length - 1, Math.floor(b.v * DIVS.length))];
    if (b.type === 'repeat') {
      if (!t.bx) {
        const S = Math.max(64, Math.round(beat * div));
        const base = Math.floor(t.pos / S) * S;
        t.bx = { S, base, f0: this.frame - Math.floor(t.pos - base) };
      }
      const n = this.frame - t.bx.f0;
      const ph = n % t.bx.S;
      const back = b.sub === 1 || (b.sub === 2 && Math.floor(n / t.bx.S) % 2 === 1);
      return t.bx.base + (back ? t.bx.S - 1 - ph : ph);
    }
    if (b.type === 'scatter') {
      const step = Math.max(32, beat * div * 0.5);
      const win = step * 8;
      const base = Math.floor(t.pos / win) * win;
      const rel = t.pos - base;
      const k = Math.min(7, Math.floor(rel / step));
      const fr = rel - k * step;
      const [src, rev] = SCATTER[b.sub & 3][k];
      return base + src * step + (rev ? step - 1 - fr : fr);
    }
    if (b.type === 'shift') return t.pos + (b.sub === 1 ? -1 : 1) * beat * div;
    return t.pos;
  }

  sample(t, p) {
    const len = t.len;
    p = mod(p, len);
    const i0 = Math.floor(p);
    const fr = p - i0;
    const [l, r] = t.buf;
    if (fr === 0) { this._l = l[i0]; this._r = r[i0]; return; }
    const i1 = i0 + 1 >= len ? 0 : i0 + 1;
    this._l = l[i0] + (l[i1] - l[i0]) * fr;
    this._r = r[i0] + (r[i1] - r[i0]) * fr;
  }

  // ---- the audio loop ----

  /**
   * Process n frames. inL/inR: the input to record (may be null).
   * Tracks are mixed into the dry bus, or into the fx bus when their FX switch is on.
   */
  process(inL, inR, dryL, dryR, fxL, fxR, n) {
    const T = this.tracks;
    const lat = this.lat;
    for (const t of T) {
      if (t.state === 'rec' && !this.grow(t, this.frame - t.origin + n + this.sr)) this.endRec(t, 'play'); // out of room
    }
    for (let k = 0; k < n; k++) {
      const f = this.frame;
      const il = inL ? inL[k] : 0;
      const ir = inR ? inR[k] : 0;
      const ia = Math.max(il < 0 ? -il : il, ir < 0 ? -ir : ir);
      if (ia > this.inPeak) this.inPeak = ia;
      let sumL = 0;
      let sumR = 0;

      for (let i = 0; i < NTRACK; i++) {
        const t = T[i];
        let sl = 0;
        let sr = 0;
        if (t.state === 'wait') {
          if (t.auto ? ia > this.autoSens : f >= t.recStart) this.beginRec(t, t.auto ? f : t.recStart);
        } else if (t.state === 'play' || t.state === 'dub') {
          if (t.g !== t.gTarget) {
            t.g = t.g < t.gTarget ? Math.min(t.gTarget, t.g + t.gStep) : Math.max(t.gTarget, t.g - t.gStep);
            if (t.g === 0 && t.stopping) { t.state = 'stop'; t.stopping = null; }
          }
          if (t.state !== 'stop') {
            const rate = (t.reverse ? -1 : 1) * t.speed;
            const rp = this.readPos(t, rate);
            // A jump in the read position (effects, re-sync) is cross-faded instead of clicking.
            const d = mod(rp - t.lastRp + t.len / 2, t.len) - t.len / 2;
            if (Math.abs(d - rate) > 1.5 + Math.abs(rate)) { t.xfN = XF; t.xfPos = t.lastRp + rate; }
            t.lastRp = rp;
            this.sample(t, rp);
            sl = this._l;
            sr = this._r;
            if (t.xfN > 0) {
              const a = t.xfN / XF;
              this.sample(t, t.xfPos);
              sl = sl * (1 - a) + this._l * a;
              sr = sr * (1 - a) + this._r * a;
              t.xfPos += rate;
              t.xfN--;
            }
            const mute = t.state === 'dub' && t.dubMode === 'replace2' ? 0 : 1;
            sl *= t.g * mute;
            sr *= t.g * mute;
            // advance
            t.pos += rate;
            if (t.pos >= t.len || t.pos < 0) {
              t.pos = mod(t.pos, t.len);
              if (t.oneShot || t.stopping === 'loop') { t.state = 'stop'; t.stopping = null; t.g = t.gTarget = 0; t.pos = 0; }
            }
          }
        }
        this.oL[i] = sl;
        this.oR[i] = sr;
        // fader and pan (equal power around centre)
        const gl = t.level * Math.min(1, 1 - t.pan);
        const gr = t.level * Math.min(1, 1 + t.pan);
        const xl = sl * gl;
        const xr = sr * gr;
        const a = Math.max(xl < 0 ? -xl : xl, xr < 0 ? -xr : xr);
        if (a > t.peak) t.peak = a;
        sumL += xl;
        sumR += xr;
        if (t.fx) { fxL[k] += xl; fxR[k] += xr; } else { dryL[k] += xl; dryR[k] += xr; }
      }

      // ---- writing: recording, the latency tail, overdubbing ----
      for (let i = 0; i < NTRACK; i++) {
        const t = T[i];
        if (t.state !== 'rec' && f >= t.tailEnd && t.dubG === 0 && t.state !== 'dub') continue;
        let wl = il;
        let wr = ir;
        if (this.bounce) {
          const gl = t.level * Math.min(1, 1 - t.pan);
          const gr = t.level * Math.min(1, 1 + t.pan);
          wl += sumL - this.oL[i] * gl;
          wr += sumR - this.oR[i] * gr;
        }
        if (t.state === 'rec') {
          const idx = f - t.origin - t.rlat;
          if (idx >= 0 && idx < t.cap) {
            const fi = idx < XF ? idx / XF : 1;
            t.buf[0][idx] = wl * fi;
            t.buf[1][idx] = wr * fi;
            t.written = idx + 1;
          }
          if (t.recEnd != null && f + 1 >= t.recEnd) { this.frame = f + 1; this.finalize(t, t.recEnd - t.origin, t.after); this.frame = f; }
        } else if (f < t.tailEnd) {
          const idx = f - t.tailOrigin - t.rlat;
          const len = t.len;
          if (idx >= 0 && idx < len) {
            const fi = idx < XF ? idx / XF : 1;
            const fo = t.endFade && idx >= len - XF ? (len - 1 - idx) / XF : 1;
            t.buf[0][idx] = wl * fi * fo;
            t.buf[1][idx] = wr * fi * fo;
          } else if (idx >= len && idx - len < len) {
            t.buf[0][idx - len] += wl;
            t.buf[1][idx - len] += wr;
          }
        } else {
          // Punch in and out with a short ramp. After punching out, keep going for the latency.
          const on = t.state === 'dub' || (t.dubOff != null && f < t.dubOff + lat);
          t.dubG = on ? Math.min(1, t.dubG + 1 / XF) : Math.max(0, t.dubG - 1 / XF);
          if (t.dubG > 0 && t.len > 0) {
            const w = mod(f - t.origin - lat, t.len);
            if (t.dubMode === 'overdub') {
              t.buf[0][w] += wl * t.dubG;
              t.buf[1][w] += wr * t.dubG;
            } else {
              t.buf[0][w] = t.buf[0][w] * (1 - t.dubG) + wl * t.dubG;
              t.buf[1][w] = t.buf[1][w] * (1 - t.dubG) + wr * t.dubG;
            }
          }
        }
      }
      this.frame = f + 1;
    }
  }

  // ---- reporting / storage ----

  status() {
    const s = {
      frame: this.frame, bpm: this.bpm, clock0: this.clock0, measure: this.measure, loopLen: this.loopLen, inPeak: this.inPeak,
      tracks: this.tracks.map((t) => {
        const o = {
          state: t.state, stopping: !!t.stopping, len: t.len, peak: t.peak, alt: t.altKind,
          pos: t.state === 'rec' ? this.frame - t.origin : t.len ? mod(t.lastRp, t.len) : 0,
          recStart: t.recStart, recEnd: t.recEnd, origin: t.origin,
        };
        t.peak = 0;
        return o;
      }),
    };
    this.inPeak = 0;
    return s;
  }

  /** Copy of a track's audio (for saving and exporting). */
  dump(i) {
    const t = this.tracks[i];
    if (!t.len) return null;
    return { len: t.len, l: t.buf[0].slice(0, t.len), r: t.buf[1].slice(0, t.len), settings: this.settingsOf(t) };
  }

  /** Replace everything with saved loops. data: { bpm, measure, loopLen, tracks: [{len,l,r,settings}|null] } */
  load(data) {
    this.tracks = Array.from({ length: NTRACK }, newTrack);
    this.bpm = data.bpm;
    this.measure = data.measure;
    this.loopLen = data.loopLen;
    let any = false;
    data.tracks.forEach((d, i) => {
      const t = this.tracks[i];
      if (d?.settings) Object.assign(t, d.settings);
      if (!d?.len) return;
      t.buf = [d.l, d.r];
      t.cap = t.len = t.written = d.len;
      t.origin = this.frame;
      t.state = 'stop';
      any = true;
    });
    this.clock0 = any || this.holdClock ? this.frame : null;
  }
}

/**
 * Measures how late the input hears the output (speaker -> air -> microphone -> us) by playing
 * a few clicks and timing their arrival. The loop engine shifts recordings by this much.
 */
export class Calibrator {
  constructor(sampleRate) {
    this.sr = sampleRate;
    this.active = false;
  }

  start() {
    this.active = true;
    this.t = 0;
    this.floor = 0;
    this.hits = [];
    this.found = false;
  }

  /** Adds the clicks to outL/outR and listens on inL. Returns null while running, then { frames } (null = heard nothing). */
  process(inL, outL, outR, n) {
    if (!this.active) return null;
    const quiet = Math.round(this.sr * 0.25);
    const period = Math.round(this.sr * 0.5);
    const PINGS = 5;
    for (let k = 0; k < n; k++) {
      const x = inL ? Math.abs(inL[k]) : 0;
      if (this.t < quiet) {
        if (x > this.floor) this.floor = x;
      } else {
        const u = (this.t - quiet) % period;
        if (u === 0) this.found = false;
        if (u < 96) {
          const s = 0.7 * Math.sin((2 * Math.PI * 2500 * u) / this.sr) * (1 - u / 96);
          outL[k] += s;
          outR[k] += s;
        }
        if (!this.found && u < period - 64 && x > Math.max(0.03, this.floor * 4)) { this.found = true; this.hits.push(u); }
        if (this.t >= quiet + period * PINGS) {
          this.active = false;
          const h = this.hits.sort((a, b) => a - b);
          return { frames: h.length >= 3 ? h[h.length >> 1] : null };
        }
      }
      this.t++;
    }
    return null;
  }
}
