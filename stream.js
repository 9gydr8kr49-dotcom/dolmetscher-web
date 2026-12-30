// Versteht laufend mit, während noch gesprochen wird. Ein Satz ist zu Ende, wenn der Text danach weitergeht, nicht erst
// bei einer Sprechpause. Jeder Durchgang hört alles, was noch nicht übersetzt ist, und berichtigt so die Wörter davor.
import { isOpen, isJoint } from './open.js'

const plain = word => word.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')
const same = (a, b) => a.length === b.length && a.every((w, i) => plain(w) === plain(b[i]))
const short = /^(mr|mrs|ms|dr|st|prof|vs|no|nr|z\.b|d\.h|bzw|ca|etc|u\.s|a\.m|p\.m)\.$/i
const ends = word => /[.!?]["”“]?$/.test(word) && !/\.\.\.$/.test(word) && !short.test(word)
const rules = { follow: 1, enough: 2, clause: 4, after: 3, limit: 11, keep: 7, idle: 10 }

/** Nimmt vom Anfang weg, was schon übersetzt ist. Einzelne Wörter können sich beim erneuten Hören geändert haben. */
export function rest(words, said) {
  if (!said.length) return words
  let best = Math.min(words.length, said.length), most = 0
  const tail = said.slice(-5).map(plain)
  for (let at = Math.max(1, said.length - 4); at <= Math.min(words.length, said.length + 4); at++) {
    let hits = 0
    for (let i = 1; i <= tail.length; i++) if (at - i >= 0 && plain(words[at - i]) === tail[tail.length - i]) hits += i === 1 ? 1.5 : 1
    if (hits > most) { most = hits; best = at }
  }
  return words.slice(best)
}
/** Nach einem geschätzten Schnitt können die letzten übersetzten Wörter noch einmal vorne stehen. */
export function overlap(words, tail, least = 1) {
  for (let n = Math.min(4, tail.length, words.length); n >= least; n--) if (same(words.slice(0, n), tail.slice(-n))) return words.slice(n)
  if (least < 2) for (let i = 1; i < Math.min(6, words.length); i++) if (tail.length > 1 && same(words.slice(i - 1, i + 1), tail.slice(-2))) return words.slice(i + 1)
  return words
}

/** Ein zusammenhängend Sprechender. `use(text)` bekommt fertige Sätze, `cut(blöcke)` kürzt den Ton im Gehör. */
export class Stream {
  said = []; tail = []; before = []; pauses = []; left = []

  constructor(language, use, cut) { Object.assign(this, { language, use, cut }) }

  /** `length` und `pause` in Blöcken seit dem letzten Schnitt; `pause` ist der Beginn der Stille, falls gerade eine ist. */
  heard(text, { length, seconds, pause }) {
    const all = overlap(text.split(/\s+/).filter(Boolean), this.tail, this.exact ? 2 : 1)
    const words = this.left = rest(all, this.said)
    if (pause) this.pauses.push({ at: pause, words: all })
    this.passes = [...(this.passes ?? []), { at: length, count: all.length }].slice(-12)
    // Erst wenn zwei Durchgänge dasselbe verstanden haben oder schon viel danach kam, gilt es. Sonst nur der Anfang.
    const older = [this.before, ...this.pauses.filter(p => p.at < length).map(p => rest(p.words, this.said))]
    const sure = end => words.length - end >= rules.enough || older.some(o => same(o.slice(0, end), words.slice(0, end)))
    let end = 0
    const offset = all.length - words.length, paused = end => this.pauses.some(p => p.at < length && p.words.length === offset + end && ends(p.words.at(-1)))
    for (let i = 0; i < words.length - 1; i++) if (ends(words[i]) && (i < words.length - rules.follow || paused(i + 1)) && (i > 1 || /^["“„¿¡]?[\p{Lu}\p{N}]/u.test(words[i + 1])) && sure(i + 1)) end = i + 1
    // Längere Sätze schon am Komma übersetzen: So beginnt die Übersetzung, während der Satz noch läuft. Der abgetrennte
    // Teil und der Rest müssen lang genug sein, damit beide für sich verständlich bleiben.
    if (!end) for (let i = rules.clause - 1; i < words.length - rules.after; i++) if ((/[,;:]$/.test(words[i]) && !words.slice(i - 2, i).some(w => /[,;:]$/.test(w)) || isJoint(words, i + 1, this.language)) && sure(i + 1)) { end = i + 1; break }
    const still = this.before, last = this.passes.at(-2)
    this.before = words
    // Es kam Ton dazu, aber kein neues Wort, und der Satz ist ganz: Dann ist er zu Ende, auch ohne das nächste Wort.
    if (!end && !pause && words.length > 2 && last && length - last.at >= rules.idle && same(still, words) && this.verdict === 'ganz') return this.close(last.at)
    if (!end) { if (seconds > rules.limit && (pause || seconds > rules.limit + 3)) this.flush(length); return }
    const done = all.length - words.length + end
    this.use(words.slice(0, end).join(' '), this.place(done, length, all.length))
    this.left = words.slice(end)
    this.shorten(all, done, length, seconds)
  }

  /** Wo im Ton endet das Wort Nummer `done`? Genau, falls dort eine Pause war, sonst aus den Durchgängen geschätzt. */
  place(done, length, count) {
    // Die erste Pause mit diesem Stand: Bei einer späteren kann schon ein Wort des nächsten Satzes dabei sein.
    const exact = this.pauses.find(p => p.words.length === done)
    if (exact) return exact.at
    const under = this.passes.findLast(p => p.count <= done) ?? { at: 0, count: 0 }, over = this.passes.find(p => p.count >= done && p.at > under.at) ?? { at: length, count }
    return Math.floor(under.at + (over.at - under.at) * (done - under.count) / Math.max(1, over.count - under.count))
  }

  /** Ton wegwerfen, der erledigt ist: genau in einer Pause, falls dort gerade dieser Satz endete, sonst geschätzt. */
  shorten(all, done, length, seconds) {
    const said = all.slice(0, done), exact = this.pauses.some(p => p.words.length === done)
    let at = this.place(done, length, all.length)
    // Auch nach einer Pause kann der Schnitt etwas zu früh liegen, dann stehen die letzten Wörter noch einmal vorne.
    const tail = said.slice(-4)
    this.exact = exact
    if (!exact) at = seconds > rules.keep ? at - 16 : 0
    if (!(at > 0)) { this.said = said; return }
    this.cut(at)
    this.said = []; this.tail = tail; this.passes = []; this.before = this.left
    this.pauses = this.pauses.filter(p => p.at > at).map(p => ({ at: p.at - at, words: p.words.slice(done) }))
  }

  /** Satzende schon in einer kleinen Pause. */
  close(at) {
    if (!this.left.length) return
    this.use(this.left.join(' '), at)
    const tail = this.left.slice(-4)
    this.left = []
    this.flush(at)
    this.tail = tail; this.exact = true
  }

  /** Die Person ist fertig: Der Rest wird übersetzt, auch wenn er unvollständig klingt. */
  flush(length) {
    if (this.left.length) this.use(this.left.join(' '))
    if (length) this.cut(length)
    Object.assign(this, { said: [], tail: [], before: [], pauses: [], left: [], passes: [] })
  }
  /** Der Satz, der wohl gerade zu Ende geht. Seine Übersetzung darf schon entstehen. */
  get guess() { return this.verdict === 'ganz' ? this.left.join(' ') : '' }
  get verdict() { return this.left.length && isOpen(this.left.join(' '), this.language) ? 'offen' : 'ganz' }
}
