// Das Gespräch: Wer spricht was, und wohin geht die Übersetzung?
import { Faster, Tight } from './faster.js'
import { isSmall } from './open.js'
import { Stream } from './stream.js'
import { show, bubble } from './screen.js'
import { mother } from './languages.js'
import { log } from './log.js'
const wait = seconds => new Promise(done => setTimeout(done, seconds * 1000))

/** Nummern gelten für die ganze Seite: Verworfenes aus dem vorigen Gespräch darf im nächsten nichts stumm machen. */
let number = 0

export class Talk {
  turns = new Map()
  output = Promise.resolve()
  text = Promise.resolve()
  running = true
  /** So viele Übersetzungen fürs Ohr entstehen gerade, und so schnell war die letzte (1 = Echtzeit). */
  making = 0
  /** So viele Übersetzungen warten auf ihren Ton oder sprechen gerade. */
  lined = 0
  /** Längste Atempause mitten im Satz, je Person. */
  breaths = {}
  pace = 1.5

  constructor(parts) {
    Object.assign(this, parts)
    this.ears.onmessage = ({ data }) => { if (this.running) this[data.event]?.(data) }
    this.ears.postMessage({ do: 'deaf', on: false })
    this.sound.onjump = () => this.ears.postMessage({ do: 'jump', foreign: this.sound.foreign })
    this.sound.onjump()
    this.sound.talking = true
    // Hielt der Weg nicht, sofort zurück zum Mikrofon des iPhones, außer es wird gerade im Ohr gesprochen.
    this.sound.onway = () => { if (!this.playing) this.home() }
    this.pulse = setInterval(() => this.ears.postMessage({ do: 'puls', at: performance.now() }), 10000)
    if (self.crossOriginIsolated) { this.counter = new Int32Array(new SharedArrayBuffer(4)); this.engine('share', this.counter.buffer) }
    log('Gespräch beginnt')
    this.listening()
  }
  stop() {
    this.running = false
    this.sound.talking = false
    clearInterval(this.pulse)
    this.ears.postMessage({ do: 'deaf', on: true })
    this.engine('about').then(({ memory }) => log(`Gespräch beendet, Speicher ${memory.join('+')} MB`), () => {})
  }
  route(who) { return who === 'ich' ? this.partner.mine : this.partner.theirs }
  say(title, detail, orb) { if (this.running) show({ title, detail, orb, list: true, main: ['Gespräch beenden', this.leave] }) }
  listening() { this.say('Ich höre zu', this.sound.ear ? 'Sprecht einfach.' : 'Ohne AirPods übersetze ich nach zwei Sekunden Stille.', 'hören') }

