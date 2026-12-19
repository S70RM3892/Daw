// Minimal SoundFont 2 sample player built on plain Web Audio nodes, so GM instruments run
// through the same per-track mixer graph (and the same offline export) as everything else.
//
// Supported: preset/instrument zones with key & velocity ranges, global zones, sample tuning,
// loops, volume envelope, attenuation, pan, static low-pass filter with velocity tracking.
// Not supported: modulators, LFOs, modulation envelope, chorus/reverb sends, exclusive classes.

const GEN = {
  startOffs: 0, endOffs: 1, startLoopOffs: 2, endLoopOffs: 3, startCoarse: 4, filterFc: 8, filterQ: 9,
  endCoarse: 12, pan: 17, delayVol: 33, attackVol: 34, holdVol: 35, decayVol: 36, sustainVol: 37, releaseVol: 38,
  instrument: 41, keyRange: 43, velRange: 44, startLoopCoarse: 45, keynum: 46, velocity: 47, attenuation: 48,
  endLoopCoarse: 50, coarseTune: 51, fineTune: 52, sampleID: 53, sampleModes: 54, scaleTuning: 56,
  exclusiveClass: 57, rootKey: 58,
};
const DEFAULTS = {
  [GEN.filterFc]: 13500, [GEN.delayVol]: -12000, [GEN.attackVol]: -12000, [GEN.holdVol]: -12000,
  [GEN.decayVol]: -12000, [GEN.releaseVol]: -12000, [GEN.scaleTuning]: 100, [GEN.rootKey]: -1,
  [GEN.keynum]: -1, [GEN.velocity]: -1,
};
// Generators that only make sense at instrument level (a preset zone must not add to them).
const INST_ONLY = new Set([0, 1, 2, 3, 4, 12, 45, 46, 47, 50, 54, 57, 58]);

const tc2sec = (tc) => 2 ** (tc / 1200);

export class SoundFont {
  constructor(arrayBuffer) {
    this.view = new DataView(arrayBuffer);
    this.buffers = new Map();
    this.parse(arrayBuffer);
  }

  parse(ab) {
    const v = this.view;
    const tag = (o) => String.fromCharCode(v.getUint8(o), v.getUint8(o + 1), v.getUint8(o + 2), v.getUint8(o + 3));
    if (tag(0) !== 'RIFF' || tag(8) !== 'sfbk') throw new Error('Not a SoundFont file');
    const chunks = {};
    const walk = (start, end) => {
      for (let o = start; o + 8 <= end;) {
        const id = tag(o);
        const size = v.getUint32(o + 4, true);
        if (id === 'LIST') walk(o + 12, o + 8 + size);
        else chunks[id] = { off: o + 8, size };
        o += 8 + size + (size & 1);
      }
    };
    walk(12, v.byteLength);
    for (const id of ['smpl', 'phdr', 'pbag', 'pgen', 'inst', 'ibag', 'igen', 'shdr']) {
      if (!chunks[id]) throw new Error(`SoundFont is missing the ${id} chunk`);
    }
    this.pcm = new Int16Array(ab, chunks.smpl.off, chunks.smpl.size >> 1);

    const name = (o) => {
      let s = '';
      for (let i = 0; i < 20; i++) {
        const c = v.getUint8(o + i);
        if (!c) break;
        s += String.fromCharCode(c);
      }
      return s.trim();
    };
    const records = (c, size, read) => {
      const out = [];
      for (let o = c.off; o + size <= c.off + c.size; o += size) out.push(read(o));
      return out;
    };
    const bags = (c) => records(c, 4, (o) => v.getUint16(o, true));
    const gens = (c) => records(c, 4, (o) => ({ op: v.getUint16(o, true), val: v.getInt16(o + 2, true), lo: v.getUint8(o + 2), hi: v.getUint8(o + 3) }));

    const phdr = records(chunks.phdr, 38, (o) => ({ name: name(o), program: v.getUint16(o + 20, true), bank: v.getUint16(o + 22, true), bag: v.getUint16(o + 24, true) }));
    const inst = records(chunks.inst, 22, (o) => ({ name: name(o), bag: v.getUint16(o + 20, true) }));
    this.samples = records(chunks.shdr, 46, (o) => ({
      start: v.getUint32(o + 20, true), end: v.getUint32(o + 24, true), loopStart: v.getUint32(o + 28, true), loopEnd: v.getUint32(o + 32, true),
      rate: v.getUint32(o + 36, true), pitch: v.getUint8(o + 40), correction: v.getInt8(o + 41),
    }));

    // Turn a header's bag range into zones: [{ gens: Map, keyLo, keyHi, velLo, velHi, link }] plus the global zone.
    const zonesOf = (headers, i, bagList, genList, linkOp) => {
      const zones = [];
      let global = new Map();
      for (let b = headers[i].bag; b < headers[i + 1].bag; b++) {
        const z = { gens: new Map(), keyLo: 0, keyHi: 127, velLo: 0, velHi: 127, link: -1 };
        for (let g = bagList[b]; g < bagList[b + 1]; g++) {
          const gen = genList[g];
          if (gen.op === GEN.keyRange) { z.keyLo = gen.lo; z.keyHi = gen.hi; }
          else if (gen.op === GEN.velRange) { z.velLo = gen.lo; z.velHi = gen.hi; }
          else if (gen.op === linkOp) z.link = gen.val & 0xffff;
          else z.gens.set(gen.op, gen.val);
        }
        if (z.link < 0) { if (b === headers[i].bag) global = z.gens; }
        else zones.push(z);
      }
      return { zones, global };
    };
    const pbag = bags(chunks.pbag);
    const pgen = gens(chunks.pgen);
    const ibag = bags(chunks.ibag);
    const igen = gens(chunks.igen);

    this.instruments = [];
    for (let i = 0; i < inst.length - 1; i++) this.instruments.push(zonesOf(inst, i, ibag, igen, GEN.sampleID));
    this.presets = new Map();
    for (let i = 0; i < phdr.length - 1; i++) {
      const p = zonesOf(phdr, i, pbag, pgen, GEN.instrument);
      this.presets.set(`${phdr[i].bank}:${phdr[i].program}`, { name: phdr[i].name, bank: phdr[i].bank, program: phdr[i].program, ...p });
    }
  }

