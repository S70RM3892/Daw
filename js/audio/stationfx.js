// The loop station's effects: a chain of four switchable slots (A-D), used once for the input
// and once for the loop tracks. Every effect has one knob (0..1), like the hardware.
import { HARMONY, SLICE_STEPS, ROLL_DIVS } from './fxcore.js';
import { DIVS } from './loopcore.js';

const NOTE = { 4: '1/1', 2: '1/2', 1.5: '1/4.', 1: '1/4', 0.75: '1/8.', 0.5: '1/8', 0.25: '1/16', 0.125: '1/32', 0.0625: '1/64' };
const DELAY_DIVS = [0.25, 0.5, 0.75, 1, 1.5, 2];
const pick = (list, v) => list[Math.min(list.length - 1, Math.floor(v * list.length))];
const hz = (f) => (f >= 1000 ? `${(f / 1000).toFixed(1)}kHz` : `${Math.round(f)}Hz`);
const pct = (v) => `${Math.round(v * 100)}%`;

const F = {
  lpf: (v) => 80 * 2 ** (v * 7.6),
  hpf: (v) => 30 * 2 ** (v * 8),
  bpf: (v) => 120 * 2 ** (v * 6.5),
  rate: (v) => 0.1 * 80 ** v,
  ring: (v) => 40 * 50 ** v,
};

/**
 * kind: insert = replaces the sound while on; send = added on top (its tail rings out after
 * switching off); beat = done inside the loop engine (track FX only).
 */
export const FX_TYPES = [
  { id: 'lpf', name: 'LPF', ja: 'ローパス', kind: 'insert', def: 0.45, fmt: (v) => hz(F.lpf(v)) },
  { id: 'hpf', name: 'HPF', ja: 'ハイパス', kind: 'insert', def: 0.5, fmt: (v) => hz(F.hpf(v)) },
  { id: 'bpf', name: 'BPF', ja: 'バンドパス', kind: 'insert', def: 0.5, fmt: (v) => hz(F.bpf(v)) },
  { id: 'iso', name: 'DJ FILTER', ja: 'DJフィルター', kind: 'insert', def: 0.25, fmt: (v) => (Math.abs(v - 0.5) < 0.03 ? 'FLAT' : v < 0.5 ? `LOW ${pct(1 - v * 2)}` : `HIGH ${pct(v * 2 - 1)}`) },
  { id: 'phaser', name: 'PHASER', ja: 'フェイザー', kind: 'insert', def: 0.3, fmt: (v) => `${F.rate(v).toFixed(1)}Hz` },
  { id: 'flanger', name: 'FLANGER', ja: 'フランジャー', kind: 'insert', def: 0.25, fmt: (v) => `${F.rate(v).toFixed(1)}Hz` },
  { id: 'chorus', name: 'CHORUS', ja: 'コーラス', kind: 'send', def: 0.6, fmt: pct },
  { id: 'slicer', name: 'SLICER', ja: 'スライサー', kind: 'insert', worklet: true, def: 0.55, fmt: (v) => `×${pick(SLICE_STEPS, v)}` },
  { id: 'pan', name: 'AUTO PAN', ja: 'オートパン', kind: 'insert', def: 0.4, fmt: (v) => `${F.rate(v).toFixed(1)}Hz` },
  { id: 'ring', name: 'RING MOD', ja: 'リングモジュレーター', kind: 'insert', def: 0.5, fmt: (v) => hz(F.ring(v)) },
  { id: 'dist', name: 'DIST', ja: 'ディストーション', kind: 'insert', def: 0.5, fmt: pct },
  { id: 'lofi', name: 'LO-FI', ja: 'ローファイ', kind: 'insert', worklet: true, def: 0.5, fmt: pct },
  { id: 'radio', name: 'RADIO', ja: 'ラジオ', kind: 'insert', def: 0.5, fmt: pct },
  { id: 'pitch', name: 'PITCH', ja: 'ピッチ', kind: 'insert', worklet: true, def: 0.8, fmt: (v) => { const s = Math.round((v * 2 - 1) * 12); return `${s > 0 ? '+' : ''}${s}`; } },
  { id: 'octave', name: 'OCTAVE', ja: 'オクターブ下', kind: 'insert', worklet: true, def: 0.6, fmt: pct },
  { id: 'harmony', name: 'HARMONY', ja: 'ハーモニー', kind: 'insert', worklet: true, def: 0.8, fmt: (v) => { const s = pick(HARMONY, v); return `${s > 0 ? '+' : ''}${s}`; } },
  { id: 'robot', name: 'ROBOT', ja: 'ロボット', kind: 'insert', worklet: true, def: 0.35, fmt: (v) => hz(60 * 2 ** (v * 3)) },
  { id: 'delay', name: 'DELAY', ja: 'ディレイ', kind: 'send', def: 0.55, fmt: (v) => NOTE[pick(DELAY_DIVS, v)] },
  { id: 'tape', name: 'TAPE ECHO', ja: 'テープエコー', kind: 'send', def: 0.45, fmt: (v) => `${Math.round(60 + v * 540)}ms` },
  { id: 'pingpong', name: 'PAN DELAY', ja: 'パンディレイ', kind: 'send', def: 0.55, fmt: (v) => NOTE[pick(DELAY_DIVS, v)] },
  { id: 'reverb', name: 'REVERB', ja: 'リバーブ', kind: 'send', def: 0.5, fmt: pct },
  { id: 'roll', name: 'ROLL', ja: 'ロール', kind: 'insert', worklet: true, def: 0.5, fmt: (v) => NOTE[pick(ROLL_DIVS, v)] },
  { id: 'repeat', name: 'BEAT REPEAT', ja: 'ビートリピート', kind: 'beat', def: 0.5, fmt: (v) => NOTE[pick(DIVS, v)], subs: ['FORWARD', 'REWIND', 'MIX'] },
  { id: 'scatter', name: 'BEAT SCATTER', ja: 'ビートスキャッター', kind: 'beat', def: 0.4, fmt: (v) => NOTE[pick(DIVS, v)], subs: ['P1', 'P2', 'P3', 'P4'] },
  { id: 'shift', name: 'BEAT SHIFT', ja: 'ビートシフト', kind: 'beat', def: 0.3, fmt: (v) => NOTE[pick(DIVS, v)], subs: ['FUTURE', 'PAST'] },
  { id: 'vinyl', name: 'VINYL FLICK', ja: 'レコードストップ', kind: 'beat', def: 0.5, fmt: pct },
];
export const fxType = (id) => FX_TYPES.find((x) => x.id === id) || FX_TYPES[0];

