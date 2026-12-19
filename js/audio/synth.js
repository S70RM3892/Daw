import { midiToFreq, clamp } from '../util.js';

/**
 * Start one subtractive-synth voice (2 oscillators -> lowpass -> amp envelope).
 * Returns a handle; call release(t) for note-off or kill(t) to silence it quickly.
 *
 * The release is computed analytically instead of with cancelAndHoldAtTime(),
 * which Firefox does not implement.
 */
export function synthNoteOn(ctx, dest, s, pitch, vel, t0) {
  const f = midiToFreq(pitch);
  const A = Math.max(0.002, s.a);
  const D = Math.max(0.01, s.d);
  const R = Math.max(0.01, s.r);
  const peak = vel * 0.3;
  const sus = peak * s.s;

  const amp = ctx.createGain();
  amp.gain.value = 0;
  const filt = ctx.createBiquadFilter();
  filt.type = 'lowpass';
  filt.Q.value = s.res;

  const o1 = ctx.createOscillator();
  o1.type = s.osc1;
  o1.frequency.value = f;
  const o2 = ctx.createOscillator();
  o2.type = s.osc2;
  o2.frequency.value = f * 2 ** s.osc2Oct;
  o2.detune.value = s.detune;
  const g1 = ctx.createGain();
  g1.gain.value = 1 - s.mix;
  const g2 = ctx.createGain();
  g2.gain.value = s.mix;
  o1.connect(g1).connect(filt);
  o2.connect(g2).connect(filt);
  filt.connect(amp).connect(dest);

  amp.gain.setValueAtTime(0, t0);
  amp.gain.linearRampToValueAtTime(peak, t0 + A);
  amp.gain.setTargetAtTime(sus, t0 + A, D / 3);

  const base = clamp(s.cutoff, 40, 18000);
  const top = clamp(base * 2 ** s.envAmt, 40, 18000);
  filt.frequency.setValueAtTime(base, t0);
  filt.frequency.linearRampToValueAtTime(top, t0 + A);
  filt.frequency.setTargetAtTime(base, t0 + A, D / 3);

  o1.start(t0);
  o2.start(t0);
  // Drop the finished voice out of the graph so it stops costing CPU.
  o2.onended = () => amp.disconnect();

  const voice = {
    endTime: Infinity,
    released: false,
    release(t) {
      if (voice.released) return;
      voice.released = true;
      t = Math.max(t, t0 + 0.005);
      amp.gain.cancelScheduledValues(t);
      if (t <= t0 + A) {
        amp.gain.linearRampToValueAtTime((peak * (t - t0)) / A, t);
      } else {
        amp.gain.setValueAtTime(sus + (peak - sus) * Math.exp(-(t - (t0 + A)) / (D / 3)), t);
      }
      amp.gain.setTargetAtTime(0, t, R / 4);
      voice.endTime = t + R * 2 + 0.05;
      o1.stop(voice.endTime);
      o2.stop(voice.endTime);
    },
    kill(t) {
      voice.released = true;
      amp.gain.cancelScheduledValues(t);
      amp.gain.setTargetAtTime(0, t, 0.005);
      voice.endTime = t + 0.06;
      o1.stop(voice.endTime);
      o2.stop(voice.endTime);
    },
  };
  return voice;
}