  /** Names of the melodic presets (bank 0), indexed by GM program number. */
  programNames() {
    const out = [];
    for (let i = 0; i < 128; i++) out.push(this.presets.get(`0:${i}`)?.name ?? `Program ${i + 1}`);
    return out;
  }

  /** AudioBuffers are not tied to a context, so one cache serves realtime and offline rendering. */
  buffer(id) {
    let buf = this.buffers.get(id);
    if (!buf) {
      const s = this.samples[id];
      const len = Math.max(1, s.end - s.start);
      buf = new AudioBuffer({ length: len, sampleRate: Math.min(96000, Math.max(8000, s.rate)), numberOfChannels: 1 });
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = this.pcm[s.start + i] / 32768;
      this.buffers.set(id, buf);
    }
    return buf;
  }

  /**
   * Start a note. key: MIDI note, vel: 0..1. Returns { release(t), kill(t), endTime } or null
   * if the preset has no sample for that key.
   */
  noteOn(ctx, dest, bank, program, key, vel, t0) {
    const preset = this.presets.get(`${bank}:${program}`) || this.presets.get(`${bank}:0`) || this.presets.get('0:0');
    if (!preset) return null;
    const v127 = Math.max(1, Math.round(vel * 127));
    const out = ctx.createGain();
    out.gain.value = 0.6 * vel * vel; // concave velocity curve, close to the SF2 default
    out.connect(dest);
    const parts = [];

    for (const pz of preset.zones) {
      if (key < pz.keyLo || key > pz.keyHi || v127 < pz.velLo || v127 > pz.velHi) continue;
      const instrument = this.instruments[pz.link];
      if (!instrument) continue;
      for (const iz of instrument.zones) {
        if (key < iz.keyLo || key > iz.keyHi || v127 < iz.velLo || v127 > iz.velHi) continue;
        const s = this.samples[iz.link];
        if (!s || s.end <= s.start) continue;
        const g = (op) => {
          const base = iz.gens.get(op) ?? instrument.global.get(op) ?? DEFAULTS[op] ?? 0;
          return INST_ONLY.has(op) ? base : base + (pz.gens.get(op) ?? preset.global.get(op) ?? 0);
        };
        parts.push(this.startZone(ctx, out, s, iz.link, g, key, vel, t0));
      }
    }
    if (!parts.length) { out.disconnect(); return null; }

    let pending = parts.length;
    for (const p of parts) p.src.onended = () => { if (--pending === 0) out.disconnect(); };
    const voice = {
      endTime: Math.max(...parts.map((p) => p.naturalEnd)),
      released: false,
      release(t) {
        if (voice.released) return;
        voice.released = true;
        voice.endTime = Math.max(...parts.map((p) => p.release(t)));
      },
      kill(t) {
        voice.released = true;
        out.gain.cancelScheduledValues(t);
        out.gain.setTargetAtTime(0, t, 0.006);
        for (const p of parts) p.src.stop(t + 0.06);
        voice.endTime = t + 0.06;
      },
    };
    return voice;
  }

