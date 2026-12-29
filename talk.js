// Das Gespräch: Wer spricht was, und wohin geht die Übersetzung?
import { isOpen } from './open.js'
import { show, bubble } from './screen.js'
import { log } from './log.js'
const wait = seconds => new Promise(done => setTimeout(done, seconds * 1000))

export class Talk {
  jobs = new Map()
  output = Promise.resolve()
  count = 0
  running = true

  constructor(parts) {
    Object.assign(this, parts)
    this.ears.onmessage = ({ data }) => { if (this.running) this[data.event]?.(data) }
    this.ears.postMessage({ do: 'deaf', on: false })
    log('Gespräch beginnt')
    this.listening()
  }
  stop() {
    this.running = false
    this.ears.postMessage({ do: 'deaf', on: true })
    this.engine('about').then(({ memory }) => log(`Gespräch beendet, Speicher ${memory.join('+')} MB`), () => {})
  }
  say(title, detail, orb) { if (this.running) show({ title, detail, orb, list: true, main: ['Gespräch beenden', this.leave] }) }
  listening() { this.say('Ich höre zu', this.sound.ear ? 'Sprecht einfach.' : 'Keine AirPods gefunden, alles kommt aus dem iPhone.', 'hören') }

  // --- Meldungen vom Gehör ---
  spricht() { if (!this.playing) this.say('Ich höre zu', 'Jemand spricht …', 'hören') }
  /** Kurze Stille: schon rechnen, der Satz ist vielleicht zu Ende. */
  vielleicht({ id, sound, tone, still }) { this.jobs.set(id, { id, key: ++this.count, sound, seconds: sound.length / 16000, tone, over: performance.now() - still * 1000 }) }
  stimme({ id, print }) {
    const job = this.jobs.get(id)
    if (!job) return
    job.print = print
    job.alike = this.people.compare(print)
    job.who = this.people.sure(job.alike)
    this.announce(job)
    job.result = this.understand(job)
    // Beim Gegenüber gleich auf Verdacht sprechen lassen. Geht der Satz weiter, wird es verworfen.
    job.result.then(() => { if (!job.stale && job.who === 'partner') this.start(job) }, () => {})
  }
  weiter({ id }) { const job = this.jobs.get(id); if (job) { job.stale = true; this.jobs.delete(id); if (job.voice && job.who === 'partner') this.whisper('drop', job.key).catch(() => {}) } }
  fertig({ id }) {
    const job = this.jobs.get(id)
    this.jobs.delete(id)
    if (!job?.result) return
    job.closed = performance.now()
    this.start(job)
    this.output = this.output.then(() => this.running && this.deliver(job)).catch(error => {
      log(`Fehler: ${error.name ?? ''} ${error.message ?? error}`)
      this.playing = false
      this.ears.postMessage({ do: 'deaf', on: !this.running })
      this.listening()
    })
  }
  fehler({ text }) { log(`Gehör: ${text}`) }

  /** Zeigt sofort, wen die Seite erkannt hat. */
  announce({ who }) {
    if (this.playing || !who) return
    if (who === 'fremd') return this.say('Ich höre zu', 'Eine andere Stimme habe ich nicht übersetzt.', 'hören')
    this.say(who === 'ich' ? 'Du sprichst' : 'Dein Gegenüber spricht', '', who)
    if (who === 'ich') this.sound.arm()?.catch(() => {})
  }

  async understand(job) {
    const voice = !!job.who
    const heard = voice ? await this.engine('recognize', job.sound, job.who === 'ich' ? 'de' : 'en') : await this.engine('recognizeEither', job.sound, ['de', 'en'])
    if (job.stale) return
    const loudness = Math.sqrt(job.sound.reduce((sum, x) => sum + x * x, 0) / job.sound.length)
    if (!voice) {
      job.who = this.people.byLanguage(job.alike, heard.language === 'de', job.seconds, loudness)
      job.why = `Sprache ${heard.language}, Vorsprung ${heard.lead.toFixed(2)}`
      this.announce(job)
    }
    this.people.learn(job.who, job.print, job.alike, job.seconds, loudness)
    if (job.who === 'fremd') return
    const [from, to] = job.who === 'ich' ? ['de', 'en'] : ['en', 'de']
    job.text = heard.text
    job.heard = heard.time
    if (!/\p{L}/u.test(job.text)) return
    job.verdict = isOpen(job.text, from) ? 'offen' : 'ganz'
    this.ears.postMessage({ do: 'verdict', id: job.id, verdict: job.verdict, who: job.who })
    const moved = await this.engine('translate', job.text, `${from}-${to}`)
    job.translated = moved.text
    job.moved = moved.time
  }

