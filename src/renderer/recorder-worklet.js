'use strict';

/* global AudioWorkletProcessor, registerProcessor */

/** Raccoglie i campioni del microfono a blocchi di ~40 ms e li manda all'interfaccia. */
class UltronRecorder extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buf = new Float32Array(2048);
    this.len = 0;
  }

  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i += 1) {
        this.buf[this.len] = ch[i];
        this.len += 1;
        if (this.len === this.buf.length) {
          this.port.postMessage(this.buf.slice(0));
          this.len = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor('ultron-recorder', UltronRecorder);
