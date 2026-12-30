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

/** Nimmt die Stille am Anfang und Ende weg und kürzt lange Pausen dazwischen. */
export class Tight {
  constructor(rate, longest = 0.22) { this.step = Math.round(rate * 0.02); this.most = Math.round(longest / 0.02); this.quiet = []; this.rest = new Float32Array(0); this.begun = false }
  push(sound, last) {
    const { step } = this, all = new Float32Array(this.rest.length + sound.length), out = []
    all.set(this.rest); all.set(sound, this.rest.length)
    let at = 0
    for (; at + step <= all.length; at += step) {
      const part = all.subarray(at, at + step)
      let sum = 0
      for (const x of part) sum += x * x
      if (Math.sqrt(sum / step) < 0.0012) { this.quiet.push(part); continue }
      // Kurz vor dem ersten Laut etwas stehen lassen, sonst fehlt ein leiser Anfang.
      const keep = this.begun ? this.quiet.length <= this.most ? this.quiet : [...this.quiet.slice(0, this.most / 2), ...this.quiet.slice(-this.most / 2)] : this.quiet.slice(-3)
      out.push(...keep, part)
      this.quiet = []; this.begun = true
    }
    this.rest = all.slice(at)
    // Ein leises „t“ am Schluss gehört noch dazu.
    if (last) { if (this.begun) out.push(...this.quiet.slice(0, 5)); this.quiet = [] }
    const result = new Float32Array(out.length * step)
    out.forEach((p, i) => result.set(p, i * step))
    return result
  }
}
