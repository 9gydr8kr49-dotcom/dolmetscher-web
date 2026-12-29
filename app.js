import { Sound } from './sound.js'
import { People } from './people.js'
import { Talk } from './talk.js'
import { $, show, level } from './screen.js'
import { keep, kept, loaded } from './files.js'
import { log, copyLog, lastLines } from './log.js'
import { background } from './background.js'

const wait = seconds => new Promise(done => setTimeout(done, seconds * 1000))
const version = 'Prototyp 4'
let engine, whisper, ears, sound, talk, people, meter, computing = false

/** Führt eine Aufgabe aus und zeigt einen Fehler verständlich an, mit einem Knopf, der weiterhilft. */
const act = action => () => Promise.resolve(action()).catch(fail)
function fail(error) {
  if (error?.left) return
  computing = false
  log(`Fehler: ${error?.name ?? ''} ${error?.message ?? error}`)
  quiet()
  if (error?.refused) {
    show({ title: 'Das Mikrofon ist nicht erlaubt', detail: 'Tippe in Safari links in der Adresszeile auf das Symbol und erlaube dort das Mikrofon. Dann versuch es noch einmal.', orb: 'warnung', main: ['Noch einmal versuchen', act(people ? start : testMicrophone)] })
    return
  }
  // Safari gibt den Speicher sonst erst spät frei, dann scheitert auch der nächste Versuch.
  engine?.end(); whisper?.end(); ears?.terminate()
  $('log').textContent = lastLines(10)
  show({ title: 'Das hat nicht geklappt', detail: 'Deine Daten sind noch da. Starte bitte neu. Passiert es wieder, schick mir das Protokoll unter „Hilfe“.', orb: 'warnung', main: ['Neu starten', () => location.reload()] })
}

/** Mikrofon und Ton freigeben. */
function quiet() {
  clearInterval(meter)
  talk?.stop()
  talk = null
  sound?.close()
}

async function open() {
  quiet()
  sound = new Sound()
  const result = await sound.open()
  log(`Mikrofon ${result.microphone}: ${result.tries}. Ohr: ${result.ear ?? 'keins'}, Lautsprecher: ${sound.speaker?.label ?? 'nicht wählbar'}`)
  meter = setInterval(() => level(sound.loudness), 60)
  sound.onsound = part => ears.postMessage({ do: 'hear', sound: part })
  return result
}

// --- Schritt 1: Laden ---
async function load(first) {
  navigator.storage?.persist?.()
  navigator.wakeLock?.request('screen').catch(() => {})
  log('Laden beginnt')
  const parts = [[320, 'loadASR'], [75, 'loadMT'], [130, 'loadTTS'], [145, 'ohr'], [30, 'gehör']], all = parts.reduce((sum, [size]) => sum + size, 0)
  let before = 0
  const paint = share => show({ step: 0, title: first ? 'Wird heruntergeladen' : 'Einen Moment', detail: first ? 'Bleib im WLAN und lass diese Seite offen. Das passiert nur einmal.' : 'Der Dolmetscher wird vorbereitet.', progress: share })
  paint(0)
  engine = background('engine.js', 1024)
  whisper = background('whisper.js', 512)
  const weights = { 'asr-encoder.onnx': [0, 0.6], 'asr-prepare.onnx': [0.6, 0.05], 'asr-decoder.onnx': [0.65, 0.35], 'mt-de-en': [0, 0.5], 'mt-en-de': [0.5, 0.5], 'tts-text_conditioner.onnx': [0, 0.15], 'tts-flow_lm_main.onnx': [0.15, 0.6], 'tts-flow_lm_flow.onnx': [0.75, 0.1], 'tts-mimi_decoder.onnx': [0.85, 0.15], duration: [0, 0.03], text: [0.03, 0.25], vector: [0.28, 0.54], vocoder: [0.82, 0.18] }
  let size = 0
  engine.progress = whisper.progress = ({ progress, done, size: of }) => { const [from, part] = weights[progress] ?? [0, 0]; paint((before + size * (from + part * done / of)) / all) }
  for (const [weight, name] of parts) {
    size = weight
    const begin = performance.now()
    if (name === 'ohr') log(`Speicher Ohrstimme ${(await whisper('load')).memory.join('+')} MB`)
    else if (name === 'gehör') {
      ears = new Worker('ears.js?10&mb=256', { type: 'module' })
      await new Promise((done, fail) => {
        ears.onmessage = ({ data }) => data.event === 'bereit' ? done() : fail(new Error(data.text))
        ears.onerror = event => fail(new Error(event.message || 'Gehör gestoppt'))
      })
    } else await engine(name)
    log(`${name} geladen: ${((performance.now() - begin) / 1000).toFixed(1)} s`)
    before += weight
    paint(before / all)
  }
  const { threads, memory } = await engine('about')
  log(`${version}, ${navigator.userAgent.match(/Version\/[\d.]+/)?.[0] ?? 'anderer Browser'}, Kerne ${threads}, Speicher ${memory.join('+')} MB`)
  const [print, voice] = await Promise.all([kept('abdruck'), kept('stimme')])
  if (print && voice) { await useVoice(print, voice); return home() }
  askMicrophone()
}

