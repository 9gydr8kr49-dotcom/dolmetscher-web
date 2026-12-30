import { Sound } from './sound.js'
import { People } from './people.js'
import { Talk } from './talk.js'
import { $, show, level } from './screen.js'
import { keep, kept, missing, fetchAll } from './files.js'
import { log, copyLog, lastLines } from './log.js'
import { background } from './background.js'

const wait = seconds => new Promise(done => setTimeout(done, seconds * 1000))
const version = 'Prototyp 10'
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
  $('log').hidden = false
  show({ title: 'Das hat nicht geklappt', detail: 'Deine Daten sind noch da. Starte bitte neu. Passiert es wieder, tippe unten auf „Protokoll kopieren“ und füg es im Chat ein.', orb: 'warnung', main: ['Neu starten', () => location.reload()] })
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
  log(`Mikrofon ${result.microphone}: ${result.tries}. Zur Wahl: ${result.inputs}. Ohr: ${result.ear ?? 'keins'}, Lautsprecher: ${sound.speaker?.label ?? 'nicht wählbar'}`)
  meter = setInterval(() => level(sound.loudness), 60)
  sound.onsound = part => ears.postMessage({ do: 'hear', sound: part })
  return result
}

// --- Schritt 1: Laden ---
async function load(first) {
  navigator.storage?.persist?.()
  navigator.wakeLock?.request('screen').catch(() => {})
  const begin = performance.now(), since = () => ((performance.now() - begin) / 1000).toFixed(1)
  const paint = share => show({ step: 0, title: first ? 'Wird heruntergeladen' : 'Einen Moment', detail: first ? 'Bleib im WLAN und lass diese Seite offen. Das passiert nur einmal.' : 'Der Dolmetscher wird vorbereitet.', progress: share })
  paint(0)
  if (first) {
    await fetchAll(first, paint)
    log(`${(first.size / 1e6).toFixed(0)} MB heruntergeladen: ${since()} s`)
    first = null
  }
  // Alle Hintergründe zugleich starten. Der langsamste bestimmt die Dauer.
  engine = background('engine.js', 1024)
  whisper = background('whisper.js', 512)
  ears = new Worker('ears.js?16&mb=256', { type: 'module' })
  const times = [], parts = 5
  const ready = async (name, promise) => { await promise; times.push(`${name} ${since()}`); paint(times.length / parts) }
  paint(0)
  await Promise.all([
    (async () => { for (const name of ['loadASR', 'loadMT', 'loadTTS']) await ready(name.slice(4), engine(name)) })(),
    ready('Ohr', whisper('load')),
    ready('Gehör', new Promise((done, fail) => {
      ears.onmessage = ({ data }) => data.event === 'bereit' ? done() : fail(new Error(data.text))
      ears.onerror = event => fail(new Error(event.message || 'Gehör gestoppt'))
    })),
  ])
  const { threads, memory } = await engine('about')
  log(`${version}, ${navigator.userAgent.match(/Version\/[\d.]+/)?.[0] ?? 'anderer Browser'}, bereit nach s: ${times.join(', ')}, Kerne ${threads}+${threads} von ${navigator.hardwareConcurrency}, Speicher ${memory.join('+')} MB, dauerhaft ${await navigator.storage?.persisted?.()}`)
  const [print, voice] = await Promise.all([kept('abdruck-2'), kept('stimme-3')])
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

/** 24 kHz auf 16 kHz. */
const lower = sound => Float32Array.from({ length: Math.floor(sound.length / 1.5) }, (_, i) => { const at = i * 1.5, k = Math.floor(at); return sound[k] + ((sound[k + 1] ?? 0) - sound[k]) * (at - k) })
function imprint(sound) {
  ears.postMessage({ do: 'imprint', sound, id: 0 })
  return new Promise((done, fail) => { ears.onmessage = ({ data }) => data.event === 'stimme' ? done(data.print) : data.event === 'fehler' && fail(new Error(data.text)) })
}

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
      if (good) { takes.push(joined(parts)); break }
      await new Promise(next => show({ step: 2, title: 'Das war zu kurz', detail: 'Lies bitte den ganzen Text laut vor.', orb: 'warnung', main: ['Noch einmal lesen', next] }))
    }
    show({ step: 2, title: i ? 'Fertig, danke' : 'Sehr gut', orb: 'gut', progress: 1 })
    await wait(1)
    stay()
  }
  // Ab hier wird nur noch gerechnet. Das Mikrofon bleibt für die Hörprobe offen.
  computing = true
  show({ step: 2, title: 'Deine Stimme entsteht', detail: 'Das dauert beim ersten Mal bis zu einer Minute.', progress: 0.1 })
  const prints = []
  for (const take of takes) prints.push(await imprint(lower(take)))
  log(`Beide Proben ähneln sich zu ${prints[0].reduce((s, x, i) => s + x * prints[1][i], 0).toFixed(2)}`)
  const mixed = prints[0].map((x, i) => x + prints[1][i]), norm = Math.hypot(...mixed), print = mixed.map(x => x / norm)
  $('progress').value = 0.3
  const extra = background('engine.js', 768)
  extra.progress = ({ done, size }) => { $('progress').value = 0.3 + 0.2 * done / size }
  let best
  try {
    // Welche Fassung am ähnlichsten klingt, hängt von Raum und Stimme ab. Also alle ausprobieren und vergleichen.
    for (const [name, take, clean] of [['Englisch', takes[1], true], ['Englisch ungefiltert', takes[1], false], ['Deutsch', takes[0], true]]) {
      const made = await extra('encodeVoice', take, clean)
      $('progress').value = Math.min(0.95, $('progress').value + 0.15)
      await useVoice(print, made.data)
      const test = await proof(print)
      log(`Stimme aus ${name}: Abstand zum Rauschen ${made.clarity.toFixed(0)} dB, ${made.seconds.toFixed(1)} s, verständlich ${Math.round(test.clear * 100)} %, Ähnlichkeit ${test.alike.toFixed(2)}, Speicher ${made.memory.join('+')} MB`)
      const worth = Math.min(test.clear, 0.85) * 2 + test.alike
      if (!best || worth > best.worth) best = { ...test, worth, data: made.data }
    }
  } finally { extra.end() }
  if (best.clear < 0.6) {
    computing = false
    show({ step: 2, title: 'Das wurde noch nicht gut', detail: 'Deine Stimme war nicht klar genug zu verstehen. Such dir einen ruhigen Platz und halte das iPhone beim Lesen etwa 30 cm vor den Mund.', orb: 'warnung', main: ['Noch einmal lesen', act(record)] })
    return
  }
  // Die Aufnahmen selbst bleiben auch hier, damit eine neue Fassung kein neues Vorlesen braucht.
  await keep('probe-1', takes[0].slice().buffer)
  await keep('probe-2', takes[1].slice().buffer)
  await keep('abdruck-2', print.slice().buffer)
  await keep('stimme-3', best.data.slice().buffer)
  await useVoice(print, best.data)
  example = best.sound
  computing = false
  if (sound.closed) home()
  else await demo()
}