  // --- Meldungen vom Gehör ---
  spricht({ id }) {
    // Redet das Gegenüber gleich nach der Übersetzung schon wieder, ist es wohl ein Vortrag. Dann erst bei einer größeren
    // Pause sprechen, sonst geht der Anfang des nächsten Satzes verloren. Der Text steht trotzdem sofort da.
    if (this.sound.rest !== this.sound.ear && this.spoke && performance.now() - this.spoke < 1200) this.flowing = true
    this.turns.set(id, { id, held: [], rests: new Map(), first: performance.now(), alive: performance.now() })
    if (!this.playing) this.say('Ich höre zu', 'Jemand spricht …', 'hören')
  }
  /** Nur das neueste Stück zählt. Es enthält alles davor, was noch nicht übersetzt ist. */
  stück(piece) {
    const heard = this.turns.get(piece.id)
    if (heard) heard.alive = performance.now()
    // Braucht die Stimme im Ohr gerade alle Rechenzeit, wartet das Mitverstehen bis zur nächsten Gelegenheit.
    if (!piece.pause && this.making > (this.guess ? 1 : 0) && this.sound.ahead() < 1) return
    const turn = this.turns.get(piece.id)
    if (!turn) return
    // Das Stück aus der Pause zeigt, wo ein Satz endete. Es darf nicht von einem neueren verdrängt werden, bevor es verstanden ist.
    if (turn.piece?.pause && !piece.pause && piece.length - turn.piece.length < 40) return
    turn.piece = piece
    // Das Umschalten braucht auf manchen Geräten eine halbe Sekunde Vorlauf. Er stört nicht, deshalb schon in jeder Pause.
    if (piece.pause && (turn.who !== 'partner' || this.sound.rest !== this.sound.ear) && this.sound.ear && !this.playing) this.sound.arm()?.catch(() => {})
    // Eine Pause sagt mehr als ein Stück mitten im Wort. Der laufende Durchgang ist damit überholt.
    if (piece.pause && this.counter) Atomics.add(this.counter, 0, 1)
    this.pump()
  }
  weiter({ id, at, still, tone, ahead }) { const turn = this.turns.get(id); if (turn) { if (turn.who === 'ich') this.scrap(); turn.rests.set(at, { still, tone, ahead }); turn.stream?.resumed(turn.rests, turn.cut ?? turn.base) } }
  /** War nur ein Geräusch oder ein kurzer Rest. Bliebe es stehen, würde der Ton ewig auf eine Pause warten. */
  weg({ id }) { const turn = this.turns.get(id); if (turn) { turn.gone = true; this.pump() } }
  urteil({ ahead }) { this.judged?.(ahead) }
  fertig({ id, tone, ahead, brief, still }) { const turn = this.turns.get(id); if (turn) { turn.end = { tone, ahead, brief, at: performance.now() - still * 1000 }; this.pump() } }
  /** Ich bin wohl gleich fertig. Spreche ich doch weiter, bleibt es beim Lautsprecher: Zurückschalten würde das Mikrofon stören. */
  gleich({ id }) {
    const turn = this.turns.get(id)
    if (turn?.who !== 'ich' || this.playing || this.sound.ahead() > 0) return
    // Vorher messen, wie still es ist: Beim Umschalten schweigt das Mikrofon kurz.
    if (this.sound.ear) { this.hush = this.sound.loudness; this.sound.route(this.sound.speaker) }
    // Auch Übersetzung und Stimme entstehen schon. Spreche ich weiter, wird das verworfen.
    const text = [...turn.held, turn.stream?.guess].filter(Boolean).join(' ')
    this.scrap()
    if (turn.stream?.guess) this.start(this.mine = { key: ++number, who: 'ich', text })
  }
  scrap() {
    if (!this.mine) return
    this.engine('drop', this.mine.key).catch(() => {})
    this.mine = null
  }
  /** Alle zehn Sekunden ein Lebenszeichen. So zeigt das Protokoll, woran es liegt, wenn nichts mehr ankommt. */
  puls({ at, peak, voice, top, deaf, reading, speech }) {
    const { sound } = this
    log(`Puls: ${sound.stream.getAudioTracks()[0].label}, Ausgang ${sound.current?.label ?? '?'}, lauteste Stelle ${(20 * Math.log10(peak + 1e-6)).toFixed(0)} dB, Maß ${(20 * Math.log10(top)).toFixed(0)}, Sprache ${voice.toFixed(2)}${speech ? ', hört gerade einen Satz' : ''}${deaf ? ', taub' : ''}${reading ? ', liest' : ''}${this.playing ? ', spricht' : ''}${this.busy ? ', versteht' : ''}, Verzug ${Math.round(performance.now() - at)} ms, ${sound.context.state}`)
  }
  fehler({ text }) { log(`Gehör: ${text}`) }

  /** Immer nur ein Durchgang zugleich, sonst staut sich veraltete Arbeit. */
  async pump() {
    if (this.busy) return
    this.busy = true
    try {
      for (;;) {
        const turn = [...this.turns.values()].find(t => t.piece || t.end || t.gone)
        if (!turn || !this.running) break
        if (turn.piece) { const { piece } = turn; turn.piece = null; await this.understand(turn, piece); continue }
        this.turns.delete(turn.id)
        if (turn.end) turn.stream?.flush()
        if (turn.held.length) this.deliver(turn, turn.held.join(' '))
        else if (!turn.who) this.listening()
      }
    } catch (error) { log(`Fehler: ${error.name ?? ''} ${error.message ?? error}`) }
    this.busy = false
  }

  /** Zeigt sofort, wen die Seite erkannt hat. */
  announce({ who }) {
    if (this.playing || !who) return
    if (who === 'fremd') return this.say('Ich höre zu', 'Eine andere Stimme habe ich nicht übersetzt.', 'hören')
    this.say(who === 'ich' ? 'Du sprichst' : 'Dein Gegenüber spricht', '', who)
    if (who === 'ich') this.sound.arm()?.catch(() => {})
  }

