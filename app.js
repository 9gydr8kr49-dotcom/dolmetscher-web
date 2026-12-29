import { Sound, whisper } from './sound.js'
import { People } from './people.js'
import { isOpen } from './open.js'
import { keep, kept, forget, loaded } from './files.js'

const $ = id => document.getElementById(id)
const wait = seconds => new Promise(done => setTimeout(done, seconds * 1000))
const version = 'Prototyp 3'
const say = (text, detail = '') => { $('status').textContent = text; $('detail').textContent = detail }

// --- Protokoll, übersteht auch einen Absturz ---
const lines = (localStorage.getItem('protokoll') ?? '').split('\n').filter(Boolean).slice(-150)
function log(text) {
  lines.push(`${new Date().toTimeString().slice(0, 8)} ${text}`)
  localStorage.setItem('protokoll', lines.join('\n'))
}

// --- Ein Knopf für alles ---
function button(text, action) {
  $('go').textContent = text
  $('go').disabled = !action
  $('go').onclick = action && (() => Promise.resolve().then(action).catch(fail))
}
function fail(error) {
  log(`Fehler: ${error.name ?? ''} ${error.message ?? error}`)
  say('Das hat nicht geklappt.', error.name === 'NotAllowedError' ? 'Bitte erlaube das Mikrofon und versuch es noch einmal.' : String(error.message ?? error))
  // Sichtbar machen, falls das Kopieren nicht geht.
  $('bar').hidden = true
  $('log').textContent = lines.slice(-12).join('\n')
  stop()
  // Safari gibt den Speicher sonst erst spät frei, dann scheitert auch der nächste Versuch.
  engine?.end(); ears?.terminate()
  button('Noch einmal', () => location.reload())
}

// --- Hintergrund ---
let number = 0
function background(limit) {
  const worker = new Worker(`engine.js?9&mb=${limit}`, { type: 'module' }), waiting = {}
  worker.onmessage = ({ data }) => {
    if (data.progress) { call.progress?.(data); return }
    if (data.sound) { call.sound?.(data); return }
    const { done, fail } = waiting[data.id]
    delete waiting[data.id]
    data.error ? fail(new Error(data.error)) : done({ ...data.result, time: data.time })
  }
  worker.onerror = event => { for (const id in waiting) waiting[id].fail(new Error(event.message || 'Hintergrund gestoppt')) }
  const call = (name, ...args) => new Promise((done, fail) => { waiting[++number] = { done, fail }; worker.postMessage({ id: number, name, args }) })
  call.end = () => worker.terminate()
  return call
}

let engine, ears, sound, people
async function load() {
  button('Wird geladen …')
  navigator.storage?.persist?.()
  log('Laden beginnt')
  engine = background(1024)
  const steps = [['loadASR', 'Spracherkennung'], ['loadMT', 'Übersetzung'], ['loadTTS', 'Stimme']]
  for (const [i, [name, title]] of steps.entries()) {
    engine.progress = ({ done, size }) => say(`${title} wird geladen`, `Schritt ${i + 1} von 4, ${Math.round(done / size * 100)} %`)
    say(`${title} wird geladen`, `Schritt ${i + 1} von 4`)
    log(`${title} geladen: ${((await engine(name)).time / 1000).toFixed(1)} s`)
  }
  say('Gehör wird geladen', 'Schritt 4 von 4')
  ears = new Worker('ears.js?9&mb=256', { type: 'module' })
  const hearing = await new Promise((done, fail) => {
    ears.onmessage = ({ data }) => data.event === 'bereit' ? done(data.memory) : fail(new Error(data.text))
    ears.onerror = event => fail(new Error(event.message || 'Gehör gestoppt'))
  })
  const { threads, memory } = await engine('about')
  log(`${version}, ${navigator.userAgent.match(/Version\/[\d.]+/)?.[0] ?? 'anderer Browser'}, Kerne ${threads}, Speicher ${memory.join('+')} MB, Gehör ${hearing.join('+')} MB`)
  const [print, voice] = await Promise.all([kept('abdruck'), kept('stimme')])
  if (print && voice) { await ready(print, voice); return }
  say('Jetzt noch deine Stimme.', 'Du liest zwei kurze Texte vor, einen auf Deutsch und einen auf Englisch. Beides bleibt auf dem iPhone.')
  button('Stimme aufnehmen', record)
}