function joined(parts) {
  const all = new Float32Array(parts.length * 512)
  parts.forEach((p, i) => all.set(p, i * 512))
  return all
}

const sentence = 'Hello! This is my voice, and now I can speak English with you.'
const words = text => text.toLowerCase().match(/[a-z]+/g) ?? []
const known = text => { const heard = new Set(words(text)), all = words(sentence); return all.filter(w => heard.has(w)).length / all.length }

/** Spricht den Probesatz unhörbar und prüft selbst, ob er zu verstehen ist und nach dir klingt. */
async function proof(print) {
  const parts = []
  engine.sounds.set(-3, ({ sound: part }) => parts.push(part))
  await engine('speak', sentence, -3).finally(() => engine.sounds.delete(-3))
  const all = new Float32Array(parts.reduce((sum, p) => sum + p.length, 0))
  parts.reduce((at, p) => (all.set(p, at), at + p.length), 0)
  const low = lower(all), { text } = await engine('recognize', low, 'en'), made = await imprint(low)
  return { sound: all, clear: known(text), alike: made.reduce((sum, x, i) => sum + x * print[i], 0) }
}

let example
async function demo() {
  stay()
  show({ step: 2, title: 'So klingst du auf Englisch', detail: 'Drück jetzt am iPhone auf „Lauter“, bis es gut zu hören ist. So laut hört dich später dein Gegenüber.', orb: 'laut' })
  const before = sound.loudness, switched = await sound.route(sound.speaker), heard = []
  // Das Mikrofon hört mit. So steht im Protokoll, ob der Ton wirklich sauber aus dem iPhone kam.
  const end = sound.tap(16000, part => heard.push(part))
  sound.play(example)
  await sound.silence()
  await wait(0.3)
  end()
  stay()
  const all = joined(heard)
  const { text } = await engine('recognize', all, 'en'), loud = Math.sqrt(all.reduce((sum, x) => sum + x * x, 0) / all.length)
  log(`Hörprobe: Umschalten ${switched} ms, Mikrofon ${(20 * Math.log10((loud + 1e-5) / (before + 1e-5))).toFixed(0)} dB lauter, davon verstanden ${Math.round(known(text) * 100)} %, ${sound.context.sampleRate} Hz, ${sound.context.state}`)
  show({ step: 2, title: 'Hast du dich gehört?', detail: 'Zu leise? Dann hör es dir noch einmal an und drück währenddessen am iPhone auf „Lauter“.', main: ['Ja, weiter', () => { quiet(); home() }], more: ['Noch einmal anhören', act(demo)] })
}

// --- Fertig eingerichtet ---
const home = () => show({
  title: 'Bereit', detail: 'Setz die AirPods ein und leg das iPhone zwischen euch. Du sprichst Deutsch, dein Gegenüber Englisch.', orb: 'gut',
  main: ['Gespräch starten', act(start)],
  more: ['Stimme neu aufnehmen', askVoice],
})

async function start() {
  show({ title: 'Einen Moment', detail: 'Mikrofon und AirPods werden verbunden.' })
  const { silent, foreign } = await open()
  if (silent) return microphoneDead()
  if (foreign) {
    quiet()
    return show({ title: 'Das iPhone hört gerade über die AirPods', detail: 'So versteht es dein Gegenüber schlecht. Nimm die AirPods kurz heraus, setz sie wieder ein und versuch es noch einmal.', orb: 'warnung', main: ['Noch einmal', act(start)] })
  }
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
  const need = await missing().catch(error => { log(`Speicher: ${error.message}`); throw error })
  if (!need.open.length) return load()
  log(`Es fehlen ${need.open.length} Teile, vorhanden ${need.known}`)
  show({ step: 0, title: 'Dein Dolmetscher', detail: need.known ? 'Die neue Fassung hat andere Stimmen. Lade sie einmal herunter, danach geht alles auch ohne Internet.' : 'Du sprichst Deutsch, dein Gegenüber hört dich auf Englisch. Lade ihn einmal herunter, danach geht er auch ohne Internet.', main: [`Herunterladen (${Math.round(need.size / 1e6)} MB)`, act(() => load(need))] })
}
begin().catch(fail)
