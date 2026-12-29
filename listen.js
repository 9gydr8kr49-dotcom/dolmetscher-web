// Rechnet das Mikrofon auf die gewünschte Abtastrate um und reicht es in kleinen Stücken weiter.
registerProcessor('listen', class extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super()
    this.ratio = sampleRate / (processorOptions?.rate ?? 16000)
    this.half = Math.ceil(12 * this.ratio)
    this.past = new Float32Array(0)
    this.next = this.half
    this.out = new Float32Array(512)
    this.at = 0
  }
  process([[sound]]) {
    if (!sound) return true
    const data = new Float32Array(this.past.length + sound.length), { half, ratio } = this
    data.set(this.past); data.set(sound, this.past.length)
    let place = this.next
    for (; place + half < data.length; place += ratio) {
      const center = Math.floor(place)
      let sum = 0
      for (let i = center - half + 1; i <= center + half; i++) {
        const x = (i - place) / ratio * 0.92, y = (i - place) / half
        if (Math.abs(y) < 1) sum += data[i] * (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos(Math.PI * y))
      }
      this.out[this.at++] = sum * 0.92 / ratio
      if (this.at === 512) { this.port.postMessage(this.out.slice()); this.at = 0 }
    }
    const cut = Math.max(0, Math.floor(place) - half)
    this.past = data.slice(cut)
    this.next = place - cut
    return true
  }
})
