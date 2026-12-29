// Tempotest: Wie schnell sind Erkennung, Übersetzung und eigene Stimme auf dem iPhone, und hört das Mikrofon beim
// Umschalten zwischen AirPods und Lautsprecher weiter mit?
const $ = id => document.getElementById(id)
const wait = seconds => new Promise(done => setTimeout(done, seconds * 1000))
const lines = []
const say = text => { $('status').textContent = text }

/** Jede Zeile wird sofort abgelegt. Schließt Safari die Seite aus Speichermangel, ist zu sehen, wie weit es kam. */
function log(text) {
  lines.push(text)
  $('log').textContent = lines.join('\n')
  localStorage.setItem('protokoll', lines.join('\n'))
}

// --- Hintergrund ---
let number = 0, doing = ''
function start() {
  const worker = new Worker('engine.js?6', { type: 'module' }), waiting = {}
  worker.onmessage = ({ data }) => {
    if (data.progress) { say(`${doing} ${Math.round(data.done / 1048576)} von ${Math.round(data.size / 1048576)} MB`); return }
    const { done, fail } = waiting[data.id]
    delete waiting[data.id]
    data.error ? fail(new Error(data.error)) : done({ ...data.result, time: data.time })
  }
  worker.onerror = event => { for (const id in waiting) waiting[id].fail(new Error(event.message || 'Hintergrund gestoppt')) }
  const call = (name, ...args) => new Promise((done, fail) => { waiting[++number] = { done, fail }; worker.postMessage({ id: number, name, args }) })
  call.end = () => worker.terminate()
  return call
}
let call

// --- Ton ---
let context, stream, heard = [], arrivals = []
async function listen() {
  stream = await navigator.mediaDevices.getUserMedia({ audio: true })
  const devices = await navigator.mediaDevices.enumerateDevices()
  const own = devices.find(d => d.kind === 'audioinput' && /iphone/i.test(d.label))
  stream.getTracks().forEach(track => track.stop())
  stream = await navigator.mediaDevices.getUserMedia({ audio: { ...(own && { deviceId: { exact: own.deviceId } }), echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
  await context.audioWorklet.addModule('listen.js')
  const node = new AudioWorkletNode(context, 'listen', { numberOfOutputs: 0 })
  node.port.onmessage = ({ data }) => { heard.push(data); arrivals.push(performance.now()) }
  context.createMediaStreamSource(stream).connect(node)
  const outputs = devices.filter(d => d.kind === 'audiooutput')
  return {
    speaker: outputs.find(d => /lautsprecher|speaker/i.test(d.label)),
    airpods: outputs.find(d => /airpods/i.test(d.label) && !/^(standard|default)/i.test(d.label)),
  }
}

function joined(parts) {
  const all = new Float32Array(parts.reduce((sum, p) => sum + p.length, 0))
  parts.reduce((at, p) => (all.set(p, at), at + p.length), 0)
  return all
}

async function resampled(sound, from, to) {
  const offline = new OfflineAudioContext(1, Math.ceil(sound.length * to / from), to), buffer = offline.createBuffer(1, sound.length, from)
  buffer.copyToChannel(sound, 0)
  const node = offline.createBufferSource()
  node.buffer = buffer
  node.connect(offline.destination)
  node.start()
  return (await offline.startRendering()).getChannelData(0).slice()
}

function wave(data, rate = 24000) {
  const view = new DataView(new ArrayBuffer(44 + data.length * 2))
  const text = (at, value) => [...value].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)))
  text(0, 'RIFF'); view.setUint32(4, 36 + data.length * 2, true); text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true)
  view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true)
  text(36, 'data'); view.setUint32(40, data.length * 2, true)
  data.forEach((sample, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, sample)) * 32767, true))
  return URL.createObjectURL(new Blob([view.buffer], { type: 'audio/wav' }))
}

