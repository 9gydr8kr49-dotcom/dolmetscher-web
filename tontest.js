'use strict'
// Dritter Test: einmal antippen, danach schaltet die Seite selbst zwischen iPhone-Lautsprecher und AirPods um.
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
async function playContext(target) {
  if (target.state !== 'running') await target.resume()
  const buffer = target.createBuffer(1, Math.round(rate * length), rate)
  buffer.copyToChannel(samples(), 0)
  const node = target.createBufferSource()
  node.buffer = buffer
  node.connect(target.destination)
  node.start()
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

/** Kurzes, fast unhörbares Stück. Endet eines, das durch Antippen freigeschaltet wurde, erlaubt Safari eine Sekunde
 *  lang auch die Wahl des Ausgangs. So kann die App im Gespräch selbst umschalten. */
const key = new Audio(wave(0.06, 0.001))
const voice = new Audio(url)

async function choose(device) {
  const ended = new Promise((done, fail) => {
    key.onended = done
    setTimeout(() => fail(new Error('Schaltstück endet nicht')), 2000)
  })
  key.currentTime = 0
  await key.play()
  await ended
  await voice.setSinkId(device.deviceId)
}

async function listen(audio) {
  stream?.getTracks().forEach(track => track.stop())
  stream = await navigator.mediaDevices.getUserMedia({ audio })
  analyser = context.createAnalyser()
  analyser.fftSize = 4096
  analyser.smoothingTimeConstant = 0
  context.createMediaStreamSource(stream).connect(analyser)
}

/** Klärt eindeutig, ob der Lautsprecher klingt: langer Ton, ein Ohr frei, iPhone direkt am Ohr. */
async function findSpeaker(own) {
  const exact = own && { deviceId: { exact: own.deviceId } }
  const raw = { ...exact, echoCancellation: false, noiseSuppression: false, autoGainControl: false }
  const type = value => { if (navigator.audioSession) navigator.audioSession.type = value }
  const ways = [
    ['Mikrofon offen', async () => {}],
    ['Sitzung play-and-record', async () => type('play-and-record')],
    ['Mikrofon mit Echounterdrückung', () => listen({ ...exact, echoCancellation: true })],
    ['Mikrofon zu', async () => { stream.getTracks().forEach(track => track.stop()); type('playback') }],
  ]
  for (const [name, prepare] of ways) {
    await prepare()
    const chosen = await tapped('Nimm einen AirPod aus dem Ohr und halte ihn in der Hand. Tippe auf „Weiter“, halte das iPhone unten ans freie Ohr und drück ein paarmal auf „Lauter“.', () => {
      voice.loop = true
      voice.currentTime = 0
      return Promise.all([key.play(), voice.setSinkId(speaker.deviceId), voice.play()]).then(() => 'gewählt', e => `${e.name} ${e.message}`)
    })
    $('status').textContent = 'Der Ton läuft jetzt 10 Sekunden. Kommt er unten aus dem iPhone?'
    const values = []
    for (let i = 0; i < 40; i++) { await wait(0.25); values.push(level()) }
    const paused = voice.paused
    voice.pause()
    voice.loop = false
    values.sort((x, y) => x - y)
    const heard = await whereWasIt()
    log(`${name}: ${chosen}${paused ? ', Ton wurde angehalten' : ''}, ${Number.isFinite(values[24]) ? values[24].toFixed(0) + ' dB' : 'kein Pegel'}, gehört: ${heard}`)
    if (heard === 'aus dem iPhone') return true
  }
  return false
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

  if (!await findSpeaker(own)) {
    log('iPhone-Lautsprecher auf keinem Weg gehört, Umschalten nicht geprüft')
    return
  }
  // Ab hier wird nicht mehr getippt. Nach sechs Sekunden gilt das letzte Antippen in Safari nicht mehr.
  $('status').textContent = 'Gut. Leg das iPhone vor dich und lass das eine Ohr frei. Ab jetzt nur zuhören, gleich geht es weiter …'
  await wait(6)

  for (const [name, start] of [['Spieler', () => playElement(voice)], ['Kontext', () => playContext(context)]]) {
    const levels = [], times = []
    for (let i = 0; i < 8; i++) {
      $('status').textContent = i % 2 ? 'Jetzt sollte es im Ohr klingen …' : 'Jetzt sollte es aus dem iPhone klingen …'
      try {
        const begin = performance.now()
        await choose(i % 2 ? airpods : speaker)
        times.push((performance.now() - begin).toFixed(0))
        levels.push((await measure(start)).level.toFixed(0))
      } catch (error) { levels.push(`${error.name} ${error.message}`) }
    }
    log(`${name}, iPhone und Ohr im Wechsel: ${levels.join(' | ')} dB, Umschalten ${times.join(', ')} ms`)
  }

  $('status').textContent = 'Kurze Pause von 15 Sekunden, bitte warten …'
  await wait(15)
  for (const [name, device] of [['iPhone', speaker], ['Ohr', airpods]]) {
    await step(`Nach der Pause, Ziel ${name}`, async () => { await choose(device); await playElement(voice) }, true)
  }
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