  /** Nach einer deutlichen Pause hinter einem fertigen Satz zuerst nur das Neue verstehen. Das geht schnell und zeigt, ob
   *  wirklich ein neuer Satz begonnen hat. Der ganze Ton würde hier meist nur noch einmal den alten Satz ergeben. */
  async compare(turn, piece, sound) {
    const gap = turn.who === 'partner' && turn.stream?.gap
    if (!gap) return false
    // Wo der Ort bekannt ist, zählt er ab dem letzten Schnitt.
    turn.base = Math.max(piece.cut, turn.cut ?? 0)
    if (gap.mark !== undefined) {
      // Die leiseste Stelle suchen und fragen, ob es dort nach einem Satzende klang.
      let least = Infinity
      for (let at = Math.max(8, gap.from); at < Math.min(gap.to, sound.length / 512 - 20); at++) { let sum = 0; for (let i = (at - 1) * 512; i < (at + 2) * 512; i++) sum += sound[i] * sound[i]; if (sum < least) { least = sum; gap.at = at } }
      turn.stream.tried = gap.mark
      if (gap.at === undefined) return false
      this.ears.postMessage({ do: 'judge', id: turn.id, at: turn.base + gap.at })
      gap.ahead = await new Promise(done => { this.judged = done; setTimeout(done, 1500, 0) })
      if (!(gap.ahead >= 0.5)) return false
    }
    // Die Stille abziehen: Vom Neuen muss knapp eine Sekunde da sein.
    const after = sound.subarray(gap.at * 512), fresh = after.length / 16000 - gap.still + 0.13 // gap.at liegt vier Stücke nach dem letzten Wort
    if (fresh < (gap.ahead >= 0.5 ? 0.3 : 0.6)) return !piece.pause
    const next = await this.engine('recognize', after, this.route(turn.who)[0], piece.pause || !this.counter ? undefined : Atomics.load(this.counter, 0))
    if (next.stale) return true
    // Bleibt es lange unklar, entscheidet wieder der ganze Ton.
    if (fresh > 2.5) gap.open = true
    // Noch unklar? Dann beim nächsten Stück wieder nur das Neue verstehen, das geht viel schneller als alles noch einmal.
    return turn.stream.follow(gap, next.text.split(/\s+/).filter(Boolean)) || !gap.open && !gap.mark && !piece.pause
  }

