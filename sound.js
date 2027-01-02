// Mikrofon, Ausgänge und Abspielen. Safari kennt für die ganze Seite nur einen Ausgang, deshalb wird umgeschaltet:
// im Ruhezustand die AirPods, für das Gegenüber der Lautsprecher des iPhones.
import { log } from './log.js'

const wait = seconds => new Promise(done => setTimeout(done, seconds * 1000))

function clip(seconds) {
  const count = Math.round(24000 * seconds), view = new DataView(new ArrayBuffer(44 + count * 2))
  const text = (at, value) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF'); view.setUint32(4, 36 + count * 2, true); text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, 24000, true); view.setUint32(28, 48000, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  text(36, 'data'); view.setUint32(40, count * 2, true)
  for (let i = 0; i < count; i++) view.setInt16(44 + i * 2, Math.sin(i / 3) * 30, true)
  return URL.createObjectURL(new Blob([view.buffer], { type: 'audio/wav' }))
}

function biquad(kind, frequency, q, decibel, rate) {
  const w = 2 * Math.PI * frequency / rate, c = Math.cos(w), alpha = Math.sin(w) / (2 * q), A = 10 ** (decibel / 40)
  const [b0, b1, b2, a0, a1, a2] = kind === 'high'
    ? [(1 + c) / 2, -1 - c, (1 + c) / 2, 1 + alpha, -2 * c, 1 - alpha]
    : [1 + alpha * A, -2 * c, 1 - alpha * A, 1 + alpha / A, -2 * c, 1 - alpha / A]
  return { b0: b0 / a0, b1: b1 / a0, b2: b2 / a0, a1: a1 / a0, a2: a2 / a0, z1: 0, z2: 0 }
}

const PITCH = 1046
/** Wie stark ist der Messton in dem Gehörten? Der lauteste Abschnitt von einer Zehntelsekunde zählt. */
function strength(parts) {
  let best = 0
  const all = parts.flatMap(p => [...p]), size = 1600, w = 2 * Math.cos(2 * Math.PI * PITCH / 16000)
  for (let at = 0; at + size <= all.length; at += 400) {
    let a = 0, b = 0
    for (let i = at; i < at + size; i++) { const c = all[i] + w * a - b; b = a; a = c }
    best = Math.max(best, Math.sqrt(Math.max(0, a * a + b * b - w * a * b)) * 2 / size)
  }
  return best
}

export class Sound {
  /** Wie der Ton ins Ohr kommt, während das iPhone selbst zuhört. Gibt Safari den Ton auf die AirPods, nimmt es oft auch
   *  deren Mikrofon, und das hört dein Gegenüber kaum (Protokoll vom 31.12.). Welcher Weg hält, misst `settle`.
   *  offen: keinen Ausgang wählen, das iPhone entscheidet. Steht vorn, weil eine frühere Wahl nachwirken kann.
   *  gewählt: AirPods als Ausgang wählen.
   *  nachgewählt: AirPods wählen und danach das iPhone-Mikrofon neu öffnen, die letzte Wahl gilt (WebKit: setPreferredInput).
   *  sprachmodus: wie offen, aber mit der Aufbereitung von Safari, das schaltet die Tonsitzung auf „VideoChat“.
   *  wechsel: hält immer, denn die AirPods sind nur an, solange dort gesprochen wird. */
  static ways = ['offen', 'gewählt', 'nachgewählt', 'sprachmodus', 'wechsel']
  static way = Sound.ways.find(way => way === localStorage.getItem('tonweg-20'))
  /** Ohne die Aufbereitung von Safari, denn die schaltet um und macht leiser. Nur ein Tonweg braucht sie. */
  static get plain() { const on = Sound.way === 'sprachmodus'; return { echoCancellation: on, noiseSuppression: false, autoGainControl: false } }
  static choose(way) { Sound.way = way; localStorage.setItem('tonweg-20', way) }
  /** So oft wechselte Safari seit dem Laden der Seite von selbst auf das Mikrofon der AirPods. */
  static jumps = 0
  /** Endet dieses fast stille Stück, erlaubt Safari eine Sekunde lang die Wahl des Ausgangs, auch ohne Antippen. */
  key = new Audio(clip(0.06))
  switcher = new Audio(clip(0.06))
  onsound = () => {}
  loudness = 0
  nodes = new Set()
  /** Wer die 16000er Stücke außerdem bekommt. */
  others = new Set()