async function useVoice(print, voice) {
  people = new People(new Float32Array(print))
  const data = new Float32Array(voice)
  await engine('useVoice', { data, shape: [1, data.length / 1024, 1024] })
  // Einmal zur Probe sprechen, dann ist der erste echte Satz schneller.
  await engine('speak', 'Hello.', -1)
}

// --- Schritt 2: Mikrofon ---
const askMicrophone = () => show({ step: 1, title: 'Hört das iPhone dich?', detail: 'Setz deine AirPods ein und leg das iPhone vor dich. Safari fragt gleich nach dem Mikrofon.', main: ['Mikrofon testen', act(testMicrophone)] })

async function testMicrophone() {
  show({ step: 1, title: 'Mikrofon wird geöffnet', detail: 'Falls Safari fragt, tippe auf „Erlauben“.' })
  const { silent } = await open()
  if (silent) return microphoneDead()
  show({ step: 1, title: 'Sag jetzt „Hallo“', detail: 'Der blaue Kreis wird größer, wenn das iPhone dich hört.', orb: 'hören' })
  if (!await talking(1, 12)) {
    show({ step: 1, title: 'Ich habe dich nicht gehört', detail: 'Sprich etwas lauter oder geh näher ans iPhone.', orb: 'warnung', main: ['Noch einmal', act(testMicrophone)] })
    quiet()
    return
  }
  show({ step: 1, title: 'Ich höre dich', orb: 'gut' })
  await wait(1.2)
  stay()
  if (people) { quiet(); home() } else askVoice()
}

function microphoneDead() {
  quiet()
  show({ step: 1, title: 'Vom Mikrofon kommt kein Ton', detail: 'Du hast nichts falsch gemacht. Schließ andere Safari-Tabs und Apps, die das Mikrofon nutzen, und versuch es noch einmal.', orb: 'warnung', main: ['Noch einmal', act(testMicrophone)] })
}

/** Bricht ab, wenn die Seite inzwischen verlassen wurde. */
function stay() { if (sound.closed) throw Object.assign(new Error('Verlassen'), { left: true }) }

/** Wartet, bis so viele Sekunden gesprochen wurde. */
function talking(seconds, limit) {
  return heard((spoken, _, passed) => spoken >= seconds ? true : passed > limit ? false : undefined)
}

/** Ruft `judge(gesprochen, still, vergangen)` für jedes Stück auf, bis es etwas zurückgibt. */
function heard(judge) {
  ears.postMessage({ do: 'deaf', on: false })
  ears.postMessage({ do: 'read', on: true })
  const begin = performance.now(), mine = sound
  let spoken = 0, still = 0
  return new Promise((done, fail) => {
    const end = result => { clearInterval(guard); ears.postMessage({ do: 'read', on: false }); result instanceof Error ? fail(result) : done(result) }
    const look = () => {
      if (mine.closed) return end(Object.assign(new Error('Verlassen'), { left: true }))
      const result = judge(spoken, still, (performance.now() - begin) / 1000)
      if (result !== undefined) end(result)
    }
    const guard = setInterval(look, 200)
    ears.onmessage = ({ data }) => {
      if (data.event !== 'block') return
      if (data.talking) { spoken += 0.032; still = 0 } else still += 0.032
      look()
    }
  })
}