  async understand(turn, piece) {
    // Seit dem Abschicken wurde schon geschnitten: Den erledigten Anfang weglassen.
    const gone = (turn.cut ?? 0) - piece.cut
    let sound = gone > 0 ? piece.sound.subarray(gone * 512) : piece.sound
    const seconds = sound.length / 16000, begin = performance.now()
    if (seconds < 0.3 || turn.who === 'fremd') return
    if (piece.print && !turn.sure) {
      turn.alike = this.people.compare(piece.print)
      const who = this.people.sure(turn.alike, this.sound.foreign)
      if (who && who !== turn.who) { turn.who = who; turn.stream = null; turn.sure = true; turn.why = 'Stimme'; this.announce(turn) }
    }
    if (await this.compare(turn, piece, sound)) return
    let heard
    const loudness = Math.sqrt(sound.reduce((sum, x) => sum + x * x, 0) / sound.length)
    // Mit etwas Stille dahinter versteht das Modell das letzte Wort und das Satzzeichen sicherer.
    if (piece.pause && turn.who === 'ich') { const longer = new Float32Array(sound.length + 12800); longer.set(sound); sound = longer }
    if (turn.who) heard = await this.engine('recognize', sound, this.route(turn.who)[0], piece.pause || !this.counter ? undefined : Atomics.load(this.counter, 0))
    else {
      if (!turn.alike) return
      heard = await this.engine('recognizeEither', sound, [mother, this.partner.code])
      turn.why = `Sprache ${heard.language}, Vorsprung ${heard.lead.toFixed(2)}`
      const who = this.people.byLanguage(turn.alike, heard.language === mother, seconds, loudness, heard.lead)
      // Kurzes ist noch unsicher. Erst am Ende oder nach zwei Sekunden festlegen.
      if (seconds < 2 && !piece.pause) return
      turn.who = who
      turn.sure = seconds > 2.5
      this.announce(turn)
      // Verstanden wurde es in der anderen Sprache: noch einmal in der richtigen.
      if (who !== 'fremd' && heard.language !== this.route(who)[0]) { log(`${who}: klang nach ${heard.language} (Vorsprung ${heard.lead.toFixed(2)}), Stimme ich ${turn.alike.me.toFixed(2)}`); heard = await this.engine('recognize', sound, this.route(who)[0]) }
      if (who === 'fremd') { log(`fremde Stimme übergangen (ich ${turn.alike.me.toFixed(2)}, Gegenüber ${turn.alike.partner.toFixed(2)})`); return }
    }
    if (heard.stale) return
    if (piece.print) this.people.learn(turn.who, piece.print, turn.alike ?? this.people.compare(piece.print), seconds, loudness)
    // Falls die Seite abstürzt, zeigt das Protokoll, wie weit sie kam.
    if (!this.begun) { this.begun = true; log(`Erster Durchgang ${Math.round(performance.now() - begin)} ms, ${seconds.toFixed(1)} s Ton`) }
    turn.took = Math.max(turn.took ?? 0, performance.now() - begin)
    turn.passes = (turn.passes ?? 0) + 1
    if (!/\p{L}/u.test(heard.text)) return
    const base = Math.max(piece.cut, turn.cut ?? 0), language = this.route(turn.who)[0]
    turn.stream ??= new Stream(language, (text, at) => this.sentence(turn, text, at && turn.first + (turn.base + at - 14) * 32), at => { turn.cut = turn.base + at; this.ears.postMessage({ do: 'cut', id: turn.id, at: turn.cut }) })
    turn.base = base
    turn.heardAt = begin
    turn.stream.heard(heard.text, { length: piece.cut + piece.length - base, seconds, pause: piece.pause && piece.cut + piece.pause - base, rests: turn.rests, base })
    // Nur in einer Pause oder wenn schon das nächste Wort da ist. Sonst rechnet die Stimme ständig für den Papierkorb.
    if (turn.who === 'partner' && (piece.pause || turn.stream.maybe)) this.foresee(turn.stream.guess)
    // Wer mitten im Satz lange Luft holt, bekommt für den Rest des Gesprächs mehr Zeit.
    if (turn.stream.longest) this.breaths[turn.who] = Math.max(this.breaths[turn.who] ?? 0, turn.stream.longest)
    const patience = this.breaths[turn.who] ? Math.min(2.6, this.breaths[turn.who] + 0.4) : 0, waiting = turn.stream.whole(turn.stream.left)
    this.ears.postMessage({ do: 'verdict', id: turn.id, verdict: turn.stream.verdict, who: turn.who, sure: turn.sure, patience, asks: /\?$/.test(waiting) })
    // Zeigen, dass weiter zugehört wird. Ins Protokoll kommen nur Zahlen.
    if (!this.playing && waiting) this.say(turn.who === 'ich' ? 'Du sprichst' : this.flowing && this.lined ? 'Lies mit, Ton folgt in der Pause' : 'Dein Gegenüber spricht', `… ${waiting.split(' ').slice(-9).join(' ')}`, turn.who)
    if (performance.now() - (turn.noted ?? turn.first) > 5000) {
      turn.noted = performance.now()
      log(`${turn.who} redet seit ${((turn.noted - turn.first) / 1000).toFixed(0)} s, ${waiting ? waiting.split(' ').length : 0} Wörter warten auf das Satzende (${turn.stream.verdict}), Geduld ${patience.toFixed(1)} s`)
    }
  }
  /** Mein Gegenüber höre ich sofort, Satz für Satz. Was ich sage, kommt erst, wenn ich fertig bin: Solange das iPhone
   *  laut spricht, kann es nicht zuhören. */
  sentence(turn, text, over) {
    if (turn.who === 'ich') turn.held.push(text)
    else this.deliver(turn, text, over)
  }

  /** Klingt der Satz fertig, entsteht seine Übersetzung schon auf Verdacht. Bestätigt er sich, ist sie sofort da. */
  foresee(text) {
    if (!text || this.guess?.text === text) return
    this.forget()
    this.guess = { key: ++number, who: 'partner', text }
    this.start(this.guess)
  }
  forget() {
    if (!this.guess) return
    this.whisper('drop', this.guess.key).catch(() => {})
    this.guess = null
  }
  deliver(turn, text, over) {
    let same = this.guess?.text === text ? this.guess : null
    if (turn.who === 'ich') { same = this.mine?.text === text ? this.mine : null; if (same) this.mine = null; else this.scrap() }
    if (turn.who === 'partner') { if (same) this.guess = null; else this.forget() }
    const job = same ? Object.assign(same, { turn, over: over ?? turn.end?.at ?? turn.heardAt, closed: performance.now(), end: turn.end }) : { key: ++number, who: turn.who, text, turn, over: over ?? turn.end?.at ?? turn.heardAt, closed: performance.now(), end: turn.end }
    this.start(job)
    // Der Text erscheint sofort, auch wenn der Ton noch auf eine Pause wartet.
    this.text = this.text.then(async () => { while (!job.translated && !job.failed) await wait(0.01); if (job.translated) bubble(job) })
    this.lined++
    this.output = this.output.then(() => this.running && this.play(job)).catch(error => {
      log(`Fehler: ${error.name ?? ''} ${error.message ?? error}`)
      this.playing = false
      this.ears.postMessage({ do: 'deaf', on: !this.running })
      this.listening()
    }).then(() => { this.lined--; if (!this.lined && !this.playing) return this.home() })
  }