const short = (seconds, volume) => Float32Array.from({ length: 24000 * seconds }, (_, i) => Math.sin(i / 3) * volume)
/** Endet ein durch Antippen freigeschaltetes Stück, erlaubt Safari eine Sekunde lang die Wahl des Ausgangs. */
const key = new Audio(wave(short(0.06, 0.001)))
const voice = new Audio(wave(short(0.3, 0.001)))

async function choose(device) {
  const begin = performance.now()
  key.currentTime = 0
  const ended = new Promise((done, fail) => { key.onended = done; setTimeout(() => fail(new Error('Schaltstück endet nicht')), 3000) })
  await key.play()
  const started = performance.now()
  await ended
  const over = performance.now()
  await voice.setSinkId(device.deviceId)
  return [started - begin, over - started, performance.now() - over].map(Math.round)
}

function tapped(text, button, action) {
  say(text)
  $('next').textContent = button
  $('next').hidden = false
  return new Promise((done, fail) => { $('next').onclick = () => { $('next').hidden = true; Promise.resolve(action()).then(done, fail) } })
}

const middle = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]
const sentence = 'Unser Budget liegt bei ungefähr tausend Euro im Monat. Wo ist hier der nächste Bahnhof?'

async function test() {
  log(`Tempotest 1, ${navigator.userAgent.match(/Version\/[\d.]+/)?.[0] ?? 'anderer Browser'}, mehrere Kerne: ${crossOriginIsolated ? 'ja' : 'nein'}`)
  call = start()
  for (const [name, title] of [['loadASR', 'Spracherkennung'], ['loadMT', 'Übersetzung'], ['loadTTS', 'Stimme']]) {
    doing = `${title} wird geladen:`
    say(doing)
    log(`${title} geladen: ${((await call(name)).time / 1000).toFixed(1)} s`)
  }
  const { threads, memory } = await call('about')
  log(`Kerne: ${threads}, Speicher: ${memory} MB`)

  const devices = await tapped('Geladen. Setz die AirPods ein und tippe auf „Aufnehmen“. Lies dann den Satz vor.', 'Aufnehmen', () => {
    context = new AudioContext()
    context.resume()
    key.play(); voice.play()
    return listen()
  })
  say('Lies jetzt vor:')
  $('text').textContent = sentence
  heard = []
  await wait(8)
  $('text').textContent = ''
  const sound = joined(heard)
  let loud = 0
  for (const sample of sound) loud = Math.max(loud, Math.abs(sample))
  log(`Aufnahme: ${(sound.length / context.sampleRate).toFixed(1)} s, lauteste Stelle ${loud.toFixed(2)}`)

  say('Rechnet … bitte einen Moment warten.')
  const low = await resampled(sound, context.sampleRate, 16000), high = await resampled(sound, context.sampleRate, 24000)
  if (loud > 0) for (let i = 0; i < high.length; i++) high[i] *= 0.7 / loud
  const times = []
  let text
  for (let i = 0; i < 3; i++) { const result = await call('recognize', low, 'de'); text = result.text; times.push(result.time) }
  log(`Erkennung (${(low.length / 16000).toFixed(0)} s Ton): ${times.join(', ')} ms`)
  const brief = [], first = []
  for (let i = 0; i < 3; i++) { const result = await call('recognize', low.slice(0, 48000), 'de'); brief.push(result.time); first.push(result.encoded) }
  log(`Erkennung (3 s Ton): ${brief.join(', ')} ms, davon Hören ${first.join(', ')} ms`)
  log(`Erkannt: ${text}`)
  const moved = []
  let english
  for (let i = 0; i < 3; i++) { const result = await call('translate', text, 'de-en'); english = result.text; moved.push(result.time) }
  log(`Speicher nach Erkennung: ${(await call('about')).memory} MB`)
  log(`Übersetzung: ${moved.join(', ')} ms`)
  log(`Übersetzt: ${english}`)
  doing = 'Deine Stimme wird vorbereitet:'
  const extra = start(), begin = performance.now()
  const { data, shape } = await extra('encodeVoice', high)
  extra.end()
  await call('useVoice', { data, shape })
  log(`Eigene Stimme vorbereitet: ${((performance.now() - begin) / 1000).toFixed(1)} s`)
  let spoken
  for (const part of ['Hello.', english || 'Our budget is about a thousand euros a month.']) {
    spoken = await call('speak', part)
    log(`Stimme: erster Ton nach ${spoken.first} ms, ${spoken.speed.toFixed(1)}-fache Echtzeit, ${(spoken.sound.length / 24000).toFixed(1)} s Ton`)
  }
  log(`Vom Satzende bis zum Ton: rund ${middle(brief) + middle(moved) + spoken.first} ms (3-Sekunden-Satz, ohne Umschalten)`)
  log(`Speicher: ${(await call('about')).memory} MB`)

  if (devices.speaker && devices.airpods) {
    const gaps = [], steps = []
    say('Umschalten wird geprüft …')
    for (let i = 0; i < 6; i++) {
      heard = []
      arrivals = [performance.now()]
      steps.push((await choose(i % 2 ? devices.airpods : devices.speaker)).join('+'))
      await wait(1.5)
      const end = performance.now(), got = heard.reduce((sum, p) => sum + p.length, 0) / context.sampleRate
      let still = 0
      for (const p of heard) if (p.every(x => x === 0)) still += p.length / context.sampleRate
      let longest = 0
      for (let j = 1; j < arrivals.length; j++) longest = Math.max(longest, arrivals[j] - arrivals[j - 1])
      gaps.push(`${Math.max(0, Math.round(end - arrivals[0] - got * 1000))}/${Math.round(still * 1000)}/${Math.round(longest)}`)
    }
    log(`Umschalten (Start+Ende+Wahl): ${steps.join(', ')} ms`)
    log(`Mikrofon dabei (fehlt/still/längste Lücke): ${gaps.join(', ')} ms, Zustand ${context.state}`)
    await choose(devices.speaker)
  } else log('Lautsprecher und AirPods nicht beide gefunden, Umschalten nicht geprüft')
  say('So klingt deine Übersetzung:')
  $('text').textContent = english
  const source = wave(spoken.sound)
  const over = new Promise(done => { voice.onended = done; setTimeout(done, 20000) })
  voice.src = source
  await voice.play()
  await over
  $('text').textContent = ''
}

