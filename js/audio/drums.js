// Fully synthesized drum kit (no samples, so nothing to download or license).
// `pitch` follows General MIDI numbers; see DRUMS in model.js.

export function makeNoiseBuffer(ctx) {
  const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let seed = 12345;
  for (let i = 0; i < d.length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    d[i] = (seed / 0x80000000) - 1;
  }
  return buf;
}

export function drumHit(ctx, dest, noise, pitch, vel, t) {
  const out = ctx.createGain();
  out.gain.value = vel;
  out.connect(dest);
  let dur = 0.3;
  // Disconnect the hit once its last source has finished, so it stops costing CPU.
  let pending = 0;
  const track = (src) => {
    pending++;
    src.onended = () => { if (--pending === 0) out.disconnect(); };
  };

  const tone = (type, f0, f1, sweep, peak, decay) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + sweep);
    const g = ctx.createGain();
    g.gain.setValueAtTime(peak, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    o.connect(g).connect(out);
    track(o);
    o.start(t);
    o.stop(t + decay + 0.02);
    dur = Math.max(dur, decay + 0.02);
  };

  const hiss = (ftype, freq, q, peak, decay, delay = 0) => {
    const src = ctx.createBufferSource();
    src.buffer = noise;
    const f = ctx.createBiquadFilter();
    f.type = ftype;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.setValueAtTime(peak, t + delay);
    g.gain.exponentialRampToValueAtTime(0.0001, t + delay + decay);
    src.connect(f).connect(g).connect(out);
    track(src);
    src.start(t + delay);
    src.stop(t + delay + decay + 0.02);
    dur = Math.max(dur, delay + decay + 0.02);
  };

  switch (pitch) {
    case 36: // kick
      tone('sine', 160, 45, 0.09, 1.0, 0.4);
      hiss('lowpass', 1800, 0.5, 0.15, 0.02);
      break;
    case 38: // snare
      tone('triangle', 220, 160, 0.05, 0.5, 0.13);
      hiss('highpass', 1400, 0.6, 0.55, 0.19);
      break;
    case 37: // rim
      tone('square', 820, 820, 0, 0.25, 0.035);
      hiss('bandpass', 2400, 3, 0.35, 0.03);
      break;
    case 39: // clap
      for (const d of [0, 0.011, 0.022]) hiss('bandpass', 1300, 1.4, 0.5, 0.02, d);
      hiss('bandpass', 1300, 1.4, 0.6, 0.2, 0.033);
      break;
    case 42: // closed hat
      hiss('highpass', 7500, 0.8, 0.32, 0.05);
      break;
    case 46: // open hat
      hiss('highpass', 7000, 0.8, 0.3, 0.33);
      break;
    case 45: // low tom
      tone('sine', 150, 85, 0.15, 0.8, 0.35);
      break;
    case 50: // high tom
      tone('sine', 260, 150, 0.12, 0.7, 0.28);
      break;
    case 49: // crash
      hiss('highpass', 4500, 0.5, 0.35, 1.3);
      hiss('bandpass', 9000, 2, 0.15, 0.9);
      break;
    case 56: // cowbell
      tone('square', 545, 545, 0, 0.18, 0.25);
      tone('square', 815, 815, 0, 0.18, 0.25);
      break;
    default:
      tone('sine', 200, 100, 0.1, 0.6, 0.2);
  }

  return {
    endTime: t + dur,
    released: true,
    release() {},
    kill(tk) {
      out.gain.cancelScheduledValues(tk);
      out.gain.setTargetAtTime(0, tk, 0.004);
    },
  };
}
