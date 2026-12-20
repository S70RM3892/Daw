// Sample-level effects for the loop station that Web Audio's built-in nodes cannot do:
// pitch shifting, bit crushing, tempo-synced slicing and roll. Pure DSP (runs in an
// AudioWorklet and in unit tests).

export const HARMONY = [-12, -7, -5, 3, 4, 5, 7, 12]; // semitones the HARMONY knob steps through
export const SLICE_STEPS = [1, 2, 3, 4, 6, 8]; // SLICER: gates per beat
export const ROLL_DIVS = [1, 0.5, 0.25, 0.125, 0.0625]; // ROLL: length in beats
const FADE = 64;

export class FxCore {
  constructor(sampleRate, type = 'pitch') {
    this.sr = sampleRate;
    this.type = type;
    this.v = 0.5;
    this.on = false;
    this.beat = sampleRate * 0.5; // frames per beat
    this.frame0 = 0; // a frame on a beat line
    this.size = 1 << Math.ceil(Math.log2(sampleRate * 2.1));
    this.mask = this.size - 1;
    this.buf = [new Float32Array(this.size), new Float32Array(this.size)];
    this.w = 0;
    this.win = Math.round(sampleRate * 0.045); // pitch shifter grain
    this.ph = 0;
    this.hold = [0, 0];
    this.holdN = 0;
    this.gate = 1;
    this.comb = [new Float32Array(4096), new Float32Array(4096)];
    this.cw = 0;
    this.roll = null;
  }

  setClock(frame0, beat) {
    this.frame0 = frame0;
    this.beat = beat > 16 ? beat : this.sr * 0.5;
  }

  setOn(on) {
    this.on = on;
    this.roll = null;
  }

  semis() {
    if (this.type === 'octave') return -12;
    if (this.type === 'harmony') return HARMONY[Math.min(HARMONY.length - 1, Math.floor(this.v * HARMONY.length))];
    return Math.round((this.v * 2 - 1) * 12);
  }

  /** frame: the context frame of the first sample (for tempo-synced effects). */
  process(inL, inR, outL, outR, n, frame = 0) {
    const [bl, br] = this.buf;
    const { mask, type, v } = this;
    if (type === 'pitch' || type === 'octave' || type === 'harmony') {
      const step = (1 - 2 ** (this.semis() / 12)) / this.win;
      const dry = type === 'pitch' ? 0 : type === 'octave' ? 0.75 : 0.8;
      const wet = type === 'pitch' ? 1 : type === 'octave' ? 0.3 + v * 1.2 : 0.75;
      for (let k = 0; k < n; k++) {
        const xl = inL ? inL[k] : 0;
        const xr = inR ? inR[k] : 0;
        bl[this.w] = xl;
        br[this.w] = xr;
        let p = this.ph + step;
        p -= Math.floor(p);
        this.ph = p;
        const p2 = p < 0.5 ? p + 0.5 : p - 0.5;
        const g1 = 0.5 - 0.5 * Math.cos(2 * Math.PI * p);
        const g2 = 1 - g1;
        const r1 = this.w - 1 - p * this.win;
        const r2 = this.w - 1 - p2 * this.win;
        const i1 = Math.floor(r1);
        const f1 = r1 - i1;
        const i2 = Math.floor(r2);
        const f2 = r2 - i2;
        const a = i1 & mask, a1 = (i1 + 1) & mask, b = i2 & mask, b1 = (i2 + 1) & mask;
        outL[k] = dry * xl + wet * (g1 * (bl[a] + (bl[a1] - bl[a]) * f1) + g2 * (bl[b] + (bl[b1] - bl[b]) * f2));
        outR[k] = dry * xr + wet * (g1 * (br[a] + (br[a1] - br[a]) * f1) + g2 * (br[b] + (br[b1] - br[b]) * f2));
        this.w = (this.w + 1) & mask;
      }
    } else if (type === 'lofi') {
      const every = 1 + Math.floor(v * v * 40);
      const q = 2 ** (12 - v * 8.5);
      for (let k = 0; k < n; k++) {
        if (this.holdN-- <= 0) {
          this.holdN = every - 1;
          this.hold[0] = Math.round((inL ? inL[k] : 0) * q) / q;
          this.hold[1] = Math.round((inR ? inR[k] : 0) * q) / q;
        }
        outL[k] = this.hold[0];
        outR[k] = this.hold[1];
      }
    } else if (type === 'robot') {
      // A resonating comb filter forces everything onto one pitch.
      const d = Math.max(8, Math.min(4000, Math.round(this.sr / (60 * 2 ** (v * 3)))));
      const [cl, cr] = this.comb;
      for (let k = 0; k < n; k++) {
        const r = (this.cw - d + 4096) & 4095;
        const yl = (inL ? inL[k] : 0) * 0.4 + cl[r] * 0.93;
        const yr = (inR ? inR[k] : 0) * 0.4 + cr[r] * 0.93;
        cl[this.cw] = yl;
        cr[this.cw] = yr;
        this.cw = (this.cw + 1) & 4095;
        outL[k] = yl * 0.45;
        outR[k] = yr * 0.45;
      }
    } else if (type === 'slicer') {
      const len = this.beat / SLICE_STEPS[Math.min(SLICE_STEPS.length - 1, Math.floor(v * SLICE_STEPS.length))];
      for (let k = 0; k < n; k++) {
        const x = (frame + k - this.frame0) / len;
        const target = x - Math.floor(x) < 0.5 ? 1 : 0;
        this.gate += (target - this.gate) * 0.02;
        outL[k] = (inL ? inL[k] : 0) * this.gate;
        outR[k] = (inR ? inR[k] : 0) * this.gate;
      }
    } else if (type === 'roll') {
      for (let k = 0; k < n; k++) {
        const xl = inL ? inL[k] : 0;
        const xr = inR ? inR[k] : 0;
        if (!this.on) { outL[k] = xl; outR[k] = xr; bl[this.w] = xl; br[this.w] = xr; this.w = (this.w + 1) & mask; continue; }
        if (!this.roll) {
          const S = Math.max(256, Math.round(this.beat * ROLL_DIVS[Math.min(ROLL_DIVS.length - 1, Math.floor(v * ROLL_DIVS.length))]));
          this.roll = { S, start: this.w, i: 0 };
        }
        const r = this.roll;
        if (r.i < r.S) { // first pass: let it through while capturing it
          bl[this.w] = xl; br[this.w] = xr; this.w = (this.w + 1) & mask;
          outL[k] = xl; outR[k] = xr;
        } else {
          const j = r.i % r.S;
          const g = Math.min(1, j / FADE, (r.S - 1 - j) / FADE);
          const at = (r.start + j) & mask;
          outL[k] = bl[at] * g; outR[k] = br[at] * g;
        }
        r.i++;
      }
    } else {
      for (let k = 0; k < n; k++) { outL[k] = inL ? inL[k] : 0; outR[k] = inR ? inR[k] : 0; }
    }
  }
}