  /** Spricht schon im Voraus, während die vorige Übersetzung noch läuft. So entstehen keine Lücken. */
  start(job) {
    if (job.voice) return
    job.voice = this.prepare(job)
    job.voice.catch(() => {})
  }
  async prepare(job) {
    await job.result
    if (!job.translated) return
    const mine = job.who === 'ich', voice = mine ? this.engine : this.whisper
    job.parts = []
    voice.sounds.set(job.key, part => { if (job.play) job.play(part); else job.parts.push(part) })
    // Hängt das Ohr hinterher, etwas schneller sprechen.
    const behind = this.sound.ahead() + this.waiting
    const guess = job.translated.length / 16
    this.waiting += guess
    const hurry = behind > 5 ? [1.4, 4] : behind > 2 ? [1.25, 4] : [1.15, 5]
    try { return await voice('speak', job.translated, ...(mine ? [job.key] : ['de', job.key, ...hurry])) } finally {
      this.waiting -= guess
      voice.sounds.delete(job.key)
    }
  }
  waiting = 0

  async deliver(job) {
    await job.result
    const { sound } = this, who = `${job.who} (ich ${job.alike.me.toFixed(2)}, Gegenüber ${job.alike.partner.toFixed(2)}, ${job.why ?? 'Stimme'}), ${job.seconds.toFixed(1)} s`
    if (!job.translated) { log(`${who}: übergangen`); return job.who !== 'fremd' && !this.playing && this.listening() }
    bubble(job)
    const mine = job.who === 'ich', loud = mine || !sound.ear
    // Beim Wechsel des Ausgangs muss erst alles gesprochen sein, sonst landet es am falschen Ort.
    if (loud) await sound.silence()
    if (!this.running) return
    this.playing = true
    this.turn = null
    this.say(mine ? 'Das iPhone spricht für dich' : 'Übersetzung für dich', loud ? 'Bitte kurz warten.' : 'Du hörst sie im Ohr.', loud ? 'laut' : 'partner')
    // Laut Gesprochenes würde das Mikrofon sonst selbst wieder übersetzen.
    if (loud) this.ears.postMessage({ do: 'deaf', on: true })
    const before = sound.loudness, switched = await sound.route(mine ? sound.speaker : sound.ear)
    let first, peak = 0
    job.play = ({ sound: part, rate }) => { first ??= performance.now() + sound.ahead() * 1000; sound.play(part, rate) }
    if (!loud && sound.ahead() > 0) sound.until += 0.12
    job.parts.forEach(job.play)
    const watch = setInterval(() => { peak = Math.max(peak, sound.loudness) }, 30)
    const { speed } = await job.voice
    if (loud) await sound.silence()
    clearInterval(watch)
    log(`${who}, Tonfall ${job.tone.toFixed(2)}, Text ${job.verdict}, ${job.text.split(/\s+/).length} Wörter, Satzende ${Math.round(job.closed - job.over)}, Erkennung ${job.heard}, Übersetzung ${job.moved}, Umschalten ${switched}, Ton nach ${Math.round(first - job.over)} ms, ${speed.toFixed(1)}-fach, Vorrat ${sound.ahead().toFixed(1)} s${loud ? `, Mikrofon ${(20 * Math.log10((peak + 1e-5) / (before + 1e-5))).toFixed(0)} dB lauter` : ''}, ${sound.context.state}`)
    if (!this.running) return
    if (loud) {
      await wait(0.15)
      await sound.route(sound.ear)
      this.ears.postMessage({ do: 'deaf', on: false })
      this.playing = false
      return this.listening()
    }
    // Der nächste Satz darf schon angehängt werden. „Ich höre zu“ erscheint erst, wenn wirklich alles gesprochen ist.
    const turn = this.turn = {}
    sound.silence().then(() => { if (this.turn === turn && this.running && sound.ahead() <= 0) { this.playing = false; this.listening() } })
  }
}
