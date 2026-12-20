// The loop station's audio-thread half: all recording, playback and overdubbing happens here,
// sample-accurately, so loops never drift and button presses take effect within one audio block.
import { LoopCore, Calibrator } from './loopcore.js';

const GLOBALS = ['recAction', 'quantize', 'autoRec', 'autoSens', 'bounce', 'lat', 'latFree', 'holdClock'];

class BfStation extends AudioWorkletProcessor {
  constructor() {
    super();
    this.core = new LoopCore(sampleRate);
    this.cal = new Calibrator(sampleRate);
    this.since = 0;
    this.port.onmessage = (e) => this.command(e.data);
  }

  command(m) {
    const c = this.core;
    switch (m.t) {
      case 'press': c.press(m.i); break;
      case 'stop': c.stop(m.i); break;
      case 'clear': c.clear(m.i); break;
      case 'undo': c.undo(m.i); break;
      case 'all': c.allToggle(); break;
      case 'set': c.set(m.i, m.key, m.value); break;
      case 'global': if (GLOBALS.includes(m.key)) c[m.key] = m.value; break;
      case 'clock': c.setClock(c.frame + Math.round(sampleRate * 0.08), m.bpm); break;
      case 'unclock': c.clearClock(); break;
      case 'bfx': c.setBeatFx(m.type, m.v, m.sub); break;
      case 'cal': this.cal.start(); break;
      case 'dump': {
        const tracks = c.tracks.map((_, i) => c.dump(i));
        const list = tracks.flatMap((d) => (d ? [d.l.buffer, d.r.buffer] : []));
        this.port.postMessage({ t: 'dump', id: m.id, bpm: c.bpm, measure: c.measure, loopLen: c.loopLen, sr: sampleRate, tracks }, list);
        break;
      }
      case 'load': c.load(m.data); break;
      default:
    }
    this.since = 1e9; // report the new state right away
  }

  process(inputs, outputs) {
    const inp = inputs[0];
    const [dry, fx] = outputs;
    const n = dry[0].length;
    const il = inp[0] || null;
    this.core.process(il, inp[1] || il, dry[0], dry[1], fx[0], fx[1], n);
    const r = this.cal.process(il, dry[0], dry[1], n);
    if (r) this.port.postMessage({ t: 'cal', frames: r.frames });
    this.since += n;
    if (this.since >= sampleRate / 40) {
      this.since = 0;
      const s = this.core.status();
      s.t = 'status';
      s.ctxFrame = currentFrame + n;
      this.port.postMessage(s);
    }
    return true;
  }
}
registerProcessor('bf-station', BfStation);
