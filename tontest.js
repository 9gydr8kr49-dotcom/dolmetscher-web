'use strict'
// Findet heraus, auf welchem Weg Safari auf dem iPhone abwechselnd in die AirPods und über den Lautsprecher
// spielen kann, während das eingebaute Mikrofon offen ist. Genau das braucht der Dolmetscher.
const $ = id => document.getElementById(id)
const lines = []
const wait = seconds => new Promise(done => setTimeout(done, seconds * 1000))
const frequency = 1320, rate = 24000

function log(text) {
  lines.push(text)
  $('log').textContent = lines.join('\n')
}

/** 1,2 s Ton als WAV, weich ein- und ausgeblendet. */
function tone() {
  const count = Math.round(rate * 1.2), view = new DataView(new ArrayBuffer(44 + count * 2))
  const text = (at, value) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF'); view.setUint32(4, 36 + count * 2, true); text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  text(36, 'data'); view.setUint32(40, count * 2, true)
  for (let i = 0; i < count; i++) {
    const fade = Math.min(1, i / 1200, (count - i) / 1200)
    view.setInt16(44 + i * 2, Math.sin(2 * Math.PI * frequency * i / rate) * fade * 20000, true)
  }
  return URL.createObjectURL(new Blob([view.buffer], { type: 'audio/wav' }))
}

let context, analyser, stream, source

async function listen(deviceId) {
  stream?.getTracks().forEach(track => track.stop())
  source?.disconnect()
  stream = await navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, ...(deviceId && { deviceId: { exact: deviceId } }) },
  })
  source = context.createMediaStreamSource(stream)
  source.connect(analyser)
}

/** Pegel des Testtons am Mikrofon in Dezibel. */
function level() {
  const bins = new Float32Array(analyser.frequencyBinCount)
  analyser.getFloatFrequencyData(bins)
  const bin = Math.round(frequency / context.sampleRate * analyser.fftSize)
  return Math.max(-120, ...bins.slice(bin - 2, bin + 3))
}

async function loudest(seconds) {
  let best = -120
  for (const end = performance.now() + seconds * 1000; performance.now() < end; await wait(0.03)) best = Math.max(best, level())
  return best
}

const player = new Audio()

/** Spielt den Ton und gibt zurück, wie viel lauter er am Mikrofon ist als die Ruhe davor. */
async function play() {
  await wait(0.3)
  const quiet = await loudest(0.4)
  player.currentTime = 0
  const begin = performance.now()
  await player.play()
  const started = performance.now() - begin
  const heard = await loudest(1.1)
  return { louder: heard - quiet, started }
}

function answer(question) {
  $('status').textContent = question
  $('ask').style.display = 'block'
  return new Promise(done => {
    $('yes').onclick = () => done(true)
    $('no').onclick = () => done(false)
  }).finally(() => { $('ask').style.display = 'none' })
}

const isHeadphones = device => /airpods|kopfh|headphone|headset|bluetooth|beats/i.test(device.label)
const isEarpiece = device => /receiver|earpiece|hörer$/i.test(device.label)