let tanhCurve;
function shaper(ctx) {
  if (!tanhCurve) {
    tanhCurve = new Float32Array(2049);
    for (let i = 0; i < 2049; i++) tanhCurve[i] = Math.tanh((i / 1024 - 1) * 3);
  }
  const w = ctx.createWaveShaper();
  w.curve = tanhCurve;
  w.oversample = '2x';
  return w;
}

/** Each builder returns { input, output, set(v, env), stop? }. env: { bpm, impulse, clock }. */
const BUILD = {
  lpf: (ctx) => filter(ctx, 'lowpass', 4, F.lpf),
  hpf: (ctx) => filter(ctx, 'highpass', 4, F.hpf),
  bpf: (ctx) => filter(ctx, 'bandpass', 2.5, F.bpf),
  iso(ctx) {
    const lp = ctx.createBiquadFilter();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    lp.connect(hp);
    return {
      input: lp, output: hp,
      set(v) {
        tgt(ctx, lp.frequency, v < 0.5 ? 150 * 130 ** (v * 2) : 20000);
        tgt(ctx, hp.frequency, v > 0.5 ? 20 * 250 ** (v * 2 - 1) : 20);
      },
    };
  },
  phaser(ctx) {
    const input = ctx.createGain();
    const output = ctx.createGain();
    output.gain.value = 0.7;
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    depth.gain.value = 700;
    lfo.connect(depth);
    let node = input;
    const stages = [];
    for (let i = 0; i < 4; i++) {
      const ap = ctx.createBiquadFilter();
      ap.type = 'allpass';
      ap.frequency.value = 1000;
      ap.Q.value = 0.6;
      depth.connect(ap.frequency);
      node.connect(ap);
      node = ap;
      stages.push(ap);
    }
    const fb = ctx.createGain();
    fb.gain.value = 0.55;
    node.connect(fb).connect(stages[0]);
    node.connect(output);
    input.connect(output);
    lfo.start();
    return { input, output, set: (v) => tgt(ctx, lfo.frequency, F.rate(v)), stop: () => lfo.stop() };
  },
  flanger(ctx) {
    const input = ctx.createGain();
    const output = ctx.createGain();
    output.gain.value = 0.7;
    const d = ctx.createDelay(0.05);
    d.delayTime.value = 0.004;
    const lfo = ctx.createOscillator();
    const depth = ctx.createGain();
    depth.gain.value = 0.003;
    lfo.connect(depth).connect(d.delayTime);
    const fb = ctx.createGain();
    fb.gain.value = 0.72;
    input.connect(d).connect(output);
    d.connect(fb).connect(d);
    input.connect(output);
    lfo.start();
    return { input, output, set: (v) => tgt(ctx, lfo.frequency, F.rate(v) * 0.6), stop: () => lfo.stop() };
  },
  chorus(ctx) {
    const input = ctx.createGain();
    const output = ctx.createGain();
    const lfos = [[0.013, 0.61, -0.8], [0.019, 0.83, 0.8], [0.016, 1.1, 0]].map(([base, rate, side]) => {
      const d = ctx.createDelay(0.05);
      d.delayTime.value = base;
      const lfo = ctx.createOscillator();
      lfo.frequency.value = rate;
      const depth = ctx.createGain();
      depth.gain.value = 0.0035;
      lfo.connect(depth).connect(d.delayTime);
      lfo.start();
      const p = ctx.createStereoPanner();
      p.pan.value = side;
      input.connect(d).connect(p).connect(output);
      return lfo;
    });
    return { input, output, set: (v) => tgt(ctx, output.gain, v * 1.1), stop: () => lfos.forEach((l) => l.stop()) };
  },
  pan(ctx) {
    const p = ctx.createStereoPanner();
    const lfo = ctx.createOscillator();
    lfo.connect(p.pan);
    lfo.start();
    return { input: p, output: p, set: (v) => tgt(ctx, lfo.frequency, F.rate(v)), stop: () => lfo.stop() };
  },
  ring(ctx) {
    const g = ctx.createGain();
    g.gain.value = 0;
    const osc = ctx.createOscillator();
    osc.connect(g.gain);
    osc.start();
    return { input: g, output: g, set: (v) => tgt(ctx, osc.frequency, F.ring(v)), stop: () => osc.stop() };
  },
  dist(ctx) {
    const pre = ctx.createGain();
    const post = ctx.createGain();
    pre.connect(shaper(ctx)).connect(post);
    return { input: pre, output: post, set(v) { tgt(ctx, pre.gain, 1 + v * v * 40); tgt(ctx, post.gain, 0.75 - v * 0.3); } };
  },
  radio(ctx) {
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 600;
    hp.Q.value = 1.2;
    const lp = ctx.createBiquadFilter();
    lp.frequency.value = 2600;
    lp.Q.value = 1.2;
    const pre = ctx.createGain();
    const post = ctx.createGain();
    hp.connect(lp).connect(pre).connect(shaper(ctx)).connect(post);
    return { input: hp, output: post, set(v) { tgt(ctx, pre.gain, 1.5 + v * 14); tgt(ctx, post.gain, 0.8 - v * 0.3); } };
  },
  delay(ctx) {
    const input = ctx.createGain();
    const d = ctx.createDelay(3);
    const fb = ctx.createGain();
    fb.gain.value = 0.45;
    const output = ctx.createGain();
    output.gain.value = 0.65;
    input.connect(d).connect(output);
    d.connect(fb).connect(d);
    return { input, output, set: (v, env) => tgt(ctx, d.delayTime, Math.min(2.9, (60 / env.bpm) * pick(DELAY_DIVS, v)), 0.03) };
  },
  tape(ctx) {
    const input = ctx.createGain();
    const d = ctx.createDelay(1);
    const tone = ctx.createBiquadFilter();
    tone.frequency.value = 2400;
    const fb = ctx.createGain();
    fb.gain.value = 0.58;
    const output = ctx.createGain();
    output.gain.value = 0.7;
    const wow = ctx.createOscillator();
    wow.frequency.value = 0.6;
    const depth = ctx.createGain();
    depth.gain.value = 0.0012;
    wow.connect(depth).connect(d.delayTime);
    wow.start();
    input.connect(d).connect(tone).connect(output);
    tone.connect(fb).connect(d);
    // The slow glide is deliberate: turning the knob bends the pitch of the echoes, like tape.
    return { input, output, set: (v) => tgt(ctx, d.delayTime, 0.06 + v * 0.54, 0.25), stop: () => wow.stop() };
  },
  pingpong(ctx) {
    const input = ctx.createGain();
    const output = ctx.createGain();
    output.gain.value = 0.7;
    const a = ctx.createDelay(3);
    const b = ctx.createDelay(3);
    const fa = ctx.createGain();
    const fb = ctx.createGain();
    fa.gain.value = 0.6;
    fb.gain.value = 0.6;
    const pa = ctx.createStereoPanner();
    const pb = ctx.createStereoPanner();
    pa.pan.value = -0.9;
    pb.pan.value = 0.9;
    input.connect(a);
    a.connect(pa).connect(output);
    a.connect(fa).connect(b);
    b.connect(pb).connect(output);
    b.connect(fb).connect(a);
    return {
      input, output,
      set(v, env) { const t = Math.min(2.9, (60 / env.bpm) * pick(DELAY_DIVS, v)); tgt(ctx, a.delayTime, t, 0.03); tgt(ctx, b.delayTime, t, 0.03); },
    };
  },
  reverb(ctx, env) {
    const c = ctx.createConvolver();
    c.buffer = env.impulse;
    const output = ctx.createGain();
    c.connect(output);
    return { input: c, output, set: (v) => tgt(ctx, output.gain, v * 1.6) };
  },
};