async function run() {
  $('next').hidden = true
  $('result').hidden = true
  lines.length = 0
  let end = 'Fertig, danke!'
  try { await test() } catch (error) { end = 'Der Test brach ab.'; log(`Abbruch: ${error.name} ${error.message}`) }
  stream?.getTracks().forEach(track => track.stop())
  call?.end()
  $('text').textContent = ''
  log('Ende')
  say(`${end} Bitte kopier das Ergebnis und schick es mir.`)
  $('result').hidden = false
}
$('next').onclick = run
$('copy').onclick = async () => {
  try { await navigator.clipboard.writeText(lines.join('\n')); $('copy').textContent = 'Kopiert' } catch { getSelection().selectAllChildren($('log')) }
}

const before = localStorage.getItem('protokoll')
if (before && !before.endsWith('Ende')) {
  lines.push(...before.split('\n'), 'Seite wurde mittendrin neu geladen')
  $('log').textContent = lines.join('\n')
  localStorage.removeItem('protokoll')
  $('result').hidden = false
  say('Der letzte Lauf brach ab. Bitte kopier das Ergebnis und schick es mir.')
}

// Mehrere Kerne gibt es erst, wenn sw.js die Seite ausliefert, also einmal neu laden.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').then(async () => {
    await navigator.serviceWorker.ready
    if (!crossOriginIsolated && !sessionStorage.getItem('neu')) { sessionStorage.setItem('neu', '1'); location.reload(); return }
    $('next').disabled = false
  }, () => { $('next').disabled = false })
} else $('next').disabled = false
