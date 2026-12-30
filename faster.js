// Spricht etwas schneller, ohne höher zu klingen (WSOLA): Kurze Fenster werden enger aneinandergelegt, jeweils dort, wo
// die Wellen am besten zusammenpassen. So holt die Übersetzung auf, wenn das Gegenüber schnell redet.
export class Faster {
  constructor(rate) {
    this.half = Math.round(rate * 0.012)
    this.search = Math.round(rate * 0.006)
    this.window = Float32Array.from({ length: this.half * 2 }, (_, i) => 0.5 - 0.5 * Math.cos(Math.PI * (i + 0.5) / this.half))
    this.reset()
  }
  reset() { this.input = new Float32Array(0); this.at = 0; this.next = null; this.over = new Float32Array(this.half) }

  /** `last` gibt auch den Rest heraus. */
  push(sound, speed, last) {
    const { half, search, window } = this
    const all = new Float32Array(this.input.length + sound.length + (last ? half * 3 + search : 0))
    all.set(this.input); all.set(sound, this.input.length)
    const out = []
    while (Math.round(this.at) + search + half * 3 <= all.length) {
      let place = Math.round(this.at)
      if (this.next) {
        let best = -Infinity, found = place
        for (let shift = Math.max(-search, -place); shift <= search; shift += 2) {
          let sum = 0, energy = 1e-9
          for (let i = 0; i < half; i += 3) { const x = all[place + shift + i]; sum += x * this.next[i]; energy += x * x }
          const match = sum / Math.sqrt(energy)
          if (match > best) { best = match; found = place + shift }
        }
        place = found
      }
      const part = new Float32Array(half)
      for (let i = 0; i < half; i++) { part[i] = this.over[i] + all[place + i] * (this.next ? window[i] : 1); this.over[i] = all[place + half + i] * window[half + i] }
      this.next = all.slice(place + half, place + half * 2)
      out.push(part)
      this.at += half * speed
    }
    const gone = Math.max(0, Math.min(all.length, Math.round(this.at) - search))
    this.input = all.slice(gone); this.at -= gone
    if (last) this.reset()
    const result = new Float32Array(out.length * half)
    out.forEach((p, i) => result.set(p, i * half))
    return result
  }
}
