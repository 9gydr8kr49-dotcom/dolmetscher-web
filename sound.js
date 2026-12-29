// Mikrofon, Ausgänge und Abspielen. Safari kennt für die ganze Seite nur einen Ausgang, deshalb wird umgeschaltet:
// im Ruhezustand die AirPods, für das Gegenüber der Lautsprecher des iPhones.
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
    const devices = await navigator.mediaDevices.enumerateDevices()
    const own = devices.find(d => d.kind === 'audioinput' && /iphone/i.test(d.label))
    // Ohne die Aufbereitung von Safari, denn die schaltet um und macht leiser. Dafür ist das Signal schwach.
    const raw = { ...(own && { deviceId: { exact: own.deviceId } }), echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    await this.microphone(raw)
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
    const outputs = devices.filter(d => d.kind === 'audiooutput')
    this.speaker = outputs.find(d => /lautsprecher|speaker/i.test(d.label))
    this.ear = outputs.find(d => d !== this.speaker && !/lautsprecher|speaker|empfänger|receiver|^(standard|default)/i.test(d.label))
    this.current = undefined
    return { microphone: this.stream.getAudioTracks()[0].label, ear: this.ear?.label, silent: this.tries.at(-1) !== 'gut', tries: this.tries.join(', ') }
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
      this.onsound(sound)
    })
  }

  /** Ein echtes Mikrofon rauscht immer ein wenig. Genau null heißt: Es kommt nichts an. Das Ergebnis steht im Protokoll. */
  async check() {
    for (let i = 0; i < 38; i++) { if (this.loudness > 0) return 'gut'; await wait(0.04) }
    const track = this.stream.getAudioTracks()[0]
    return `nichts (${this.context.state}, ${this.blocks} Blöcke, ${track.readyState}${track.muted ? ', stumm geschaltet' : ''}${this.broken ? ', Umrechner gestoppt' : ''})`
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

  /** Übliche Lautstärke je Stimme. Die beiden Stimmen haben verschiedene Abtastraten. */
  usual = {}

  /** Bringt jede Stimme auf dieselbe hohe Lautstärke. Spitzen werden weich begrenzt statt abgeschnitten. */
  louder(sound, rate) {
    const step = Math.round(rate / 50), usual = this.usual
    for (let at = 0; at + step <= sound.length; at += step) {
      let sum = 0
      for (let i = at; i < at + step; i++) sum += sound[i] * sound[i]
      const now = Math.sqrt(sum / step)
      // Nur gesprochene Stellen zählen, Pausen nicht.
      if (now > 0.02) usual[rate] = usual[rate] ? usual[rate] * 0.97 + now * 0.03 : now
    }
    const gain = Math.min(12, 0.4 / (usual[rate] ?? 0.1))
    return sound.map(x => Math.tanh(x * gain) * 0.98)
  }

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