async function ready(print, voice) {
  people = new People(new Float32Array(print))
  const data = new Float32Array(voice)
  await engine('useVoice', { data, shape: [1, data.length / 1024, 1024] })
  await engine('speak', 'Hello.', 0)
  say('Bereit.', 'Setz die AirPods ein, leg das iPhone zwischen euch und stell es laut.')
  $('again').hidden = false
  button('Gespräch starten', talk)
}

// --- Stimme aufnehmen ---
const texts = [
  ['Lies vor:', 'Guten Tag, ich bin heute zum ersten Mal hier. Können Sie mir bitte den Weg zum Bahnhof zeigen? Ich würde gern noch vor dem Abend ankommen.'],
  ['Und jetzt auf Englisch:', 'Hello, it is nice to meet you. I am travelling through your country and I would like to see the old town. Which restaurant would you recommend?'],
]
async function record() {
  button('Aufnahme läuft …')
  sound = new Sound()
  const { microphone, silent, reopened } = await sound.open()
  log(`Aufnahme: ${microphone}${silent ? ', liefert nichts' : ''}, neu geöffnet ${reopened}`)
  const again = (title, detail) => {
    sound.close()
    $('text').textContent = ''; $('bar').hidden = true
    say(title, detail)
    button('Noch einmal aufnehmen', record)
  }
  if (silent) return again('Das Mikrofon ist stumm.', 'Vermutlich nutzt es noch eine andere App oder ein anderer Safari-Tab. Schließ sie bitte und versuch es noch einmal.')
  const takes = []
  $('bar').hidden = false
  for (const [title, text] of texts) {
    say(title); $('text').textContent = text
    await wait(0.6)
    const parts = [], levels = []
    let loud = 0
    const end = sound.tap(24000, part => {
      let sum = 0
      for (const x of part) { sum += x * x; loud = Math.max(loud, Math.abs(x)) }
      parts.push(part); levels.push(Math.sqrt(sum / part.length))
      $('bar').value = Math.min(1, Math.max(0, 1 + Math.log10(levels.at(-1) * 20 + 1e-4) / 2))
    })
    for (let left = 10; left > 0; left--) { $('detail').textContent = `Noch ${left} Sekunden`; await wait(1) }
    end()
    // Nicht die Lautstärke zählt, sondern ob sich Sprache deutlich vom Raum abhebt.
    levels.sort((a, b) => a - b)
    const room = levels[Math.floor(levels.length * 0.1)], talk = levels[Math.floor(levels.length * 0.8)]
    log(`Stimmprobe: ${(parts.length * 512 / 24000).toFixed(1)} s, Spitze ${loud.toFixed(4)}, Sprache ${talk?.toFixed(5)}, Raum ${room?.toFixed(5)}`)
    if (!(talk > room * 2)) return again('Ich habe keine Stimme erkannt.', 'Lies bitte laut vor, solange die Sekunden laufen. Der Balken sollte sich dabei bewegen.')
    const all = new Float32Array(parts.length * 512)
    parts.forEach((p, i) => all.set(p, i * 512))
    takes.push(all.map(x => x * 0.7 / loud))
  }
  $('bar').hidden = true
  sound.close()
  $('text').textContent = ''
  button('Einen Moment …')
  say('Deine Stimme wird vorbereitet.', 'Das dauert beim ersten Mal etwas.')
  const prints = []
  for (const take of takes) {
    const low = Float32Array.from({ length: Math.floor(take.length / 1.5) }, (_, i) => { const at = i * 1.5, k = Math.floor(at); return take[k] + ((take[k + 1] ?? 0) - take[k]) * (at - k) })
    ears.postMessage({ do: 'imprint', sound: low, id: 0 })
    prints.push(await new Promise((done, fail) => { ears.onmessage = ({ data }) => data.event === 'stimme' ? done(data.print) : fail(new Error(data.text)) }))
  }
  log(`Beide Proben ähneln sich zu ${prints[0].reduce((s, x, i) => s + x * prints[1][i], 0).toFixed(2)}`)
  const mixed = prints[0].map((x, i) => x + prints[1][i]), norm = Math.hypot(...mixed), print = mixed.map(x => x / norm)
  const extra = background(512), { data } = await extra('encodeVoice', takes[1])
  log(`Stimme vorbereitet, Speicher ${(await extra('about')).memory.join('+')} MB`)
  extra.end()
  await keep('abdruck', print.slice().buffer)
  await keep('stimme', data.slice().buffer)
  await ready(print.buffer, data.buffer)
}

