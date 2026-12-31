// Versteht laufend mit, während noch gesprochen wird. Ein Satz ist zu Ende, wenn der Text danach weitergeht, nicht erst
// bei einer Sprechpause. Jeder Durchgang hört alles, was noch nicht übersetzt ist, und berichtigt so die Wörter davor.
import { isOpen, isBare, isList, goesOn } from './open.js'

const plain = word => word.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '')
const same = (a, b) => a.length === b.length && a.every((w, i) => plain(w) === plain(b[i]))
const short = /^(mr|mrs|ms|dr|st|prof|vs|no|nr|z\.b|d\.h|bzw|ca|etc|u\.s|a\.m|p\.m)\.$/i
const ends = word => /[.!?]["”“]?$/.test(word) && !/\.\.\.$/.test(word) && !short.test(word)
const rules = { enough: 3, limit: 28, keep: 7 }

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
  /** `kept`: Anfang des laufenden Satzes, dessen Ton schon weggelegt ist. Übersetzt wird er erst mit dem ganzen Satz. */
  kept = []; said = []; tail = []; before = []; pauses = []; left = []

  constructor(language, use, cut) { Object.assign(this, { language, use, cut }) }

  /** `length` und `pause` in Blöcken seit dem letzten Schnitt; `pause` ist der Beginn der Stille, falls gerade eine ist. */
  heard(text, { length, seconds, pause, rests, base }) {
    const all = overlap(text.split(/\s+/).filter(Boolean), this.tail, this.exact ? 2 : 1)
    const words = this.left = rest(all, this.said)
    if (pause) this.pauses.push({ at: pause, words: all })
    if (rests) this.resumed(rests, base)
    this.passes = [...(this.passes ?? []), { at: length, count: all.length }].slice(-12)
    // Gesprochen wird nur ein ganzer Satz. Beim Mithören endet er erst, wenn der Text danach weitergeht und das auch der
    // Durchgang davor so verstand, oder wenn schon mehrere Wörter folgen. Ein Komma oder eine Atempause genügt nie.
    const old = this.before, again = end => old.length > end && ends(old[end - 1]) && same(old.slice(Math.max(0, end - 4), end), words.slice(Math.max(0, end - 4), end))
    // Nach einer deutlichen Pause genau an dieser Stelle zeigen schon zwei neue Wörter, dass der Punkt stimmt.
    const rested = end => this.pauses.some(p => p.still >= 0.8 && p.words.length === all.length - words.length + end)
    let end = 0, maybe = 0
    for (let i = 0; i < words.length - 1; i++) if (ends(words[i]) && !isList(words.slice(0, i + 1), words[i + 1]) && !isOpen(this.whole(words.slice(0, i + 1)), this.language) && (i > 1 || /^["“„¿¡]?[\p{Lu}\p{N}]/u.test(words[i + 1]))) {
      if (words.length - i - 1 >= (rested(i + 1) ? 2 : rules.enough) || again(i + 1)) end = i + 1
      else maybe ||= i + 1
    }
    this.maybe = end ? 0 : maybe
    this.before = words
    if (!end) {
      // So lange Sätze gibt es kaum. Mehr Ton auf einmal versteht das Modell nicht zuverlässig.
      if (seconds > rules.limit || this.kept.length > 45) this.flush(length)
      else if (seconds > rules.keep) this.settle(all, words, length)
      return
    }
    const done = all.length - words.length + end
    this.pauses.filter(p => p.words.length > all.length - words.length && p.words.length < done).forEach(p => this.breath(p))
    this.use(this.whole(words.slice(0, end)), this.place(done, length, all.length))
    this.kept = []
    this.left = words.slice(end)
    this.shorten(all, done, length, seconds)
  }

  /** Nach so viel Stille ging es weiter. Lag die Pause mitten im Satz, zeigt sie, wie lange diese Person Luft holt. */
  /** `rests`: Ort im Ton, Dauer und Tonfall der Pausen, `base` ist der Ort, ab dem dieser Strom zählt. */
  resumed(rests, base) { for (const p of this.pauses) Object.assign(p, rests.get(base + p.at)) }
  breath({ still }) { if (still) this.longest = Math.max(this.longest ?? 0, still) }

  /** Nach einem fertigen Satz schreibt die Erkennung oft sekundenlang nicht weiter, obwohl schon der nächste gesprochen
   *  wird. Ging es nach einer deutlichen Pause weiter, zählt deshalb auch, was ab dort getrennt zu verstehen ist. */
  get gap() {
    const text = this.left
    if (!text.length || !ends(text.at(-1)) || isOpen(this.whole(text), this.language)) return
    // Kleine Pausen danach liegen schon im neuen Satz.
    const last = this.pauses.findLast(p => p.still >= Math.max(p.ahead >= 0.5 ? 0.3 : 0.5, (this.longest ?? 0) - 0.1))
    if (!last) return this.stuck
    if (!(last.ahead >= 0.35) || last.open || !same(last.words.slice(-text.length), text)) return
    return last
  }
  /** Ohne hörbare Pause: Der Satz klingt im Text fertig, und seit über einer Sekunde kommt trotz weiterer Sprache kein Wort
   *  dazu. Das Satzende liegt irgendwo zwischen dem letzten Durchgang ohne und dem ersten mit allen Wörtern. */
  get stuck() {
    const passes = this.passes ?? [], count = passes.at(-1)?.count
    let first = passes.length - 1
    while (first > 0 && passes[first - 1].count === count) first--
    if (first < 1 || passes.at(-1).at - passes[first].at < 26 || this.tried === passes[first].at) return
    return { from: passes[first - 1].at, to: passes[first].at + 12, mark: passes[first].at, still: 0 }
  }
  /** `next`: die ersten Wörter nach der Pause. Ist es ein neuer Satz, gilt der davor als beendet. */
  follow(last, next) {
    // Ein einzelnes Wort wird zu leicht falsch verstanden: „Dale“ statt „Dado que“.
    if (next.length < 2) return false
    if (goesOn(this.left, next, this.language)) {
      // Ganz kurze Stücke werden leicht falsch verstanden. Erst beim zweiten Mal glauben, dass der Satz weitergeht.
      if (last.doubt) last.open = true
      last.doubt = true
      return false
    }
    this.use(this.whole(this.left), last.at)
    const tail = this.left.slice(-4)
    this.cut(last.at)
    Object.assign(this, { kept: [], said: [], tail, before: [], pauses: [], left: next, passes: [], exact: true, maybe: 0 })
    return true
  }

  whole(words) {
    const all = [...this.kept, ...words]
    // „… mit meiner Arbeit. Meine Familie“ ist eine Aufzählung, der Punkt kam nur von der Atempause.
    for (let i = 2; i < all.length - 1; i++) if (/\p{L}\.$/u.test(all[i]) && isList(all.slice(0, i + 1), all[i + 1])) { all[i] = all[i].slice(0, -1) + ','; all[i + 1] = all[i + 1].toLowerCase() }
    return all.join(' ')
  }

  /** Mitten in einem langen Satz den Ton bis zu einer Atempause weglegen, sonst dauert jeder Durchgang immer länger. */
  settle(all, words, length) {
    const gone = all.length - words.length
    // Nie an einem Satzende: Dort wird gleich übersetzt, und der Punkt darf nicht verloren gehen.
    const pause = this.pauses.findLast(p => !ends(all[p.words.length - 1] ?? '') && p.at < length - 40 && p.words.length >= gone + 4 && p.words.length < all.length && same(p.words, all.slice(0, p.words.length)))
    if (!pause) return
    const done = pause.words.length, part = words.slice(0, done - gone)
    this.kept.push(...part)
    this.breath(pause)
    this.left = words.slice(done - gone)
    this.shorten(all, done, length, 0)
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
    this.pauses = this.pauses.filter(p => p.at > at).map(p => ({ ...p, at: p.at - at, words: p.words.slice(done) }))
  }

  /** Satzende schon in einer kleinen Pause. */
  close(at) {
    if (!this.left.length) return
    this.use(this.whole(this.left), at)
    this.kept = []
    const tail = this.left.slice(-4)
    this.left = []
    this.flush(at)
    this.tail = tail; this.exact = true
  }

  /** Die Person ist fertig: Der Rest wird übersetzt, auch wenn er unvollständig klingt. */
  flush(length) {
    if (this.left.length || this.kept.length) this.use(this.whole(this.left))
    this.kept = []
    if (length) this.cut(length)
    Object.assign(this, { said: [], tail: [], before: [], pauses: [], left: [], passes: [] })
  }
  /** Der Satz, der wohl gerade zu Ende geht. Seine Übersetzung darf schon entstehen. */
  get guess() { return this.maybe ? this.whole(this.left.slice(0, this.maybe)) : this.verdict === 'ganz' ? this.whole(this.left) : '' }
  get verdict() {
    const text = this.whole(this.left)
    return !this.left.length || !isOpen(text, this.language, true) ? 'ganz' : isBare(text, this.language) ? 'ohne Punkt' : 'offen'
  }
}