// --- Schritt 3: Stimme ---
const texts = [
  ['Lies das auf Deutsch vor', 'Guten Tag, ich bin heute zum ersten Mal hier. Können Sie mir bitte den Weg zum Bahnhof zeigen? Ich würde gern noch vor dem Abend ankommen.'],
  ['Jetzt auf Englisch', 'Hello, it is nice to meet you. I am travelling through your country and I would like to see the old town. Which restaurant would you recommend?'],
]
const askVoice = () => show({ step: 2, title: 'Jetzt deine Stimme', detail: 'Du liest zwei kurze Texte vor. Danach spricht der Dolmetscher Englisch mit deiner Stimme. Die Aufnahme bleibt auf dem iPhone.', main: ['Los geht’s', act(record)], more: people && ['Abbrechen', () => { quiet(); home() }] })

async function record() {
  if (!sound || sound.closed) {
    show({ step: 2, title: 'Mikrofon wird geöffnet' })
    if ((await open()).silent) return microphoneDead()
  }
  const takes = []
  for (const [i, [title, text]] of texts.entries()) {
    for (;;) {
      stay()
      show({ step: 2, title, detail: `Text ${i + 1} von 2. Lies in Ruhe, ich merke selbst, wenn du fertig bist.`, text, orb: 'hören', progress: 0 })
      const parts = []
      let loud = 0
      const end = sound.tap(24000, part => { parts.push(part); for (const x of part) loud = Math.max(loud, Math.abs(x)) })
      const good = await heard((spoken, still, passed) => {
        // Der Balken folgt der gesprochenen Zeit. Ganz voll wird er erst, wenn die Aufnahme wirklich fertig ist.
        $('progress').value = Math.min(0.95, spoken / 7)
        return spoken > 4 && still > 1.4 || spoken > 14 ? true : passed > (spoken > 0.5 ? 30 : 12) ? false : undefined
      }).finally(end)
      log(`Stimmprobe ${i + 1}: ${(parts.length * 512 / 24000).toFixed(1)} s, Spitze ${loud.toFixed(4)}, ${good ? 'gut' : 'zu wenig Sprache'}`)
      if (good) { takes.push(trimmed(parts, loud)); break }
      await new Promise(next => show({ step: 2, title: 'Das war zu kurz', detail: 'Lies bitte den ganzen Text laut vor.', orb: 'warnung', main: ['Noch einmal lesen', next] }))
    }
    show({ step: 2, title: i ? 'Fertig, danke' : 'Sehr gut', orb: 'gut', progress: 1 })
    await wait(1)
    stay()
  }
  // Ab hier wird nur noch gerechnet. Das Mikrofon bleibt für die Hörprobe offen.
  computing = true
  show({ step: 2, title: 'Deine Stimme entsteht', detail: 'Das dauert beim ersten Mal bis zu einer halben Minute.', progress: 0.1 })
  const prints = []
  for (const take of takes) {
    const low = Float32Array.from({ length: Math.floor(take.length / 1.5) }, (_, i) => { const at = i * 1.5, k = Math.floor(at); return take[k] + ((take[k + 1] ?? 0) - take[k]) * (at - k) })
    ears.postMessage({ do: 'imprint', sound: low, id: 0 })
    prints.push(await new Promise((done, fail) => { ears.onmessage = ({ data }) => data.event === 'stimme' ? done(data.print) : data.event === 'fehler' && fail(new Error(data.text)) }))
  }
  log(`Beide Proben ähneln sich zu ${prints[0].reduce((s, x, i) => s + x * prints[1][i], 0).toFixed(2)}`)
  const mixed = prints[0].map((x, i) => x + prints[1][i]), norm = Math.hypot(...mixed), print = mixed.map(x => x / norm)
  $('progress').value = 0.3
  const extra = background('engine.js', 512)
  extra.progress = ({ done, size }) => { $('progress').value = 0.3 + 0.4 * done / size }
  const { data } = await extra('encodeVoice', takes[1]).finally(() => extra.end())
  $('progress').value = 0.85
  await keep('abdruck', print.slice().buffer)
  await keep('stimme', data.slice().buffer)
  await useVoice(print.buffer, data.buffer)
  computing = false
  if (sound.closed) home()
  else await demo()
}

