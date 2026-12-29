'use strict'
// Zweiter Test. Safari wählt einen Ausgang nur direkt nach einem Antippen. Im Gespräch tippt aber niemand.
// Deshalb: einmal beim Start antippen und danach auf Wegen umschalten, die kein Antippen brauchen.
const $ = id => document.getElementById(id)
const lines = []
const wait = seconds => new Promise(done => setTimeout(done, seconds * 1000))
const frequency = 1320, rate = 24000, length = 0.9

function log(text) {
  lines.push(text)
  $('log').textContent = lines.join('\n')
}

function samples() {
  const count = Math.round(rate * length)
  return Float32Array.from({ length: count }, (_, i) => Math.sin(2 * Math.PI * frequency * i / rate) * Math.min(1, i / 1200, (count - i) / 1200) * 0.7)
}

function wave() {
  const data = samples(), view = new DataView(new ArrayBuffer(44 + data.length * 2))
  const text = (at, value) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF'); view.setUint32(4, 36 + data.length * 2, true); text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  text(36, 'data'); view.setUint32(40, data.length * 2, true)
  data.forEach((sample, i) => view.setInt16(44 + i * 2, sample * 32767, true))
  return URL.createObjectURL(new Blob([view.buffer], { type: 'audio/wav' }))
}

let context, analyser, stream, speaker, airpods

/** Wie weit der Testton am Mikrofon über den Nachbarfrequenzen liegt, in Dezibel. */
function level() {
  const bins = new Float32Array(analyser.frequencyBinCount)
  analyser.getFloatFrequencyData(bins)
  const bin = Math.round(frequency / context.sampleRate * analyser.fftSize)
  const near = [...bins.slice(bin - 40, bin - 10), ...bins.slice(bin + 10, bin + 40)].sort((a, b) => a - b)
  return Math.max(...bins.slice(bin - 2, bin + 3)) - near[30]
}

/** Spielt über `start` und misst dabei. Der mittlere Wert zählt, einzelne Geräusche sollen nicht täuschen. */
async function measure(start) {
  await wait(0.25)
  const values = []
  const begin = performance.now()
  await start()
  const delay = performance.now() - begin
  while (performance.now() < begin + delay + length * 1000) {
    values.push(level())
    await wait(0.04)
  }
  values.sort((a, b) => a - b)
  return { level: values[Math.floor(values.length * 0.6)] || 0, delay }
}

const url = wave()
function element() {
  const audio = new Audio(url)
  audio.preload = 'auto'
  return audio
}
async function playElement(audio) {
  audio.currentTime = 0
  await audio.play()
}
async function playContext(target) {
  if (target.state !== 'running') await target.resume()
  const buffer = target.createBuffer(1, Math.round(rate * length), rate)
  buffer.copyToChannel(samples(), 0)
  const node = target.createBufferSource()
  node.buffer = buffer
  node.connect(target.destination)
  node.start()
}
const session = type => { if (navigator.audioSession) navigator.audioSession.type = type }

function tapped(text, action) {
  $('status').textContent = text
  $('next').textContent = 'Weiter'
  $('next').hidden = false
  return new Promise((done, fail) => {
    // `action` läuft noch im Antippen, sonst lehnt Safari die Wahl des Ausgangs ab.
    $('next').onclick = () => { $('next').hidden = true; try { done(action()) } catch (error) { fail(error) } }
  })
}

function whereWasIt() {
  $('status').textContent = 'Wo hast du den letzten Ton gehört?'
  $('ask').style.display = 'block'
  return new Promise(done => {
    $('ear').onclick = () => done('nur in den AirPods')
    $('room').onclick = () => done('aus dem iPhone')
    $('none').onclick = () => done('gar nicht')
  }).finally(() => { $('ask').style.display = 'none' })
}

async function step(name, start, ask) {
  $('status').textContent = 'Bitte hinhören …'
  try {
    const { level, delay } = await measure(start)
    const track = stream.getAudioTracks()[0]
    log(`${name}: ${level.toFixed(0)} dB, ${delay.toFixed(0)} ms${track.readyState !== 'live' || track.muted ? ', Mikrofon aus' : ''}${ask ? `, gehört: ${await whereWasIt()}` : ''}`)
  } catch (error) { log(`${name}: ${error.name} ${error.message}`) }
}