  startZone(ctx, out, s, sampleId, g, key, vel, t0) {
    const buf = this.buffer(sampleId);
    const rate = buf.sampleRate;
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const root = g(GEN.rootKey) >= 0 ? g(GEN.rootKey) : s.pitch > 127 ? 60 : s.pitch;
    const playKey = g(GEN.keynum) >= 0 ? g(GEN.keynum) : key;
    const cents = (playKey - root) * g(GEN.scaleTuning) + g(GEN.coarseTune) * 100 + g(GEN.fineTune) + s.correction;
    const speed = 2 ** (cents / 1200);
    src.playbackRate.value = speed;

    const startOff = Math.max(0, g(GEN.startOffs) + g(GEN.startCoarse) * 32768);
    const looping = (g(GEN.sampleModes) & 1) === 1;
    if (looping) {
      const ls = s.loopStart - s.start + g(GEN.startLoopOffs) + g(GEN.startLoopCoarse) * 32768;
      const le = s.loopEnd - s.start + g(GEN.endLoopOffs) + g(GEN.endLoopCoarse) * 32768;
      if (le > ls + 2 && le <= buf.length) {
        src.loop = true;
        src.loopStart = ls / rate;
        src.loopEnd = le / rate;
      }
    }

    // volume envelope
    const delay = g(GEN.delayVol) <= -11000 ? 0 : tc2sec(g(GEN.delayVol));
    const A = Math.max(0.002, tc2sec(g(GEN.attackVol)));
    const H = g(GEN.holdVol) <= -11000 ? 0 : tc2sec(g(GEN.holdVol));
    const D = Math.min(30, Math.max(0.005, tc2sec(g(GEN.decayVol))));
    const R = Math.min(8, Math.max(0.02, tc2sec(g(GEN.releaseVol))));
    const sus = 10 ** (-Math.min(1440, Math.max(0, g(GEN.sustainVol))) / 200);
    const peak = 10 ** ((-0.4 * Math.max(0, g(GEN.attenuation))) / 200);
    const tA = t0 + delay;
    const tH = tA + A;
    const tD = tH + H;
    const dTc = D / 6.9; // SF2 decay is the time to fall ~100 dB; this reaches -60 dB in D

    const env = ctx.createGain();
    env.gain.value = 0;
    env.gain.setValueAtTime(0, t0);
    if (delay > 0) env.gain.setValueAtTime(0, tA);
    env.gain.linearRampToValueAtTime(peak, tH);
    if (H > 0) env.gain.setValueAtTime(peak, tD);
    env.gain.setTargetAtTime(peak * sus, tD, dTc);
    const levelAt = (t) => {
      if (t <= tA) return 0;
      if (t < tH) return (peak * (t - tA)) / A;
      if (t <= tD) return peak;
      return peak * (sus + (1 - sus) * Math.exp(-(t - tD) / dTc));
    };

    let node = src;
    const fc = 8.176 * 2 ** ((g(GEN.filterFc) - 2400 * (1 - vel)) / 1200);
    if (fc < 16000) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = Math.max(60, fc);
      f.Q.value = Math.min(24, Math.max(0, g(GEN.filterQ)) / 10) - 3;
      node.connect(f);
      node = f;
    }
    node.connect(env);
    const pan = g(GEN.pan);
    if (pan) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, pan / 500));
      env.connect(p).connect(out);
    } else {
      env.connect(out);
    }

    src.start(t0, startOff / rate);
    const naturalEnd = src.loop ? Infinity : t0 + (buf.length - startOff) / rate / speed + 0.05;
    return {
      src,
      naturalEnd,
      release(t) {
        t = Math.max(t, t0 + 0.005);
        if (t >= naturalEnd) return naturalEnd;
        const level = levelAt(t);
        env.gain.cancelScheduledValues(t);
        if (t < tH && t > tA) env.gain.linearRampToValueAtTime(level, t);
        else env.gain.setValueAtTime(level, t);
        env.gain.setTargetAtTime(0, t, R / 6.9);
        const end = Math.min(naturalEnd, t + R + 0.05);
        src.stop(end);
        return end;
      },
    };
  }
}

// General MIDI instrument families, 8 programs each.
export const GM_FAMILIES = ['Piano', 'Chromatic Percussion', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble', 'Brass', 'Reed', 'Pipe', 'Synth Lead', 'Synth Pad', 'Synth Effects', 'Ethnic', 'Percussive', 'Sound Effects'];
