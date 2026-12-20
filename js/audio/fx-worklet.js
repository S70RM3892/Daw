import { FxCore } from './fxcore.js';

class BfFx extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.core = new FxCore(sampleRate, options.processorOptions?.type);
    this.port.onmessage = ({ data: m }) => {
      if (m.v != null) this.core.v = m.v;
      if (m.on != null) this.core.setOn(m.on);
      if (m.beat != null) this.core.setClock(m.frame0, m.beat);
    };
  }

  process(inputs, outputs) {
    const i = inputs[0];
    const o = outputs[0];
    this.core.process(i[0] || null, i[1] || i[0] || null, o[0], o[1], o[0].length, currentFrame);
    return true;
  }
}
registerProcessor('bf-fx', BfFx);
