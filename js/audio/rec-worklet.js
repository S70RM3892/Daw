// Runs on the audio thread: hands the incoming audio to the main thread in blocks,
// each stamped with the frame it starts at, so recordings can be cut sample-accurately.
class BfRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 2048;
    this.l = new Float32Array(this.size);
    this.r = new Float32Array(this.size);
    this.n = 0;
    this.start = 0;
  }

  process(inputs) {
    const input = inputs[0];
    const a = input[0];
    const b = input[1] || a;
    const len = a ? a.length : 128;
    if (this.n === 0) this.start = currentFrame;
    if (a) { this.l.set(a, this.n); this.r.set(b, this.n); } else { this.l.fill(0, this.n, this.n + len); this.r.fill(0, this.n, this.n + len); }
    this.n += len;
    if (this.n >= this.size) {
      this.port.postMessage({ frame: this.start, l: this.l.slice(), r: this.r.slice() });
      this.n = 0;
    }
    return true;
  }
}
registerProcessor('bf-recorder', BfRecorder);
