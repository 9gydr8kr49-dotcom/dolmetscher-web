// Rechnet das Mikrofon auf die gewünschte Abtastrate um und reicht es in kleinen Stücken weiter.
const phases = 64
registerProcessor('listen', class extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super()
    this.port.onmessage = () => { this.over = true }
    this.ratio = sampleRate / (processorOptions?.rate ?? 16000)
    this.half = Math.ceil(12 * this.ratio)
    this.past = new Float32Array(0)
    this.next = this.half
    this.out = new Float32Array(512)
    this.at = 0
    // Filter vorab berechnen, im laufenden Ton ist dafür keine Zeit.
    this.filters = Array.from({ length: phases }, (_, phase) => Float32Array.from({ length: 2 * this.half }, (_, i) => {
      const distance = i - this.half + 1 - phase / phases, x = distance / this.ratio * 0.92, y = distance / this.half
      if (Math.abs(y) >= 1) return 0
      return (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * (0.5 + 0.5 * Math.cos(Math.PI * y)) * 0.92 / this.ratio
    }))
  }
  process([[sound]]) {
    if (this.over) return false
    if (!sound) return true
    const { half, ratio, past } = this, data = new Float32Array(past.length + sound.length)
    data.set(past); data.set(sound, past.length)
    let place = this.next
    for (; place + half + 1 < data.length; place += ratio) {
      const center = Math.floor(place), filter = this.filters[Math.floor((place - center) * phases)], start = center - half + 1
      let sum = 0
      for (let i = 0; i < filter.length; i++) sum += data[start + i] * filter[i]
      this.out[this.at++] = sum
      if (this.at === 512) { this.port.postMessage(this.out.slice()); this.at = 0 }
    }
    const cut = Math.max(0, Math.floor(place) - half)
    this.past = data.slice(cut)
    this.next = place - cut
    return true
  }
})