/** Stille am Anfang weg, auf gleiche Lautstärke, höchstens zwölf Sekunden. */
function trimmed(parts, loud) {
  const all = new Float32Array(parts.length * 512)
  parts.forEach((p, i) => all.set(p, i * 512))
  let start = all.findIndex(x => Math.abs(x) > loud * 0.12)
  start = Math.max(0, start - 4800)
  return all.slice(start, start + 288000).map(x => x * 0.7 / loud)
}

async function demo() {
  show({ step: 2, title: 'So klingst du auf Englisch', detail: 'Der Ton kommt laut aus dem iPhone.', orb: 'laut' })
  const before = sound.loudness, switched = await sound.route(sound.speaker)
  let peak = 0
  engine.sounds.set(-2, ({ sound: part }) => sound.play(part))
  const watch = setInterval(() => { peak = Math.max(peak, sound.loudness) }, 30)
  await engine('speak', 'Hello! This is my voice, and now I can speak English with you.', -2)
  await sound.silence()
  clearInterval(watch)
  engine.sounds.delete(-2)
  stay()
  log(`Hörprobe: Umschalten ${switched} ms, Mikrofon ${(20 * Math.log10((peak + 1e-5) / (before + 1e-5))).toFixed(0)} dB lauter, ${sound.context.state}`)
  show({ step: 2, title: 'Hast du dich gehört?', detail: 'Wenn es zu leise war, drück am iPhone auf „Lauter“ und hör es dir noch einmal an.', main: ['Ja, weiter', () => { quiet(); home() }], more: ['Noch einmal anhören', act(demo)] })
}

// --- Fertig eingerichtet ---
const home = () => show({
  title: 'Bereit', detail: 'Setz die AirPods ein und leg das iPhone zwischen euch. Du sprichst Deutsch, dein Gegenüber Englisch.', orb: 'gut',
  main: ['Gespräch starten', act(start)],
  more: ['Stimme neu aufnehmen', askVoice],
})

async function start() {
  show({ title: 'Einen Moment', detail: 'Mikrofon und AirPods werden verbunden.' })
  const { silent } = await open()
  if (silent) return microphoneDead()
  await sound.route(sound.ear)
  $('list').replaceChildren()
  talk = new Talk({ engine, whisper, ears, sound, people, leave: () => { quiet(); home() } })
}

// Wer die Seite verlässt oder eine andere App öffnet, bekommt das Mikrofon sofort zurück.
function leave() {
  if (!sound || sound.closed) return
  const talked = !!talk
  quiet()
  log('Seite verlassen, Mikrofon freigegeben')
  if (talked) show({ title: 'Pausiert', detail: 'Das Mikrofon ist frei für andere Apps.', main: ['Weiter sprechen', act(start)], more: ['Beenden', home] })
  else if (computing) return
  else if (people) home()
  else askMicrophone()
}
document.addEventListener('visibilitychange', () => { if (document.hidden) leave() })
addEventListener('pagehide', leave)
addEventListener('unhandledrejection', event => { if (!event.reason?.left) log(`Fehler: ${event.reason?.message ?? event.reason}`) })
$('copy').onclick = copyLog

async function begin() {
  log(`Geöffnet, ${version}`)
  if ('serviceWorker' in navigator) {
    await navigator.serviceWorker.register('sw.js').then(() => navigator.serviceWorker.ready).catch(() => {})
    // Mehrere Kerne gibt es erst, wenn sw.js die Seite ausliefert, also einmal neu laden.
    if (!crossOriginIsolated && !sessionStorage.getItem('neu')) { sessionStorage.setItem('neu', '1'); location.reload(); return }
  }
  caches.delete('modelle-1')
  if (await loaded()) return load(false)
  show({ step: 0, title: 'Dein Dolmetscher', detail: 'Du sprichst Deutsch, dein Gegenüber hört dich auf Englisch. Lade ihn einmal herunter, danach geht er auch ohne Internet.', main: ['Herunterladen (620 MB)', act(() => load(true))] })
}
begin().catch(fail)
