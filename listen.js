// Reicht den Ton des Mikrofons in kleinen Stücken weiter.
registerProcessor('listen', class extends AudioWorkletProcessor {
  constructor() { super(); this.data = new Float32Array(1024); this.at = 0 }
  process([[sound]]) {
    if (!sound) return true
    this.data.set(sound, this.at)
    this.at += sound.length
    if (this.at >= this.data.length) { this.port.postMessage(this.data.slice()); this.at = 0 }
    return true
  }
})