function tgt(ctx, param, value, tc = 0.02) { param.setTargetAtTime(value, ctx.currentTime, tc); }

function filter(ctx, type, q, map) {
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.Q.value = q;
  return { input: f, output: f, set: (v) => tgt(ctx, f.frequency, Math.min(ctx.sampleRate * 0.45, map(v))) };
}

function workletFx(ctx, type) {
  const node = new AudioWorkletNode(ctx, 'bf-fx', {
    numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', processorOptions: { type },
  });
  return {
    input: node, output: node,
    set(v, env) {
      const c = env.clock;
      node.port.postMessage({ v, frame0: c ? c.frame0 : 0, beat: c ? c.beat : (60 / env.bpm) * ctx.sampleRate });
    },
    on: (on) => node.port.postMessage({ on }),
  };
}

function passThrough(ctx) {
  const g = ctx.createGain();
  return { input: g, output: g, set() {} };
}

export class FxChain {
  /** allowBeat: this chain may hold the loop-engine effects; onBeat is called when they change. */
  constructor(ctx, env, { allowBeat = false, onBeat = () => {} } = {}) {
    this.ctx = ctx;
    this.env = env;
    this.allowBeat = allowBeat;
    this.onBeat = onBeat;
    this.input = ctx.createGain();
    this.output = ctx.createGain();
    this.stamp = 0;
    let node = this.input;
    this.slots = Array.from({ length: 4 }, () => {
      const s = { in: ctx.createGain(), dry: ctx.createGain(), send: ctx.createGain(), out: ctx.createGain(), fx: null, type: null, on: false, v: 0.5, sub: 0, at: 0 };
      s.send.gain.value = 0;
      s.in.connect(s.dry).connect(s.out);
      node.connect(s.in);
      node = s.out;
      return s;
    });
    node.connect(this.output);
  }