/** Zwei Wege abwechselnd: Man sieht an den Zahlen, ob wirklich umgeschaltet wird. */
async function alternate(name, first, second) {
  $('status').textContent = 'Jetzt im Wechsel …'
  const values = []
  for (let i = 0; i < 6; i++) {
    try { values.push((await measure(i % 2 ? second : first)).level.toFixed(0)) } catch (error) { values.push(error.name) }
  }
  log(`Wechsel ${name}: ${values.join(' | ')}`)
}

async function test() {
  log(navigator.userAgent.match(/Version\/[\d.]+/)?.[0] ?? navigator.userAgent)
  await stream.getAudioTracks()[0].applyConstraints({}).catch(() => {})
  const devices = await navigator.mediaDevices.enumerateDevices()
  const own = devices.find(d => d.kind === 'audioinput' && !/airpods/i.test(d.label))
  if (own) {
    stream.getTracks().forEach(track => track.stop())
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, deviceId: { exact: own.deviceId } } })
  }
  analyser = context.createAnalyser()
  analyser.fftSize = 4096
  analyser.smoothingTimeConstant = 0
  context.createMediaStreamSource(stream).connect(analyser)
  const outputs = devices.filter(d => d.kind === 'audiooutput')
  speaker = outputs.find(d => /lautsprecher|speaker/i.test(d.label)) ?? outputs[1]
  airpods = outputs.find(d => /airpods/i.test(d.label) && !/^(standard|default)/i.test(d.label)) ?? outputs[0]
  log(`Mikrofon: ${stream.getAudioTracks()[0].label}, Ausgänge: ${speaker?.label} / ${airpods?.label}, Kontext mit Ausgangswahl: ${'setSinkId' in AudioContext.prototype}`)
  await wait(0.5)
  await step('Ruhe', async () => {})

  const plain = element(), loud = element(), quiet = element()
  await step('Ohne Auswahl', () => playElement(plain), true)

  let chosen = await tapped('Tippe auf „Weiter“.', () => loud.setSinkId(speaker.deviceId).then(() => 'gewählt', e => e.name))
  log(`Lautsprecher nach Antippen: ${chosen}`)
  await step('Lautsprecher gewählt', () => playElement(loud), true)
  await step('Danach ohne Auswahl', () => playElement(plain), true)
  await step('Danach Sitzung playback', () => { session('playback'); return playElement(plain) }, true)
  await alternate('Sitzung play-and-record / playback', () => { session('play-and-record'); return playElement(loud) }, () => { session('playback'); return playElement(plain) })
  await alternate('Sitzung auto / playback', () => { session('auto'); return playElement(loud) }, () => { session('playback'); return playElement(plain) })
  session('auto')

  chosen = await tapped('Noch einmal auf „Weiter“ tippen.', () => Promise.all([loud.setSinkId(speaker.deviceId), quiet.setSinkId(airpods.deviceId)]).then(() => 'gewählt', e => e.name))
  log(`Beide nach einem Antippen: ${chosen}`)
  await alternate('zwei Spieler mit eigenem Ausgang', () => playElement(loud), () => playElement(quiet))
  await step('Spieler für die AirPods', () => playElement(quiet), true)

  // Beim Anlegen eines Kontextes darf der Ausgang laut Standard ohne Antippen genannt werden.
  const contexts = []
  const fresh = device => { const c = new AudioContext({ sinkId: device.deviceId }); contexts.push(c); return playContext(c).then(() => wait(0)) }
  await alternate('neue Kontexte je Ausgang', () => fresh(speaker), () => fresh(airpods))
  contexts.forEach(c => c.close().catch(() => {}))
  const a = new AudioContext({ sinkId: speaker.deviceId }), b = new AudioContext({ sinkId: airpods.deviceId })
  await alternate('zwei Kontexte, der andere pausiert', async () => { await b.suspend(); await playContext(a) }, async () => { await a.suspend(); await playContext(b) })
  a.close(); b.close()
}

$('next').onclick = async () => {
  $('next').hidden = true
  $('result').hidden = true
  lines.length = 0
  context = new AudioContext()
  context.resume()
  let end = 'Fertig, danke!'
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    await test()
  } catch (error) { end = `Der Test brach ab: ${error.name}`; log(`${error.name} ${error.message}`) }
  stream?.getTracks().forEach(track => track.stop())
  $('status').textContent = `${end} Bitte kopier das Ergebnis und schick es mir.`
  $('result').hidden = false
}

$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(lines.join('\n')); $('copy').textContent = 'Kopiert' } catch { getSelection().selectAllChildren($('log')) }
}