  /** Muss beim Antippen aufgerufen werden. */
  async open() {
    this.context = new AudioContext()
    this.context.resume()
    this.key.play().catch(() => {}); this.switcher.play().catch(() => {})
    navigator.wakeLock?.request('screen').then(lock => { this.lock = lock }, () => {})
    this.changed = () => this.look().catch(() => {})
    navigator.mediaDevices.addEventListener?.('devicechange', this.changed)
    const raw = await this.own()
    await this.context.audioWorklet.addModule('listen.js')
    if (this.closed) { this.close(); throw Object.assign(new Error('Beim Öffnen verlassen'), { left: true }) }
    this.listen()
    // Kommt nichts an, der Reihe nach alles versuchen, was die Seite selbst tun kann.
    this.tries = [await this.check()]
    for (const [audio, fresh] of [[raw], [true], [raw, true]]) {
      if (this.tries.at(-1) === 'gut' || this.closed) break
      await this.microphone(audio)
      if (fresh) {
        this.context.close().catch(() => {})
        this.nodes.clear()
        this.context = new AudioContext()
        await this.context.audioWorklet.addModule('listen.js')
      }
      await this.awake()
      this.listen()
      this.tries.push(await this.check())
    }
    await this.look()
    return this.state()
  }

  state() {
    const track = this.stream.getAudioTracks()[0]
    return { inputs: this.inputs, foreign: this.foreign, microphone: track.label, ear: this.ear?.label, silent: this.tries.at(-1) !== 'gut', tries: this.tries.join(', ') }
  }

  /** Hört gerade das Mikrofon der AirPods zu? */
  get foreign() { return /airpods/i.test(this.stream?.getAudioTracks()[0]?.label ?? '') }

  /** Läuft alles noch? Dann muss für den nächsten Schritt nichts neu geöffnet werden. Jedes neue Öffnen ist für das
   *  iPhone ein Anlass, Mikrofon und Ausgang selbst neu zu wählen. */
  get ready() {
    const track = this.stream?.getAudioTracks()[0]
    return !this.closed && this.context?.state === 'running' && track?.readyState === 'live' && !track.muted && performance.now() - this.alive < 1000 && (!this.foreign || Sound.jumps > 1)
  }

  /** Hier ruht der Ausgang, solange niemand übersetzt wird. */
  get rest() { return this.ear && Sound.way === 'wechsel' ? this.speaker : this.ear }

