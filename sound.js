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

  /** Muss beim Antippen aufgerufen werden. */
  async open() {
    this.context = new AudioContext()
    this.context.resume()
    this.key.play().catch(() => {}); this.switcher.play().catch(() => {})
    speechSynthesis.speak(Object.assign(new SpeechSynthesisUtterance(' '), { volume: 0 }))
    navigator.wakeLock?.request('screen').then(lock => { this.lock = lock }, () => {})
    await this.microphone(true)
    const devices = await navigator.mediaDevices.enumerateDevices()
    const own = devices.find(d => d.kind === 'audioinput' && /iphone/i.test(d.label))
    // Ohne die Aufbereitung von Safari, denn die schaltet um und macht leiser. Dafür ist das Signal schwach.
    const raw = { ...(own && { deviceId: { exact: own.deviceId } }), echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    await this.microphone(raw)
    await this.context.audioWorklet.addModule('listen.js')
    if (this.closed) { this.close(); throw new Error('Beim Öffnen verlassen') }
    this.listen()
    // Liefert das Mikrofon gar nichts, hält es oft noch eine andere Seite oder App fest. Dann neu öffnen.
    for (let i = 0; i < 2 && !await this.alive(); i++) {
      this.reopened = i + 1
      await this.microphone(i ? { echoCancellation: false } : raw)
      this.listen()
    }
    const outputs = devices.filter(d => d.kind === 'audiooutput')
    this.speaker = outputs.find(d => /lautsprecher|speaker/i.test(d.label))
    this.ear = outputs.find(d => d !== this.speaker && !/lautsprecher|speaker|empfänger|receiver|^(standard|default)/i.test(d.label))
    this.current = undefined
    return { microphone: this.stream.getAudioTracks()[0].label, ear: this.ear?.label, silent: !await this.alive(), reopened: this.reopened ?? 0 }
  }

  async microphone(audio) {
    this.stream?.getTracks().forEach(track => track.stop())
    this.stream = await navigator.mediaDevices.getUserMedia({ audio })
  }

  listen() {
    this.source?.disconnect()
    this.source = this.context.createMediaStreamSource(this.stream)
    this.loudness = 0
    this.tap(16000, sound => {
      let sum = 0
      for (const x of sound) sum += x * x
      this.loudness = Math.sqrt(sum / sound.length)
      this.onsound(sound)
    })
  }

  /** Ein echtes Mikrofon rauscht immer ein wenig. Genau null heißt: Es kommt nichts an. */
  async alive() {
    for (let i = 0; i < 30; i++) { if (this.loudness > 0) return true; await wait(0.04) }
    return false
  }

  /** Hört zusätzlich mit einer anderen Abtastrate mit. Gibt eine Funktion zum Beenden zurück. */
  tap(rate, use) {
    const node = new AudioWorkletNode(this.context, 'listen', { numberOfOutputs: 0, processorOptions: { rate } })
    node.port.onmessage = ({ data }) => use(data)
    this.source.connect(node)
    return () => this.source.disconnect(node)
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
    const { context } = this, buffer = context.createBuffer(1, sound.length, rate)
    buffer.copyToChannel(this.louder(sound), 0)
    const node = context.createBufferSource()
    node.buffer = buffer
    node.connect(context.destination)
    this.until = Math.max(this.until ?? 0, context.currentTime + 0.03)
    node.start(this.until)
    this.until += buffer.duration
  }

  /** Bringt jede Stimme auf dieselbe hohe Lautstärke. Spitzen werden weich begrenzt statt abgeschnitten. */
  louder(sound) {
    for (let at = 0; at + 480 <= sound.length; at += 480) {
      let sum = 0
      for (let i = at; i < at + 480; i++) sum += sound[i] * sound[i]
      const now = Math.sqrt(sum / 480)
      // Nur gesprochene Stellen zählen, Pausen nicht.
      if (now > 0.02) this.usual = this.usual ? this.usual * 0.97 + now * 0.03 : now
    }
    const gain = Math.min(12, 0.4 / (this.usual ?? 0.1))
    return sound.map(x => Math.tanh(x * gain) * 0.98)
  }

  /** Wartet, bis alles gespielt ist. */
  async silence() {
    const limit = performance.now() + 20000
    while (this.until > this.context.currentTime && performance.now() < limit) await wait(0.03)
  }

  /** Gibt Mikrofon und Ton vollständig frei, sonst können andere Apps nicht aufnehmen. */
  close() {
    this.closed = true
    speechSynthesis.cancel()
    this.stream?.getTracks().forEach(track => track.stop())
    this.source?.disconnect()
    if (this.context && this.context.state !== 'closed') this.context.close().catch(() => {})
    for (const audio of [this.key, this.switcher]) { audio.pause(); audio.removeAttribute('src'); audio.load() }
    this.lock?.release().catch(() => {})
  }
}

/** Spricht mit der Stimme des Geräts, für das eigene Ohr. */
export function whisper(text, language) {
  return new Promise(done => {
    const spoken = new SpeechSynthesisUtterance(text), voices = speechSynthesis.getVoices().filter(v => v.lang.startsWith(language) && v.localService)
    spoken.lang = { de: 'de-DE', en: 'en-US' }[language]
    spoken.voice = voices.find(v => /premium|enhanced|erweitert/i.test(v.name)) ?? voices.find(v => /anna|petra|helena/i.test(v.name)) ?? voices[0] ?? null
    spoken.rate = 1.1
    const begin = performance.now()
    let started = null
    spoken.onstart = () => { started = Math.round(performance.now() - begin); done({ started }) }
    spoken.onerror = event => done({ error: event.error })
    setTimeout(() => done({ error: 'kein Start' }), 4000)
    speechSynthesis.speak(spoken)
  })
}