// --- Gespräch ---
const jobs = new Map()
let running = false, output = Promise.resolve(), handlers = {}

async function talk() {
  button('Einen Moment …')
  sound = new Sound()
  const { microphone, ear, silent, reopened } = await sound.open()
  log(`Gespräch: Mikrofon ${microphone}${silent ? ' (liefert nichts)' : ''}, neu geöffnet ${reopened}, Ohr ${ear ?? 'keins gefunden'}`)
  if (silent) { sound.close(); say('Das Mikrofon ist stumm.', 'Vermutlich nutzt es noch eine andere App oder ein anderer Safari-Tab. Schließ sie bitte und versuch es noch einmal.'); button('Noch einmal', talk); return }
  await sound.route(sound.ear)
  $('again').hidden = true
  $('list').replaceChildren()
  running = true
  output = Promise.resolve()
  jobs.clear()
  ears.onmessage = ({ data }) => (events[data.event] ?? (() => {}))(data)
  sound.onsound = part => { if (running) ears.postMessage({ do: 'hear', sound: part }) }
  ears.postMessage({ do: 'deaf', on: false })
  listening()
  button('Beenden', () => { engine('about').then(({ memory }) => log(`Beendet, Speicher ${memory.join('+')} MB`)); stop(); say('Beendet.', 'Du kannst jederzeit weitermachen.'); $('again').hidden = false; button('Gespräch starten', talk) })
}

function stop() {
  running = false
  sound?.close()
}

const listening = () => running && say('Ich höre zu.', sound.ear ? 'Sprecht einfach, ganz ohne Antippen.' : 'Keine AirPods gefunden, alles kommt aus dem iPhone.')
const names = { ich: 'Du', partner: 'Gegenüber' }

function show(job) {
  const entry = document.createElement('li'), small = document.createElement('small'), first = document.createElement('p'), second = document.createElement('p')
  entry.className = job.who
  small.textContent = names[job.who]
  first.textContent = job.text
  second.textContent = job.translated
  entry.append(small, first, second)
  $('list').append(entry)
  while ($('list').children.length > 40) $('list').firstChild.remove()
  entry.scrollIntoView({ block: 'end', behavior: 'smooth' })
}

const events = {
  spricht: () => running && say('Ich höre …'),
  vielleicht: ({ id, sound }) => jobs.set(id, { id, sound, seconds: sound.length / 16000, begin: performance.now(), over: performance.now() - 260 }),
  stimme({ id, print }) {
    const job = jobs.get(id)
    if (!job || job.result) return
    Object.assign(job, people.decide(print, job.seconds))
    if (job.who === 'ich') sound.arm()?.catch(() => {})
    job.result = job.who === 'fremd' ? Promise.resolve() : understand(job)
    job.result.catch(() => {})
    handlers[id]?.()
  },
  weiter: ({ id }) => { const job = jobs.get(id); if (job) { job.stale = true; jobs.delete(id) } },
  async fertig({ id }) {
    const job = jobs.get(id)
    listening()
    if (!job) return
    if (!job.result) await new Promise(done => { handlers[id] = done })
    delete handlers[id]
    jobs.delete(id)
    job.closed = performance.now()
    output = output.then(() => running && deliver(job)).catch(error => { log(`Fehler: ${error.name ?? ''} ${error.message ?? error}`); ears.postMessage({ do: 'deaf', on: false }) })
  },
  fehler: ({ text }) => log(`Gehör: ${text}`),
}

async function understand(job) {
  const [from, to] = job.who === 'ich' ? ['de', 'en'] : ['en', 'de']
  const heard = await engine('recognize', job.sound, from)
  if (job.stale) return
  job.text = heard.text
  job.heard = heard.time
  if (!/\p{L}/u.test(job.text)) return
  if (isOpen(job.text, from)) ears.postMessage({ do: 'open', id: job.id })
  const moved = await engine('translate', job.text, `${from}-${to}`)
  job.translated = moved.text
  job.moved = moved.time
}

