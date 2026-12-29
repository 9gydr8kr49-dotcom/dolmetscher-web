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
    navigator.wakeLock?.request('screen').catch(() => {})
    this.level = this.context.createDynamicsCompressor()
    this.level.threshold.value = -20; this.level.ratio.value = 6; this.level.attack.value = 0.002
    this.boost = this.context.createGain()
    this.boost.gain.value = 2.2
    this.boost.connect(this.level).connect(this.context.destination)

    let stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const devices = await navigator.mediaDevices.enumerateDevices()
    const own = devices.find(d => d.kind === 'audioinput' && /iphone/i.test(d.label))
    stream.getTracks().forEach(track => track.stop())
    this.stream = stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(own && { deviceId: { exact: own.deviceId } }), echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
    await this.context.audioWorklet.addModule('listen.js')
    this.source = this.context.createMediaStreamSource(stream)
    this.tap(16000, sound => {
      let sum = 0
      for (const x of sound) sum += x * x
      this.loudness = Math.sqrt(sum / sound.length)
      this.onsound(sound)
    })
    const outputs = devices.filter(d => d.kind === 'audiooutput')
    this.speaker = outputs.find(d => /lautsprecher|speaker/i.test(d.label))
    this.ear = outputs.find(d => d !== this.speaker && !/lautsprecher|speaker|empfänger|receiver|^(standard|default)/i.test(d.label))
    this.current = undefined
    return { microphone: stream.getAudioTracks()[0].label, ear: this.ear?.label }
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
    buffer.copyToChannel(sound, 0)
    const node = context.createBufferSource()
    node.buffer = buffer
    node.connect(this.boost)
    this.until = Math.max(this.until ?? 0, context.currentTime + 0.03)
    node.start(this.until)
    this.until += buffer.duration
  }

  /** Wartet, bis alles gespielt ist. */
  async silence() {
    const limit = performance.now() + 20000
    while (this.until > this.context.currentTime && performance.now() < limit) await wait(0.03)
  }

  close() {
    speechSynthesis.cancel()
    this.stream?.getTracks().forEach(track => track.stop())
    this.context?.close()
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
