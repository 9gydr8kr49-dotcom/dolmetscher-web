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

export class Sound {
  /** Endet dieses fast stille Stück, erlaubt Safari eine Sekunde lang die Wahl des Ausgangs, auch ohne Antippen. */
  key = new Audio(clip(0.06))
  switcher = new Audio(clip(0.06))
  onsound = () => {}
  loudness = 0
  nodes = new Set()

  /** Muss beim Antippen aufgerufen werden. */
  async open() {
    this.context = new AudioContext()
    this.context.resume()
    this.key.play().catch(() => {}); this.switcher.play().catch(() => {})
    navigator.wakeLock?.request('screen').then(lock => { this.lock = lock }, () => {})
    await this.microphone(true)
    // Das iPhone-Mikrofon steht manchmal erst nach einem Augenblick in der Liste. Ohne es nähme Safari das der AirPods:
    // Das hört dein Gegenüber schlecht, und der Ton im Ohr klingt dann abgehackt wie am Telefon.
    let devices, own, raw
    for (let i = 0; i < 8; i++) {
      devices = await navigator.mediaDevices.enumerateDevices()
      const inputs = devices.filter(d => d.kind === 'audioinput')
      own = inputs.find(d => /iphone|eingebaut|built.?in/i.test(d.label)) ?? inputs.find(d => d.deviceId && d.deviceId === Sound.known)
      // Ohne die Aufbereitung von Safari, denn die schaltet um und macht leiser. Dafür ist das Signal schwach.
      raw = { ...(own && { deviceId: { exact: own.deviceId } }), echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      if (own) {
        await this.microphone(raw)
        if (!/airpods/i.test(this.stream.getAudioTracks()[0].label)) { Sound.known = own.deviceId; break }
      } else if (inputs.length < 2 && !/airpods/i.test(inputs[0]?.label ?? '')) { await this.microphone(raw); break }
      if (this.closed) break
      await wait(0.25)
    }
    this.inputs = devices.filter(d => d.kind === 'audioinput').map(d => d.label || '?').join(' | ')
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
    // „Standard - Lautsprecher“ heißt nur, was gerade gilt, und ändert sich beim Umschalten. Immer den festen Eintrag nehmen.
    const outputs = devices.filter(d => d.kind === 'audiooutput'), fixed = outputs.filter(d => d.deviceId !== 'default' && !/^(standard|default)\b/i.test(d.label))
    this.speaker = fixed.find(d => /lautsprecher|speaker/i.test(d.label)) ?? outputs.find(d => /lautsprecher|speaker/i.test(d.label))
    this.ear = fixed.find(d => d !== this.speaker && !/lautsprecher|speaker|empfänger|receiver/i.test(d.label))
    this.current = undefined
    return { inputs: this.inputs, foreign: /airpods/i.test(this.stream.getAudioTracks()[0].label), microphone: this.stream.getAudioTracks()[0].label, ear: this.ear?.label, silent: this.tries.at(-1) !== 'gut', tries: this.tries.join(', ') }
  }

  async microphone(audio) {
    this.stream?.getTracks().forEach(track => track.stop())
    try { this.stream = await navigator.mediaDevices.getUserMedia({ audio }) } catch (error) { throw Object.assign(new Error(`Mikrofon: ${error.name} ${error.message}`), { refused: error.name === 'NotAllowedError' }) }
  }

  listen() {
    this.source?.disconnect()
    this.source = this.context.createMediaStreamSource(this.stream)
    this.loudness = 0
    this.blocks = 0
    this.tap(16000, sound => {
      this.blocks++
      let sum = 0
      for (const x of sound) sum += x * x
      this.loudness = Math.sqrt(sum / sound.length)
      if (sum > 0) this.alive = performance.now()
      this.onsound(sound)
    })
  }

  /** Ein echtes Mikrofon rauscht immer ein wenig. Genau null heißt: Es kommt nichts an. Das Ergebnis steht im Protokoll. */
  async check() {
    for (let i = 0; i < 38; i++) { if (this.loudness > 0) return 'gut'; await wait(0.04) }
    const track = this.stream.getAudioTracks()[0]
    return `nichts (${this.context.state}, ${this.blocks} Blöcke, ${track.readyState}${track.muted ? ', stumm geschaltet' : ''}${this.broken ? ', Umrechner gestoppt' : ''})`
  }

  /** Schaltet das iPhone das Mikrofon mitten im Gespräch stumm, kommt nur noch genau null an. Dann neu öffnen. */
  async watch() {
    if (this.closed || this.reviving || performance.now() - this.alive < 2500) return
    this.reviving = true
    const track = this.stream.getAudioTracks()[0], since = performance.now()
    log(`Mikrofon liefert nichts mehr (${this.context.state}, ${track.readyState}${track.muted ? ', stumm geschaltet' : ''}), wird neu geöffnet`)
    try {
      await this.awake()
      const { deviceId } = track.getSettings()
      await this.microphone({ ...(deviceId && { deviceId: { exact: deviceId } }), echoCancellation: false, noiseSuppression: false, autoGainControl: false })
      if (this.closed) return this.stream.getTracks().forEach(t => t.stop())
      this.nodes.forEach(node => { node.port.onmessage = null })
      this.nodes.clear()
      this.listen()
      log(`Mikrofon neu geöffnet: ${await this.check()}, ${Math.round(performance.now() - since)} ms`)
    } catch (error) { log(`Mikrofon ließ sich nicht neu öffnen: ${error.message}`) }
    // Klappt es nicht gleich, in einigen Sekunden noch einmal.
    this.alive = Math.max(this.alive, performance.now())
    this.reviving = false
  }

  /** Hört zusätzlich mit einer anderen Abtastrate mit. Gibt eine Funktion zum Beenden zurück. */
  tap(rate, use) {
    const node = new AudioWorkletNode(this.context, 'listen', { numberOfOutputs: 0, processorOptions: { rate } })
    node.port.onmessage = ({ data }) => use(data)
    node.onprocessorerror = () => { this.broken = true }
    this.source.connect(node)
    // Ohne Verweis räumt der Browser den Knoten irgendwann weg.
    this.nodes.add(node)
    return () => { this.nodes.delete(node); node.port.onmessage = null; try { this.source.disconnect(node) } catch {} }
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

  async route(device) {
    if (!device || !this.ear || this.current === device) return 0
    const begin = performance.now()
    await this.arm()
    await this.switcher.setSinkId(device.deviceId)
    this.current = device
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
    const loud = this.current === this.speaker || !this.ear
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
    this.stream?.getTracks().forEach(track => track.stop())
    this.source?.disconnect()
    if (this.context && this.context.state !== 'closed') this.context.close().catch(() => {})
    for (const audio of [this.key, this.switcher]) { audio.pause(); audio.removeAttribute('src'); audio.load() }
    for (const node of this.nodes) node.port.onmessage = null
    this.nodes.clear()
    this.lock?.release().catch(() => {})
  }
}
