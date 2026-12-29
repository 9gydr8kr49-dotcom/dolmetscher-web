'use strict'
// Vierter Test: einmal antippen, danach schaltet die Seite selbst zwischen iPhone-Lautsprecher und AirPods um.
// Test 3 zeigte: Das geht, der Lautsprecher bleibt aber manchmal aus. Hier treten vier Arten umzuschalten gegeneinander an.
// Der zuletzt gewählte Ausgang gilt in Safari für alles, was die Seite abspielt.
const $ = id => document.getElementById(id)
const lines = []
const wait = seconds => new Promise(done => setTimeout(done, seconds * 1000))
const frequency = 1320, rate = 24000, length = 0.9

function log(text) {
  lines.push(text)
  $('log').textContent = lines.join('\n')
}

function samples(seconds = length, volume = 0.7) {
  const count = Math.round(rate * seconds)
  return Float32Array.from({ length: count }, (_, i) => Math.sin(2 * Math.PI * frequency * i / rate) * Math.min(1, i / 1200, (count - i) / 1200) * volume)
}

function wave(seconds, volume) {
  const data = samples(seconds, volume), view = new DataView(new ArrayBuffer(44 + data.length * 2))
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
async function playElement(audio) {
  audio.currentTime = 0
  await audio.play()
}
function tapped(text, action) {
  $('status').textContent = text
  $('next').textContent = 'Weiter'
  $('next').hidden = false
  return new Promise((done, fail) => {
    // `action` läuft noch im Antippen, sonst lehnt Safari die Wahl des Ausgangs ab.
    $('next').onclick = () => { $('next').hidden = true; try { done(action()) } catch (error) { fail(error) } }
  })
}

/** Kurzes, fast unhörbares Stück. Endet eines, das durch Antippen freigeschaltet wurde, erlaubt Safari eine Sekunde
 *  lang auch die Wahl des Ausgangs. So kann die App im Gespräch selbst umschalten. */
const key = new Audio(wave(0.06, 0.001))
const voice = new Audio(url)

async function unlock() {
  const ended = new Promise((done, fail) => {
    key.onended = done
    setTimeout(() => fail(new Error('Schaltstück endet nicht')), 3000)
  })
  key.currentTime = 0
  await key.play()
  await ended
}

const other = device => device === speaker ? airpods : speaker
const right = (device, value) => (value > 25) === (device === speaker)

/** Ein kurzer Ton zeigt am Mikrofon, ob der gewünschte Ausgang wirklich klingt. */
async function arrived(device) {
  await playElement(voice)
  const values = []
  for (let i = 0; i < 9; i++) { await wait(0.05); values.push(level()) }
  voice.pause()
  return right(device, values.sort((x, y) => x - y)[7])
}

const ways = {
  'Einfach': async device => { await unlock(); await voice.setSinkId(device.deviceId) },
  'Mit Pause davor': async device => { await wait(1.5); await unlock(); await voice.setSinkId(device.deviceId) },
  // Safari übergeht eine Wahl, die sich nicht geändert hat. Der Umweg erzwingt, dass sie neu gesetzt wird.
  'Doppelt gesetzt': async device => {
    await unlock()
    await voice.setSinkId(device.deviceId)
    await voice.setSinkId(other(device).deviceId)
    await voice.setSinkId(device.deviceId)
  },
  'Mit Nachprüfung': async device => {
    await unlock()
    await voice.setSinkId(device.deviceId)
    for (let i = 0; i < 3 && !await arrived(device); i++) {
      repeats++
      await unlock()
      await voice.setSinkId(other(device).deviceId)
      await voice.setSinkId(device.deviceId)
    }
  },
}
let repeats = 0

async function alternate(name) {
  const levels = [], times = [], delays = []
  let good = 0
  repeats = 0
  for (let i = 0; i < 8; i++) {
    const device = i % 2 ? airpods : speaker
    $('status').textContent = `${name}: ${i % 2 ? 'jetzt im Ohr' : 'jetzt aus dem iPhone'} …`
    try {
      const begin = performance.now()
      await ways[name](device)
      times.push((performance.now() - begin).toFixed(0))
      const value = (await measure(() => playElement(voice))).level
      delays.push(Math.round((context.outputLatency || 0) * 1000))
      levels.push(value.toFixed(0))
      if (right(device, value)) good++
    } catch (error) { levels.push(`${error.name} ${error.message}`) }
  }
  log(`${name}: ${good} von 8 richtig, ${levels.join(' | ')} dB, Umschalten ${times.join(', ')} ms, Laufzeit ${delays.join(', ')} ms${repeats ? `, ${repeats} Wiederholungen` : ''}`)
}

async function listen(audio) {
  stream?.getTracks().forEach(track => track.stop())
  stream = await navigator.mediaDevices.getUserMedia({ audio })
  analyser = context.createAnalyser()
  analyser.fftSize = 4096
  analyser.smoothingTimeConstant = 0
  context.createMediaStreamSource(stream).connect(analyser)
}

async function test() {
  log(navigator.userAgent.match(/Version\/[\d.]+/)?.[0] ?? navigator.userAgent)
  const devices = await navigator.mediaDevices.enumerateDevices()
  const own = devices.find(d => d.kind === 'audioinput' && !/airpods/i.test(d.label))
  await listen({ ...(own && { deviceId: { exact: own.deviceId } }), echoCancellation: false, noiseSuppression: false, autoGainControl: false })
  const outputs = devices.filter(d => d.kind === 'audiooutput')
  speaker = outputs.find(d => /lautsprecher|speaker/i.test(d.label)) ?? outputs[1]
  airpods = outputs.find(d => /airpods/i.test(d.label) && !/^(standard|default)/i.test(d.label)) ?? outputs[0]
  log(`Mikrofon: ${stream.getAudioTracks()[0].label}, Ausgänge: ${speaker?.label} / ${airpods?.label}`)

  let changes = 0
  navigator.mediaDevices.ondevicechange = () => changes++
  const unlocked = await tapped('Leg das iPhone vor dich und tippe auf „Weiter“. Danach musst du nichts mehr drücken.', () => {
    voice.volume = 1
    return Promise.all([key.play(), voice.setSinkId(speaker.deviceId), voice.play()]).then(() => 'ja', e => `${e.name} ${e.message}`)
  })
  log(`Freigeschaltet: ${unlocked}`)
  // Nach sechs Sekunden gilt das Antippen in Safari sicher nicht mehr.
  await wait(6)
  for (const name of Object.keys(ways)) {
    await alternate(name)
    await wait(2)
  }
  log(`Gerätewechsel gemeldet: ${changes}`)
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