async function test() {
  context = new AudioContext()
  await context.resume()
  analyser = context.createAnalyser()
  analyser.fftSize = 4096
  analyser.smoothingTimeConstant = 0
  player.src = tone()
  log(navigator.userAgent)
  log(`audioSession ${'audioSession' in navigator}, setSinkId ${'setSinkId' in player}, WebGPU ${'gpu' in navigator}, Kerne ${navigator.hardwareConcurrency}, isoliert ${self.crossOriginIsolated}`)
  if (navigator.gpu) {
    const adapter = await navigator.gpu.requestAdapter().catch(() => null)
    log(adapter ? `GPU-Puffer bis ${Math.round(adapter.limits.maxBufferSize / 2 ** 20)} MB, f16 ${adapter.features.has('shader-f16')}` : 'Kein GPU-Adapter')
  }

  await listen()
  const devices = await navigator.mediaDevices.enumerateDevices()
  for (const device of devices) if (device.kind !== 'videoinput') log(`${device.kind}: ${device.label || '(ohne Namen)'}`)
  log(`Mikrofon ohne Auswahl: ${stream.getAudioTracks()[0].label}`)
  const inputs = devices.filter(device => device.kind === 'audioinput'), outputs = devices.filter(device => device.kind === 'audiooutput')
  const own = inputs.find(device => !isHeadphones(device)), theirs = inputs.find(isHeadphones)
  if (!theirs && !outputs.some(isHeadphones)) log('Achtung: keine Kopfhörer gefunden')

  // Jeder Weg ist eine Einstellung, nach der gespielt wird. Das Mikrofon bleibt das eingebaute.
  const session = type => async () => { if (navigator.audioSession) navigator.audioSession.type = type }
  const ways = [['nichts eingestellt', async () => {}]]
  if (navigator.audioSession) for (const type of ['play-and-record', 'playback', 'auto']) ways.push([`Sitzung ${type}`, session(type)])
  if ('setSinkId' in player) {
    for (const output of outputs) if (!isEarpiece(output)) ways.push([`Ausgang ${output.label || output.deviceId.slice(0, 6)}`, () => player.setSinkId(output.deviceId)])
    ways.push(['Ausgang Standard', () => player.setSinkId('')])
  }

  const toSpeaker = [], elsewhere = []
  if (own) await listen(own.deviceId)
  log(`Mikrofon gewählt: ${stream.getAudioTracks()[0].label}`)
  for (const [i, [name, prepare]] of ways.entries()) {
    $('status').textContent = `Ton ${i + 1} von ${ways.length} …`
    try {
      await prepare()
      const { louder, started } = await play()
      const live = stream.getAudioTracks()[0]
      const speaker = louder > 15
      ;(speaker ? toSpeaker : elsewhere).push([name, prepare])
      log(`${name}: ${speaker ? 'LAUTSPRECHER' : 'nicht im Lautsprecher'} (${louder.toFixed(0)} dB), Start ${started.toFixed(0)} ms, Mikrofon ${live.readyState}${live.muted ? ' stumm' : ''}`)
    } catch (error) { log(`${name}: ${error.name} ${error.message}`) }
  }

  // Was nicht im Lautsprecher war, muss im Ohr angekommen sein. Das weiß nur der Mensch.
  let ear
  for (const way of elsewhere) {
    $('status').textContent = 'Jetzt genau hinhören …'
    try { await way[1](); await play() } catch { continue }
    if (await answer('Hast du den Ton gerade in den AirPods gehört?')) { ear = way; log(`Im Ohr gehört: ${way[0]}`); break }
    log(`Nicht im Ohr gehört: ${way[0]}`)
  }

  const speaker = toSpeaker[0]
  if (ear && speaker) {
    $('status').textContent = 'Jetzt im Wechsel, sechsmal …'
    let right = 0
    const times = []
    for (let i = 0; i < 6; i++) {
      const wanted = i % 2 === 0
      const begin = performance.now()
      await (wanted ? speaker : ear)[1]()
      times.push(performance.now() - begin)
      if ((await play()).louder > 15 === wanted) right++
    }
    log(`Wechsel Lautsprecher (${speaker[0]}) und AirPods (${ear[0]}): ${right} von 6 richtig, Umschalten höchstens ${Math.max(...times).toFixed(0)} ms`)
    return right >= 5 ? 'Es klappt: Dein iPhone kann im Browser getrennt sprechen.' : 'Es klappt nur manchmal.'
  }
  return ear ? 'Der Ton kam nur in den AirPods an.' : speaker ? 'Der Ton kam nur aus dem Lautsprecher.' : 'Der Ton war nirgends sicher zu hören.'
}

$('start').onclick = async () => {
  $('start').disabled = true
  lines.length = 0
  let end
  try { end = await test() } catch (error) { end = `Der Test ging nicht: ${error.name} ${error.message}` }
  stream?.getTracks().forEach(track => track.stop())
  log(end)
  $('status').textContent = `${end} Bitte kopier das Ergebnis und schick es mir.`
  $('result').hidden = false
  $('start').disabled = false
  $('start').textContent = 'Noch einmal testen'
}

$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(lines.join('\n')); $('copy').textContent = 'Kopiert' } catch { getSelection().selectAllChildren($('log')) }
}