  types() { return FX_TYPES.filter((x) => this.allowBeat || x.kind !== 'beat'); }

  setType(i, id) {
    const s = this.slots[i];
    const def = fxType(id);
    if (s.fx) {
      s.send.disconnect();
      s.fx.output.disconnect();
      s.fx.stop?.();
    }
    s.type = def.id;
    s.fx = def.kind === 'beat' ? passThrough(this.ctx) : def.worklet ? workletFx(this.ctx, def.id) : BUILD[def.id](this.ctx, this.env);
    if (def.kind !== 'beat') {
      s.in.connect(s.send).connect(s.fx.input);
      s.fx.output.connect(s.out);
    }
    s.fx.set(s.v, this.env);
    this.apply(i);
  }

  setValue(i, v) {
    const s = this.slots[i];
    s.v = v;
    s.fx?.set(v, this.env);
    if (fxType(s.type).kind === 'beat' && s.on) this.onBeat();
  }

  setSub(i, sub) {
    this.slots[i].sub = sub;
    if (this.slots[i].on) this.onBeat();
  }

  setOn(i, on) {
    const s = this.slots[i];
    if (s.on === on) return;
    s.on = on;
    s.at = ++this.stamp;
    this.apply(i);
  }

  apply(i) {
    const s = this.slots[i];
    const kind = fxType(s.type).kind;
    const t = this.ctx.currentTime;
    s.send.gain.setTargetAtTime(s.on && kind !== 'beat' ? 1 : 0, t, 0.006);
    s.dry.gain.setTargetAtTime(s.on && kind === 'insert' ? 0 : 1, t, 0.006);
    s.fx?.on?.(s.on);
    this.onBeat();
  }

  /** The loop-engine effect that is switched on (the most recent one wins), or null. */
  beat() {
    let best = null;
    for (const s of this.slots) if (s.on && fxType(s.type).kind === 'beat' && (!best || s.at > best.at)) best = s;
    return best && { type: best.type, v: best.v, sub: best.sub };
  }

  /** Tempo or bar position changed: let the synced effects follow. */
  retime() {
    for (const s of this.slots) s.fx?.set(s.v, this.env);
  }
}
