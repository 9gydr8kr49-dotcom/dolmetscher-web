// Wer spricht? Vergleicht Stimmabdrücke: ich, das Gegenüber oder jemand Fremdes.
const alike = (a, b) => a && b ? a.reduce((sum, x, i) => sum + x * b[i], 0) : -1
const clear = 0.45, faint = 0.25, forgotten = 25000

export class People {
  constructor(me) { this.me = me }
  decide(print, seconds, now = performance.now()) {
    const me = alike(this.me, print), partner = alike(this.partner, print)
    const who = this.#who(me, partner, seconds, now)
    if (who === 'partner') {
      if (!this.partner) this.partner = print
      else if (partner >= clear) {
        const mixed = this.partner.map((x, i) => x * 0.8 + print[i] * 0.2), norm = Math.hypot(...mixed)
        this.partner = mixed.map(x => x / norm)
      }
      this.last = now
    }
    return { who, me, partner }
  }
  #who(me, partner, seconds, now) {
    if (me >= clear && me >= partner) return 'ich'
    if (partner >= clear) return 'partner'
    if (me >= faint && me > partner) return 'ich'
    if (!this.partner) return 'partner'
    if (partner >= faint || seconds < 1.2) return 'partner'
    // Eine deutlich andere Stimme: nur übernehmen, wenn das Gegenüber länger still war.
    if (now - this.last > forgotten) { this.partner = null; return 'partner' }
    return 'fremd'
  }
}