  /** Safari hält ein gewähltes Mikrofon nur fest, wenn beim Öffnen gerade ein anderes galt. War es schon das übliche,
   *  merkt es sich „Standard“ und wandert später mit den AirPods mit (WebKit: setPreferredMicrophoneID, isDefault).
   *  Das übliche steht in der Liste vorn. Deshalb zuerst kurz die AirPods öffnen und dann das iPhone. */
  async pin() {
    const list = async () => (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput')
    const { plain } = Sound
    let inputs = await list()
    const other = inputs.find(d => /airpods/i.test(d.label)), own = inputs.find(d => /iphone/i.test(d.label))
    if (!other || !own) return false
    if (inputs[0] !== other) {
      await this.microphone({ ...plain, deviceId: { exact: other.deviceId } })
      for (let i = 0; i < 8 && !this.closed; i++) { inputs = await list(); if (/airpods/i.test(inputs[0]?.label)) break; await wait(0.1) }
    }
    const first = /airpods/i.test(inputs[0]?.label)
    await this.microphone({ ...plain, deviceId: { exact: own.deviceId } })
    Sound.known = own.deviceId
    this.listen()
    await this.awake()
    this.current = undefined
    return this.pinned = first
  }

  /** Misst vor dem Gespräch, auf welchem Weg der Ton im Ohr ankommt und das iPhone trotzdem selbst zuhört. Beim ersten Mal
   *  einige Sekunden, danach wird nur der gemerkte Weg kurz nachgeprüft. */
  async settle(byHand = false) {
    if (byHand) { Sound.way = undefined; await this.reopen(); this.pinned = true }
    if (!this.ear || !this.speaker || Sound.way === 'wechsel') return
    const begin = performance.now(), told = [], known = !!Sound.way
    this.settling = true
    let tried = false
    try {
      // Der Weg ist bekannt: nur noch hinschalten und kurz nachsehen, ob das Mikrofon bleibt.
      if (Sound.way) {
        const pinned = this.pinned || await this.pin()
        if (await this.route(this.ear) >= 0) {
          for (let i = 0; i < 6 && !this.foreign; i++) await wait(0.1)
          if (!this.foreign) { told.push(`gemerkt${pinned ? '' : ' (Mikrofon nicht festgehalten)'}`); told.push(await this.flows()); return }
        }
        told.push('gemerkter Weg hält nicht mehr')
      }
      // Hielt der gemerkte Weg nicht, nicht noch einmal lange messen, sondern gleich den sicheren nehmen.
      for (const way of known ? [] : Sound.ways.slice(0, -1)) {
        const mode = Sound.plain.echoCancellation
        Sound.way = way
        if (tried && mode !== Sound.plain.echoCancellation) { const { pinned } = this; await this.reopen(); this.pinned = pinned }
        // Einmal festhalten genügt, auch wenn das Mikrofon seitdem gesprungen ist: Safari behält die Wahl.
        const pinned = tried ? this.pinned : this.pinned || await this.pin()
        tried = true
        // Einmal hin und zurück, wie später im Gespräch: Manchmal springt das Mikrofon erst beim zweiten Wechsel.
        // Der Ausgang steht schon auf den AirPods, aber noch nach dem vorigen Weg. Ohne dies würde der neue gar nicht geschaltet.
        this.current = undefined
        let result = await this.holds()
        if (result === 'hält') { await this.route(this.speaker); result = await this.holds() }
        told.push(`${way}${pinned ? '' : ' (Mikrofon nicht festgehalten)'}: ${result}, ${this.context.sampleRate} Hz`)
        if (this.closed) return
        if (result === 'hält') { Sound.choose(way); told.push(await this.flows()); return }
      }
      const mode = Sound.plain.echoCancellation
      Sound.choose('wechsel')
      // Erst das Mikrofon, dann der Ausgang: Ein neu geöffnetes Mikrofon kann den Ton wieder auf die AirPods ziehen.
      if (mode) await this.reopen()
      this.current = undefined
      await this.route(this.speaker)
      for (let i = 0; i < 10 && this.foreign && !this.closed; i++) await wait(0.1)
      told.push(`wechsel: im Ruhezustand ${this.stream.getAudioTracks()[0].label}`)
    } finally {
      this.settling = false
      this.jumped = undefined
      log(`Tonweg „${Sound.way}“${byHand ? ' (Audioeingang von Hand gewählt)' : ''} nach ${((performance.now() - begin) / 1000).toFixed(1)} s. ${told.join('; ')}`)
    }
  }
  /** Schaltet aufs Ohr und prüft: Bleibt das iPhone-Mikrofon an, und kommt der Ton wirklich nicht aus dem Lautsprecher? */
  async holds() {
    if (await this.route(this.ear) < 0) return 'Umschalten ging nicht'
    for (let i = 0; i < 9; i++) { if (this.foreign) return 'Mikrofon springt auf die AirPods'; await wait(0.1) }
    // Ein stummes Mikrofon hört auch den Messton nicht und sähe aus wie ein guter Weg.
    await this.flows()
    const tone = async () => {
      const heard = [], end = this.tap(16000, part => heard.push(part))
      await wait(0.3)
      const quiet = strength(heard.splice(0))
      this.chime()
      await wait(0.75)
      end()
      return 20 * Math.log10((strength(heard) + 1e-6) / (quiet + 1e-6))
    }
    let rise = await tone()
    // Gerade gesprochen? Dann noch einmal, bevor ein guter Weg verworfen wird.
    if (rise > 15 && rise < 40) rise = Math.min(rise, await tone())
    if (this.foreign) return 'Mikrofon springt auf die AirPods'
    if (rise > 15) return `Ton kommt aus dem Lautsprecher (${rise.toFixed(0)} dB)`
    return performance.now() - this.alive < 500 ? 'hält' : 'Mikrofon stumm'
  }
  /** Nach dem Wechsel zurück auf die AirPods verstummte das Mikrofon am iPhone (Protokoll vom 02.01.). Das Gespräch beginnt
   *  deshalb erst, wenn wieder etwas ankommt. */
  async flows() {
    const since = performance.now()
    this.alive = since
    this.watched = this.mute = undefined
    while (!this.closed && performance.now() - since < 12000) { await wait(0.05); if (this.alive > since && !this.reviving) break; this.watch() }
    return `Mikrofon liefert nach ${Math.round(performance.now() - since)} ms`
  }
  /** Kurzer leiser Ton zum Messen, im Ohr heißt er zugleich: Es geht los. */
  chime() {
    const { context } = this, node = context.createOscillator(), gain = context.createGain(), at = Math.max(this.until ?? 0, context.currentTime) + 0.03
    node.frequency.value = PITCH
    gain.gain.setValueAtTime(0, at); gain.gain.linearRampToValueAtTime(0.12, at + 0.03); gain.gain.setValueAtTime(0.12, at + 0.25); gain.gain.linearRampToValueAtTime(0, at + 0.3)
    node.connect(gain).connect(context.destination)
    node.start(at); node.stop(at + 0.32)
    this.until = at + 0.32
  }
  /** Öffnet das Mikrofon des Geräts. Das der AirPods hört dein Gegenüber schlechter. Trotzdem gibt es höchstens zwei
   *  Versuche: Prototyp 17 kämpfte bis zu acht Sekunden darum, war so lange taub, und Safari sprang gleich wieder zurück. */
  async own() {
    const { plain } = Sound, session = navigator.audioSession
    let raw = plain
    // Kennt die Seite das Mikrofon schon, gleich dieses. Der Umweg über „irgendeins“ schaltet sonst das der AirPods ein.
    if (Sound.known) await this.microphone({ ...plain, deviceId: { exact: Sound.known } }).catch(error => { if (error.refused) throw error; Sound.known = undefined })
    // Ist es gleich das richtige, genügt das. Jedes weitere Öffnen macht das iPhone mehrere Sekunden taub.
    if (Sound.known && !this.foreign) return { ...plain, deviceId: { exact: Sound.known } }
    if (!Sound.known) await this.microphone(true)
    for (let i = 0; i < 2 && !this.closed && !(i && Sound.jumps > 1); i++) {
      const inputs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audioinput')
      const own = inputs.find(d => /iphone|macbook|imac|eingebaut|built.?in/i.test(d.label)) ?? inputs.find(d => d.deviceId && d.deviceId === Sound.known)
      const label = () => this.stream.getAudioTracks()[0].label
      // Ohne die Aufbereitung von Safari, denn die schaltet um und macht leiser. Dafür ist das Signal schwach.
      raw = { ...plain, ...(own && { deviceId: { exact: own.deviceId } }) }
      if (own) {
        // Bleibt das iPhone stur bei den AirPods, hilft es, die Tonsitzung einmal ganz loszulassen.
        if (i) {
          this.stream.getTracks().forEach(track => track.stop())
          if (session) try { session.type = 'playback'; await wait(0.4); session.type = 'play-and-record' } catch {}
          await wait(0.3)
        }
        await this.microphone(raw)
        if (!/airpods/i.test(label())) { Sound.known = own.deviceId; if (i) log(`iPhone-Mikrofon beim ${i + 1}. Versuch`); break }
      } else if (inputs.length < 2 && !/airpods/i.test(inputs[0]?.label ?? '')) { await this.microphone(raw); break }
      await wait(0.25)
    }
    return raw
  }

  /** Welche Ein- und Ausgänge gibt es gerade? AirPods kommen und gehen, auch mitten im Gespräch. */
  async look() {
    const devices = await navigator.mediaDevices.enumerateDevices()
    if (this.closed) return
    this.inputs = devices.filter(d => d.kind === 'audioinput').map(d => d.label || '?').join(' | ')
    // „Standard - Lautsprecher“ heißt nur, was gerade gilt, und ändert sich beim Umschalten. Immer den festen Eintrag nehmen.
    const outputs = devices.filter(d => d.kind === 'audiooutput'), fixed = outputs.filter(d => d.deviceId !== 'default' && !/^(standard|default)\b/i.test(d.label))
    const had = this.ear?.deviceId, speaker = fixed.find(d => /lautsprecher|speaker/i.test(d.label)) ?? outputs.find(d => /lautsprecher|speaker/i.test(d.label))
    this.ear = fixed.find(d => /airpods/i.test(d.label)) ?? fixed.find(d => d.deviceId !== speaker?.deviceId && !/lautsprecher|speaker|empfänger|receiver/i.test(d.label))
    this.speaker = speaker
    this.jump()
    if (had === this.ear?.deviceId) return
    // Beim Einsetzen und Herausnehmen wählt das iPhone den Ausgang selbst. Was vorher galt, gilt nicht mehr.
    this.current = undefined
    if (this.told) log(this.ear ? `${this.ear.label} verbunden` : 'AirPods getrennt')
    this.told = true
    this.onear?.()
    if (this.talking) this.onway?.()
  }

  /** Safari springt manchmal selbst auf das Mikrofon der AirPods. Es hört ohne Lücke weiter, also nicht neu öffnen. */
  jump() {
    // Mitten im Umschalten gilt das Mikrofon noch nicht.
    if (this.moving || this.jumped === this.foreign) return
    this.jumped = this.foreign
    if (this.foreign) {
      Sound.jumps++
      if (!this.settling) log(`Safari hört jetzt über die AirPods (Tonweg „${Sound.way ?? '–'}“, Ausgang ${this.current?.label ?? '?'})`)
      // Der gemessene Weg hält doch nicht: ab jetzt die AirPods nur noch, solange dort gesprochen wird.
      if (!this.settling && this.talking && this.ear && this.speaker && Sound.way !== 'wechsel') { Sound.choose('wechsel'); log('Ab jetzt Tonweg „wechsel“'); this.onway?.() }
    }
    this.onjump?.()
  }

  /** Öffnet dasselbe Mikrofon des iPhones noch einmal, ohne den Ausgang anzufassen. */
  async reopen() {
    await this.microphone({ ...Sound.plain, ...(Sound.known && { deviceId: { exact: Sound.known } }) })
    this.nodes.forEach(node => { node.port.onmessage = null })
    this.nodes.clear()
    await this.awake()
    this.listen()
    this.alive = performance.now()
  }

  async microphone(audio) {
    this.jumped = this.pinned = false
    this.stream?.getTracks().forEach(track => track.stop())
    try { this.stream = await navigator.mediaDevices.getUserMedia({ audio }) } catch (error) { throw Object.assign(new Error(`Mikrofon: ${error.name} ${error.message}`), { refused: error.name === 'NotAllowedError' }) }
  }

  listen() {
    this.source?.disconnect()
    this.source = this.context.createMediaStreamSource(this.stream)
    this.loudness = 0
    this.blocks = this.counted = 0
    this.hearing = false
    this.tap(16000, sound => {
      this.blocks++
      let sum = 0
      for (const x of sound) sum += x * x
      this.loudness = Math.sqrt(sum / sound.length)
      if (sum > 0) { this.alive = performance.now(); this.counted = this.blocks }
      this.onsound(sound)
      for (const use of this.others) use(sound)
    })
    this.hearing = true
  }

  /** Ein echtes Mikrofon rauscht immer ein wenig. Genau null heißt: Es kommt nichts an. Das Ergebnis steht im Protokoll. */
  async check() {
    for (let i = 0; i < 38; i++) { if (this.loudness > 0) return 'gut'; await wait(0.04) }
    const track = this.stream.getAudioTracks()[0]
    return `nichts (${this.context.state}, ${this.blocks} Blöcke, ${track.readyState}${track.muted ? ', stumm geschaltet' : ''}${this.broken ? ', Umrechner gestoppt' : ''})`
  }

  /** Schaltet das iPhone das Mikrofon mitten im Gespräch stumm, kommt nur noch genau null an oder gar nichts mehr.
   *  Zuerst nur neu anschließen, das kostet nichts. Erst wenn das nicht hilft, neu öffnen, das dauert am iPhone Sekunden. */
  watch() {
    this.jump()
    const now = performance.now(), gap = now - (this.watched ?? now)
    this.watched = now
    if (this.reviving) return
    // Stand die ganze Seite still, konnte auch kein Ton ankommen. Das ist kein Ausfall des Mikrofons.
    if (gap > 1500) { log(`Seite stand ${Math.round(gap)} ms still`); this.alive = Math.max(this.alive, now - 300); return }
    // Während Safari umschaltet, schweigt das Mikrofon immer, am iPhone bis zu vier Sekunden, und kommt von selbst wieder
    // (Tonprüfung vom 02.01.: 46 von 46). Prototyp 20 hielt das für einen Ausfall und öffnete neu. Erst das machte taub.
    if (this.turning) { this.alive = now; return }
    const silent = now - this.alive
    if (this.mute && silent < 500) { log(`Mikrofon ist nach ${Math.round(this.alive - this.mute.since)} ms wieder da, ohne neu zu öffnen`); this.mute = undefined }
    if (silent > 2500 && !this.mute) {
      this.mute = { since: this.alive }
      log(`Mikrofon schweigt, ${this.blocks - (this.counted ?? 0)} leere Blöcke, Ausgang ${this.current?.label ?? '?'}, ${Math.round(now - (this.switched ?? now))} ms nach dem Umschalten: neu angeschlossen`)
      this.nodes.forEach(node => { node.port.onmessage = null })
      this.nodes.clear()
      this.awake()
      return this.listen()
    }
    if (silent < 5000) return
    this.mute = undefined
    const track = this.stream.getAudioTracks()[0]
    return this.revive(`Mikrofon liefert nichts mehr (${this.context.state}, ${track.readyState}${track.muted ? ', stumm geschaltet' : ''})`)
  }
  async revive(reason) {
    if (this.closed || this.reviving) return
    this.reviving = true
    const track = this.stream.getAudioTracks()[0], since = performance.now()
    // Verstummte es durch das Zurückschalten, geschieht das wohl jedes Mal. Dann künftig nicht erst darauf warten.
    if (since - this.switched < 7000 && this.current === this.ear && !this.dies) { this.dies = true; log('Künftig nach jedem Zurückschalten gleich neu öffnen') }
    log(`${reason}, wird neu geöffnet`)
    try {
      await this.awake()
      const { deviceId } = track.getSettings()
      if (deviceId) Sound.known ??= deviceId
      // Verstummt es auf den AirPods, dann bei dem bleiben, was Safari selbst wählt, statt wieder dagegen anzukämpfen.
      if (this.foreign) await this.microphone(Sound.plain)
      else await this.own()
      if (this.closed) return this.stream.getTracks().forEach(t => t.stop())
      this.nodes.forEach(node => { node.port.onmessage = null })
      this.nodes.clear()
      this.listen()
      // Das Öffnen kann auch den Ausgang verstellt haben.
      this.current = undefined
      this.onway?.()
      log(`Mikrofon neu geöffnet: ${await this.check()}, ${Math.round(performance.now() - since)} ms`)
    } catch (error) { log(`Mikrofon ließ sich nicht neu öffnen: ${error.message}`) }
    // Klappt es nicht gleich, in einigen Sekunden noch einmal.
    this.alive = Math.max(this.alive, performance.now())
    this.watched = performance.now()
    this.reviving = false
  }

  /** Hört zusätzlich mit einer anderen Abtastrate mit. Gibt eine Funktion zum Beenden zurück. */
  tap(rate, use) {
    // Am Mikrofon selbst nichts an- und abstecken, solange das Gehör daran hängt.
    if (rate === 16000 && this.hearing) { this.others.add(use); return () => this.others.delete(use) }
    const node = new AudioWorkletNode(this.context, 'listen', { numberOfOutputs: 0, processorOptions: { rate } })
    node.port.onmessage = ({ data }) => use(data)
    node.onprocessorerror = () => { this.broken = true }
    this.source.connect(node)
    // Ohne Verweis räumt der Browser den Knoten irgendwann weg.
    this.nodes.add(node)
    // Nicht abstecken, nur beenden: In Safari verstummte danach vermutlich auch das Gehör (Protokoll vom 02.01.).
    return () => { this.nodes.delete(node); node.port.onmessage = null; node.port.postMessage('ende') }
  }

  /** Bereitet das Umschalten vor. Kostet 0,2 s und stört nicht, deshalb schon auf Verdacht. */
  arm() {
    if (this.arming || performance.now() - this.armed < 600) return this.arming
    return this.arming = new Promise((done, fail) => {
      this.key.onended = () => { this.armed = performance.now(); done() }
      setTimeout(() => fail(new Error('Umschalten klemmt')), 2500)
      this.key.currentTime = 0
      this.key.play().catch(fail)
    }).finally(() => { this.arming = null })
  }

  /** Nie zwei Wechsel zugleich. */
  route(device) { return this.routing = (this.routing ?? Promise.resolve()).then(() => this.move(device)) }
  async move(device) {
    if (!device || this.current?.deviceId === device.deviceId) return 0
    const begin = performance.now(), again = Sound.way === 'nachgewählt' && device === this.ear
    this.moving = again
    try { return await this.turn(device, begin, again) } finally { this.moving = false }
  }
  async turn(device, begin, again) {
    this.turning = true
    try { return await this.aim(device, begin, again) } finally { this.turning = false; this.alive = Math.max(this.alive ?? 0, performance.now() - 200) }
  }
  async aim(device, begin, again) {
    for (let i = 0; ; i++) {
      try { await this.arm(); await this.switcher.setSinkId(['offen', 'sprachmodus'].includes(Sound.way) && device === this.ear ? '' : device.deviceId); break } catch (error) {
        // Ohne AirPods gibt es ohnehin nur den Lautsprecher.
        if (i === 2 || this.closed) { log(`Umschalten auf ${device.label} ging nicht: ${error.name} ${error.message}`); if (!this.ear) break; return -1 }
        this.armed = 0
        await wait(0.15)
      }
    }
    const back = this.current === this.speaker && device === this.ear
    this.current = device
    this.switched = performance.now()
    if (again || (this.dies && back)) await this.reopen()
    await this.awake()
    // Gleich nach dem Umschalten verschluckt das iPhone den Anfang.
    this.until = Math.max(this.until ?? 0, this.context.currentTime + 0.25)
    return Math.round(performance.now() - begin)
  }

  async awake() {
    if (this.context.state !== 'running') await Promise.race([this.context.resume(), wait(0.5)])
  }

  play(sound, rate = 24000) {
    if (this.closed) return
    const { context } = this, buffer = context.createBuffer(1, sound.length, rate)
    buffer.copyToChannel(this.louder(sound, rate), 0)
    const node = context.createBufferSource()
    node.buffer = buffer
    node.connect(context.destination)
    this.until = Math.max(this.until ?? 0, context.currentTime + 0.03)
    node.start(this.until)
    this.until += buffer.duration
  }

  /** So viele Sekunden sind noch nicht gesprochen. */
  ahead() { return this.closed ? 0 : Math.max(0, (this.until ?? 0) - this.context.currentTime) }

  /** Übliche Lautstärke je Stimme. Die beiden Stimmen haben verschiedene Abtastraten. */
  usual = {}

  /** Bringt jede Stimme auf dieselbe Lautstärke. Aus dem kleinen Lautsprecher zählen vor allem die Mitten: Tiefen, die er
   *  ohnehin nicht schafft, kosten nur Reserve. Spitzen werden weich begrenzt statt abgeschnitten. */
  louder(sound, rate) {
    const loud = this.current?.deviceId === this.speaker?.deviceId || !this.ear
    if (loud) sound = this.shape(sound, rate)
    const step = Math.round(rate / 50), usual = this.usual, name = `${rate}${loud}`
    for (let at = 0; at + step <= sound.length; at += step) {
      let sum = 0
      for (let i = at; i < at + step; i++) sum += sound[i] * sound[i]
      const now = Math.sqrt(sum / step)
      // Nur gesprochene Stellen zählen, Pausen nicht.
      if (now > 0.015) usual[name] = usual[name] ? usual[name] * 0.97 + now * 0.03 : now
    }
    const gain = Math.min(12, 0.2 / (usual[name] ?? 0.1))
    if (!loud) return sound.map(x => Math.tanh(x * gain) * 0.98)
    // Leise Laute anheben, laute halten: klingt aus dem iPhone viel lauter, ohne zu verzerren.
    const release = Math.exp(-1 / (rate * 0.08))
    let height = this.height ?? 0
    const out = sound.map(x => {
      x *= gain
      height = Math.max(Math.abs(x), height * release)
      return Math.tanh(x * 2.6 * Math.min(1, (0.18 / (height + 1e-6)) ** 0.55)) * 0.98
    })
    this.height = height
    return out
  }

  /** Hochpass bei 220 Hz und 5 dB mehr um 2,8 kHz. Der Zustand läuft über die Stücke weiter, sonst knackt es. */
  shape(sound, rate) {
    const filters = this.filters[rate] ??= [biquad('high', 220, 0.7, 0, rate), biquad('peak', 2800, 0.8, 5, rate)]
    const out = sound.slice()
    for (const f of filters) {
      for (let i = 0; i < out.length; i++) {
        const x = out[i], y = f.b0 * x + f.z1
        f.z1 = f.b1 * x - f.a1 * y + f.z2
        f.z2 = f.b2 * x - f.a2 * y
        out[i] = y
      }
    }
    return out
  }
  filters = {}

  /** Wartet, bis alles gespielt ist. */
  async silence() {
    const limit = performance.now() + 30000
    while (!this.closed && this.until > this.context.currentTime && performance.now() < limit) await wait(0.03)
  }

  /** Gibt Mikrofon und Ton vollständig frei, sonst können andere Apps nicht aufnehmen. */
  close() {
    this.closed = true
    navigator.mediaDevices.removeEventListener?.('devicechange', this.changed)
    this.stream?.getTracks().forEach(track => track.stop())
    this.source?.disconnect()
    if (this.context && this.context.state !== 'closed') this.context.close().catch(() => {})
    for (const audio of [this.key, this.switcher]) { audio.pause(); audio.removeAttribute('src'); audio.load() }
    for (const node of this.nodes) node.port.onmessage = null
    this.nodes.clear()
    this.lock?.release().catch(() => {})
  }
}