async function deliver(job) {
  await job.result
  const who = `${job.who} (ich ${job.me.toFixed(2)}, Gegenüber ${job.partner.toFixed(2)}), ${job.seconds.toFixed(1)} s`
  if (!job.translated) { log(`${who}: übergangen`); return }
  show(job)
  const facts = `${who}, Satzende ${Math.round(job.closed - job.over)}, Erkennung ${job.heard}, Übersetzung ${job.moved}`
  if (job.who === 'partner' && sound.ear) {
    const { started, error } = await whisper(job.translated, 'de')
    log(`${facts}, Ohr ${error ?? `nach ${Math.round(performance.now() - job.over)} ms (Start ${started})`}, ${sound.context.state}`)
    await sound.awake()
    return
  }
  say('Übersetzung läuft …')
  ears.postMessage({ do: 'deaf', on: true })
  const before = sound.loudness
  let first, peak = 0
  const switching = sound.route(sound.speaker)
  if (job.who === 'partner') {
    await switching
    const { error } = await whisper(job.translated, 'de')
    while (speechSynthesis.speaking) await wait(0.05)
    log(`${facts}, laut ${error ?? 'gespielt'}`)
  } else {
    let pending = []
    engine.sound = ({ sound: part, id }) => { if (id === job.id) pending ? pending.push(part) : sound.play(part) }
    const speaking = engine('speak', job.translated, job.id), switched = await switching
    const flush = () => { if (pending.length) { first ??= performance.now(); pending.forEach(part => sound.play(part)); pending = null } }
    while (pending) { flush(); if (pending) await wait(0.01) }
    const watch = setInterval(() => { peak = Math.max(peak, sound.loudness) }, 30)
    const { speed } = await speaking
    await sound.silence()
    clearInterval(watch)
    log(`${facts}, Umschalten ${switched}, laut nach ${Math.round(first - job.over)} ms, ${speed.toFixed(1)}-fach, Mikrofon ${(20 * Math.log10((peak + 1e-5) / (before + 1e-5))).toFixed(0)} dB lauter, ${sound.context.state}`)
  }
  await wait(0.15)
  await sound.route(sound.ear)
  ears.postMessage({ do: 'deaf', on: false })
  listening()
}

// --- Start ---
$('again').onclick = async () => { await forget(); $('again').hidden = true; say('Neue Aufnahme', 'Du liest zwei kurze Texte vor, einen auf Deutsch und einen auf Englisch.'); button('Stimme aufnehmen', record) }
$('copy').onclick = async () => {
  if (!lines.length) lines.push('Noch keine Einträge')
  $('log').textContent = lines.join('\n')
  try { await navigator.clipboard.writeText(lines.join('\n')); $('copy').textContent = 'Kopiert' } catch { getSelection().selectAllChildren($('log')) }
}
// Wer die Seite verlässt oder eine andere App öffnet, bekommt das Mikrofon sofort zurück.
const leave = () => {
  if (!sound || sound.closed) return
  const talking = running
  stop()
  log('Seite verlassen, Mikrofon freigegeben')
  if (talking) { say('Pausiert.', 'Das Mikrofon ist frei für andere Apps.'); $('again').hidden = false; button('Gespräch fortsetzen', talk) }
  else location.reload()
}
document.addEventListener('visibilitychange', () => { if (document.hidden) leave() })
addEventListener('pagehide', leave)
window.onunhandledrejection = event => log(`Fehler: ${event.reason?.message ?? event.reason}`)

async function begin() {
  log(`Geöffnet, ${version}`)
  if ('serviceWorker' in navigator) {
    await navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).catch(() => {})
    // Mehrere Kerne gibt es erst, wenn sw.js die Seite ausliefert, also einmal neu laden.
    if (!crossOriginIsolated && !sessionStorage.getItem('neu')) { sessionStorage.setItem('neu', '1'); location.reload(); return }
  }
  caches.delete('modelle-1')
  if (await loaded()) return load()
  say('Willkommen.', 'Beim ersten Mal werden rund 490 MB geladen. Bitte im WLAN bleiben und die Seite offen lassen.')
  button('Laden', load)
}
begin().catch(fail)
