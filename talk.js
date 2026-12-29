// Das Gespräch: Wer spricht was, und wohin geht die Übersetzung?
import { isOpen } from './open.js'
import { show, bubble } from './screen.js'
import { log } from './log.js'
const wait = seconds => new Promise(done => setTimeout(done, seconds * 1000))

export class Talk {
  jobs = new Map()
  output = Promise.resolve()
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
  vielleicht({ id, sound }) { this.jobs.set(id, { id, sound, seconds: sound.length / 16000, over: performance.now() - 260 }) }
  stimme({ id, print }) {
    const job = this.jobs.get(id)
    if (!job) return
    job.print = print
    job.alike = this.people.compare(print)
    job.who = this.people.sure(job.alike)
    this.announce(job)
    job.result = this.understand(job)
    job.result.catch(() => {})
  }
  weiter({ id }) { const job = this.jobs.get(id); if (job) { job.stale = true; this.jobs.delete(id) } }
  fertig({ id }) {
    const job = this.jobs.get(id)
    this.jobs.delete(id)
    if (!job?.result) return
    job.closed = performance.now()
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
    if (isOpen(job.text, from)) this.ears.postMessage({ do: 'open', id: job.id })
    const moved = await this.engine('translate', job.text, `${from}-${to}`)
    job.translated = moved.text
    job.moved = moved.time
  }

  async deliver(job) {
    await job.result
    const { sound } = this, who = `${job.who} (ich ${job.alike.me.toFixed(2)}, Gegenüber ${job.alike.partner.toFixed(2)}, ${job.why ?? 'Stimme'}), ${job.seconds.toFixed(1)} s`
    if (!job.translated) { log(`${who}: übergangen`); return job.who !== 'fremd' && this.listening() }
    bubble(job)
    const mine = job.who === 'ich', loud = mine || !sound.ear, voice = mine ? this.engine : this.whisper
    this.playing = true
    this.say(mine ? 'Das iPhone spricht für dich' : 'Übersetzung für dich', loud ? 'Bitte kurz warten.' : 'Du hörst sie im Ohr.', loud ? 'laut' : 'partner')
    // Laut Gesprochenes würde das Mikrofon sonst selbst wieder übersetzen.
    if (loud) this.ears.postMessage({ do: 'deaf', on: true })
    const before = sound.loudness
    let first, peak = 0, pending = []
    const play = ({ sound: part, rate }) => { first ??= performance.now(); sound.play(part, rate) }
    voice.sounds.set(job.id, data => pending ? pending.push(data) : play(data))
    const speaking = voice('speak', job.translated, ...(mine ? [job.id] : ['de', job.id]))
    speaking.catch(() => {})
    const switched = await sound.route(mine ? sound.speaker : sound.ear)
    pending.forEach(play); pending = null
    log(`Ausgang ${(mine ? sound.speaker : sound.ear)?.label ?? 'fest'}`)
    const watch = setInterval(() => { peak = Math.max(peak, sound.loudness) }, 30)
    const { speed } = await speaking.finally(() => voice.sounds.delete(job.id))
    await sound.silence()
    clearInterval(watch)
    log(`${who}, Satzende ${Math.round(job.closed - job.over)}, Erkennung ${job.heard}, Übersetzung ${job.moved}, Umschalten ${switched}, Ton nach ${Math.round(first - job.over)} ms, ${speed.toFixed(1)}-fach${loud ? `, Mikrofon ${(20 * Math.log10((peak + 1e-5) / (before + 1e-5))).toFixed(0)} dB lauter` : ''}, ${sound.context.state}`)
    if (!this.running) return
    if (loud) {
      await wait(0.15)
      await sound.route(sound.ear)
      this.ears.postMessage({ do: 'deaf', on: false })
    }
    this.playing = false
    this.listening()
  }
}