  /** Beim Tonweg „wechsel“ gleich zurück, damit das iPhone wieder selbst zuhört. */
  home() { const { sound } = this; if (this.running && sound.ear && sound.rest !== sound.ear && sound.current !== sound.rest) return sound.route(sound.rest) }

  /** Spricht schon im Voraus, während die vorige Übersetzung noch läuft. So entstehen keine Lücken. */
  start(job) {
    if (job.voice) return
    job.parts = []
    job.voice = this.prepare(job)
    job.voice.catch(error => { job.failed = error })
  }
  async prepare(job) {
    const moved = await this.engine('translate', job.text, ...this.route(job.who).slice(1))
    job.translated = moved.text
    job.moved = moved.time
    const mine = job.who === 'ich', voice = mine ? this.engine : this.whisper
    voice.sounds.set(job.key, part => { if (job.play) job.play(part); else job.parts.push(part) })
    if (!mine) this.making++
    try {
      const made = await voice('speak', job.translated, job.key)
      if (!mine && made.speed && job.translated.split(' ').length > 4) this.pace = made.speed
      return made
    } finally { voice.sounds.delete(job.key); if (!mine) this.making-- }
  }

  async play(job) {
    const { sound } = this, { turn } = job
    if (job.who === 'partner' && sound.ahead() > 0.3 && isSmall(job.text)) { this.whisper('drop', job.key).catch(() => {}); while (!job.translated && !job.failed) await wait(0.01); job.skipped = true; return this.text }
    // Der Text der Übersetzung ist nach wenigen Hundertsteln da, der Ton folgt.
    while (!job.translated && !job.failed) await wait(0.01)
    if (job.failed) throw job.failed
    const mine = job.who === 'ich'
    // Beim Tonweg „wechsel“ hört das iPhone dein Gegenüber kaum, solange die AirPods sprechen. Also erst zu Ende zuhören.
    const apart = !mine && !!sound.ear && sound.rest !== sound.ear, loud = mine || !sound.ear || apart
    // Beim Wechsel des Ausgangs muss erst alles gesprochen sein, sonst landet es am falschen Ort.
    // Schon mehrere Sätze ohne Unterbrechung: auch das ist ein Vortrag.
    if (apart && !job.end) this.flowing = true
    if (loud) await sound.silence()
    // Aus dem Lautsprecher darf nichts kommen, solange noch jemand redet: Das iPhone könnte so lange nicht zuhören.
    // Meine eigene Übersetzung wartet höchstens acht Sekunden, sonst käme sie bei Stimmengewirr nie.
    const patience = performance.now() + (mine ? 8000 : Infinity)
    // Ohne AirPods zählt erst eine deutliche Stille: Zwischen zwei Sätzen eines Vortrags soll das iPhone nicht dazwischenreden.
    const stillness = mine ? 0 : apart ? this.flowing ? 2000 : 700 : this.spoke ? 800 : 2000
    let quiet = job.end ? job.over : performance.now()
    if (this.spoke) quiet = Math.max(quiet, this.spoke)
    while (loud && this.running && performance.now() < patience) {
      if (this.busy || [...this.turns.values()].some(t => t.who !== 'fremd' && performance.now() - t.alive < 10000)) { quiet = performance.now(); this.spoke = 0 }
      else if (performance.now() - quiet >= stillness) break
      await wait(0.05)
    }
    if (!this.running) return
    this.playing = true
    if (mine) this.flowing = false
    this.last = null
    this.say(mine ? 'Das iPhone spricht für dich' : 'Übersetzung für dich', loud && !apart ? 'Bitte kurz warten.' : 'Du hörst sie im Ohr.', loud && !apart ? 'laut' : 'partner')
    // Laut Gesprochenes würde das Mikrofon sonst selbst wieder übersetzen.
    if (loud && !apart) this.ears.postMessage({ do: 'deaf', on: true })
    const before = mine && this.hush || sound.loudness, switched = await sound.route(mine ? sound.speaker : sound.ear)
    this.hush = 0
    let first, peak = 0
    const said = []
    // Ein kleiner Vorrat fängt Schwankungen beim Rechnen ab. Bei Rückstand spricht die Stimme im Ohr etwas schneller.
    let stock = [], stored = 0
    const enough = loud ? 0.5 : Math.min(2, 0.2 + job.translated.length / 14 * Math.max(0, 1.15 - this.pace))
    const faster = loud && !apart ? null : new Faster(24000), tight = new Tight(24000)
    // Lange Sätze gleich etwas zügiger, sonst wartet der nächste.
    const long = job.translated.length > 38
    const out = (part, last) => {
      const speed = !faster ? 1 : sound.ahead() > 1.2 ? 1.7 : sound.ahead() > 0.6 ? 1.55 : sound.ahead() > 0.2 || long ? 1.4 : 1.2
      if (faster) part = faster.push(tight.push(part, last), speed, last)
      if (!part.length) return
      first ??= performance.now() + sound.ahead() * 1000
      if (loud) said.push(part)
      sound.play(part, 24000)
    }
    job.play = ({ sound: part }) => {
      if (stock) { stock.push(part); stored += part.length / 24000; if (stored + sound.ahead() < enough) return; const all = stock; stock = null; return all.forEach(p => out(p)) }
      out(part)
    }
    if (!loud && sound.ahead() > 0) sound.until += 0.08
    job.parts.forEach(job.play)
    const watch = setInterval(() => { peak = Math.max(peak, sound.loudness) }, 30)
    const { speed, seconds, silent } = await job.voice
    stock?.forEach(p => out(p))
    if (faster) out(new Float32Array(0), true)
    if (loud) await sound.silence()
    // Das Mikrofon muss die Stimme aus dem Lautsprecher deutlich hören. Sonst kam sie woanders heraus, etwa im Ohr:
    // neu umschalten und noch einmal sagen. Hilft das nicht, liegt es nicht am Ausgang, dann nicht weiter prüfen.
    const rise = () => 20 * Math.log10((peak + 1e-5) / (before + 1e-5))
    if (mine && sound.ear && !sound.foreign && this.running && !this.deafspeaker && rise() < 6) {
      const was = rise()
      peak = 0
      sound.current = undefined
      await sound.route(sound.speaker)
      said.forEach(part => sound.play(part, 24000))
      await sound.silence()
      this.deafspeaker = rise() < 6
      log(`Aus dem Lautsprecher kam nichts an (${was.toFixed(0)} dB), noch einmal gesprochen: ${rise().toFixed(0)} dB`)
    }
    clearInterval(watch)
    log(`${job.who} (ich ${turn.alike?.me.toFixed(2)}, Gegenüber ${turn.alike?.partner.toFixed(2)}, ${turn.why}), ${job.text.split(/\s+/).length} Wörter, ${job.end ? `Pause ${Math.round(job.closed - job.over)}, Tonfall ${job.end.tone?.toFixed(2)}, vorausgeahnt ${job.end.ahead?.toFixed(2)}/${job.end.brief?.toFixed(2) ?? '–'}` : 'mitten im Reden'}, Durchgang bis ${Math.round(turn.took)}, Übersetzung ${job.moved}, Umschalten ${switched}, Satz klar nach ${Math.round(job.closed - job.over)}, Ton nach ${Math.round(first - job.over)} ms, ${speed.toFixed(1)}-fach, ${seconds?.toFixed(1)} s lang${silent ? `, ${silent}-mal stumm begonnen` : ''}, Vorrat ${sound.ahead().toFixed(1)} s${loud && !apart ? `, Mikrofon ${rise().toFixed(0)} dB lauter` : ''}, ${sound.context.state}`)
    if (!this.running) return
    if (loud) {
      // Kommt gleich noch ein Satz fürs Ohr, bleibt der Ton dort.
      if (apart && this.lined > 1 && !this.turns.size) { this.playing = false; this.spoke = 0; return }
      await wait(0.15)
      await sound.route(sound.rest)
      if (!apart) this.ears.postMessage({ do: 'deaf', on: false })
      this.playing = false
      this.spoke = performance.now()
      return this.listening()
    }
    // Der nächste Satz darf schon angehängt werden. „Ich höre zu“ erscheint erst, wenn wirklich alles gesprochen ist.
    const last = this.last = {}
    sound.silence().then(() => { if (this.last === last && this.running && sound.ahead() <= 0) { this.playing = false; this.listening(); return this.home() } })
  }
}
