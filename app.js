import { Sound } from './sound.js'
import { People } from './people.js'
import { Talk } from './talk.js'
import { $, show, level } from './screen.js'
import { partner, pairs, languages, choose } from './languages.js'
import { keep, kept, forget, missing, fetchAll } from './files.js'
import { log, copyLog, lastLines } from './log.js'
import { background } from './background.js'

const wait = seconds => new Promise(done => setTimeout(done, seconds * 1000))
const version = 'Prototyp 21'
const mine = `stimme-${partner.code}`
let engine, whisper, ears, sound, talk, people, meter, guard, idle, computing = false, step = false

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
  rest()
  clearInterval(meter)
  clearTimeout(idle)
  sound?.close()
}
/** Gespräch zu Ende, aber Mikrofon und Ausgang bleiben offen: Das iPhone wählt beides sonst bei jedem Schritt neu und
 *  nimmt dann manchmal die AirPods. Nach zwei Minuten ohne Benutzung wird alles freigegeben. */
function rest() {
  clearInterval(guard)
  talk?.stop()
  talk = null
  if (sound) sound.onear = null
  clearTimeout(idle)
  idle = setTimeout(() => { if (!talk && !computing) quiet() }, 120000)
}

async function open() {
  clearTimeout(idle)
  if (sound?.ready) { await sound.look(); return sound.state() }
  quiet()
  clearTimeout(idle)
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
  await prepareEars()
  const [print, voice, take, made] = await Promise.all([kept('abdruck-2'), kept(mine), kept('probe-1'), kept(`${mine}-neu`)])
  if (made) return pick(new Float32Array(made))
  if (print && voice) { await prepareRest(paint); await useVoice(print, voice); return home() }
  // Wurde die Seite beim Erstellen der Stimme unterbrochen, ist die Aufnahme noch da.
  if (take && !await kept(`versuch-${partner.code}`)) return create(new Float32Array(take))
  askMicrophone()
}

/** Nur das Gehör. Mehr braucht es zum Einrichten nicht, das spart viel Speicher. */
async function prepareEars() {
  ears = new Worker('ears.js?28&mb=256', { type: 'module' })
  await new Promise((done, fail) => {
    ears.onmessage = ({ data }) => data.event === 'bereit' ? done() : fail(new Error(data.text))
    ears.onerror = event => fail(new Error(event.message || 'Gehör gestoppt'))
  })
}

/** Verstehen, Übersetzen und Sprechen. Alles läuft einmal zur Probe, damit im Gespräch kein Speicher mehr dazukommt. */
async function prepareRest(paint) {
  if (engine) return
  const begin = performance.now(), times = [], step = async (name, work) => { await work; times.push(`${name} ${((performance.now() - begin) / 1000).toFixed(1)}`); paint(times.length / 6) }
  paint(0)
  engine = background('engine.js', 1024)
  await step('ASR', engine('loadASR'))
  whisper = background('whisper.js', 512)
  await Promise.all([
    (async () => {
      await step('MT', engine('loadMT', pairs(partner)))
      await step('TTS', engine('loadTTS', partner.code))
      await step('Probe', (async () => {
        for (const way of [partner.mine, partner.theirs]) await engine('translate', 'Taxi, Hotel.', ...way.slice(1))
        await engine('recognize', new Float32Array(16000 * 12), partner.theirs[0])
      })())
    })(),
    step('Ohr', whisper('load')),
  ])
  const { threads, memory } = await engine('about')
  log(`${version}, ${navigator.userAgent.match(/Version\/[\d.]+/)?.[0] ?? 'anderer Browser'}, bereit nach s: ${times.join(', ')}, Kerne ${threads}+${threads} von ${navigator.hardwareConcurrency}, Speicher ${memory.join('+')} MB, dauerhaft ${await navigator.storage?.persisted?.()}`)
}

async function useVoice(print, voice) {
  people = new People(new Float32Array(print))
  const data = new Float32Array(voice)
  await engine('useVoice', { data, shape: [1, data.length / 1024, 1024] })
  // Einmal zur Probe sprechen, dann ist der erste echte Satz schneller.
  await engine('speak', 'Taxi, hotel.', -1)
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
  if (people) { rest(); home() } else askVoice()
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
// Nur auf Deutsch: Die Stimme muss für jede Sprache taugen, auch für solche, die man selbst nicht lesen kann.
const text = 'Guten Tag, ich bin heute zum ersten Mal hier und freue mich sehr darauf. Können Sie mir bitte den Weg zum Bahnhof zeigen? Ich würde gern noch vor dem Abend ankommen und unterwegs etwas Gutes essen.'
const askVoice = () => show({ step: 2, title: 'Jetzt deine Stimme', detail: 'Du liest einen kurzen Text auf Deutsch vor. Danach spricht der Dolmetscher mit deiner Stimme. Die Aufnahme bleibt auf dem iPhone.', main: ['Los geht’s', act(record)], more: people && ['Abbrechen', () => { rest(); home() }] })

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
  let take
  while (!take) {
    stay()
    show({ step: 2, title: 'Lies das laut vor', detail: 'Lies in Ruhe, ich merke selbst, wenn du fertig bist.', text, orb: 'hören', progress: 0 })
    const parts = []
    let loud = 0
    const end = sound.tap(24000, part => { parts.push(part); for (const x of part) loud = Math.max(loud, Math.abs(x)) })
    const good = await heard((spoken, still, passed) => {
      // Der Balken folgt der gesprochenen Zeit. Ganz voll wird er erst, wenn die Aufnahme wirklich fertig ist.
      $('progress').value = Math.min(0.95, spoken / 10)
      return spoken > 6.5 && still > 1.4 || spoken > 16 ? true : passed > (spoken > 0.5 ? 35 : 12) ? false : undefined
    }).finally(end)
    log(`Stimmprobe: ${(parts.length * 512 / 24000).toFixed(1)} s, Spitze ${loud.toFixed(4)}, ${good ? 'gut' : 'zu wenig Sprache'}`)
    if (good) take = joined(parts)
    else await new Promise(next => show({ step: 2, title: 'Das war zu kurz', detail: 'Lies bitte den ganzen Text laut vor.', orb: 'warnung', main: ['Noch einmal lesen', next] }))
  }
  show({ step: 2, title: 'Fertig, danke', orb: 'gut', progress: 1 })
  await wait(1)
  stay()
  // Die Aufnahme bleibt auf dem Gerät, damit eine neue Fassung kein neues Vorlesen braucht.
  await keep('probe-1', take.slice().buffer)
  await create(take)
}

/** Aus der Aufnahme wird die Stimme. Das braucht viel Speicher, den Safari erst beim Neuladen der Seite sicher
 *  zurückgibt. Deshalb wird das Ergebnis abgelegt und danach frisch geöffnet. */
async function create(take) {
  computing = true
  const paint = share => show({ step: 2, title: 'Deine Stimme entsteht', detail: 'Das dauert beim ersten Mal bis zu einer Minute.', progress: share })
  paint(0.05)
  await keep(`versuch-${partner.code}`, new Uint8Array(1).buffer)
  engine?.end(); whisper?.end(); engine = whisper = undefined
  await keep('abdruck-2', (await imprint(lower(take))).slice().buffer)
  const extra = background('engine.js', 768), both = []
  // Ob die Fassung mit oder ohne Rauschfilter ähnlicher klingt, hängt von Raum und Stimme ab.
  for (const clean of [true, false]) {
    const { data, clarity, seconds, memory } = await extra('encodeVoice', take, clean, partner.code)
    log(`Stimme ${clean ? 'gefiltert' : 'ungefiltert'}: Abstand zum Rauschen ${clarity.toFixed(0)} dB, ${seconds.toFixed(1)} s, Speicher ${memory.join('+')} MB`)
    both.push(data)
    paint(both.length * 0.2)
  }
  extra.end()
  // Die Fassungen können verschieden lang sein. Vorne steht, wie lang die erste ist.
  const all = new Float32Array(1 + both[0].length + both[1].length)
  all[0] = both[0].length
  all.set(both[0], 1)
  all.set(both[1], 1 + both[0].length)
  await keep(`${mine}-neu`, all.buffer)
  quiet()
  // Safari Zeit geben, den Speicher zurückzunehmen.
  await wait(1.5)
  location.reload()
}

/** Nach dem Neuladen: beide Fassungen sprechen lassen und die bessere behalten. */
async function pick(both) {
  computing = true
  await prepareRest(share => show({ step: 2, title: 'Deine Stimme entsteht', detail: 'Gleich kannst du sie hören.', progress: 0.4 + share * 0.5 }))
  const print = new Float32Array(await kept('abdruck-2')), half = 1 + both[0]
  let best
  for (const [name, data] of [['gefiltert', both.slice(1, half)], ['ungefiltert', both.slice(half)]]) {
    await useVoice(print, data)
    const test = await proof(print), worth = Math.min(test.clear, 0.85) * 2 + test.alike
    log(`Stimme ${name}: verständlich ${Math.round(test.clear * 100)} %, Ähnlichkeit ${test.alike.toFixed(2)}`)
    if (!best || worth > best.worth) best = { ...test, worth, data }
  }
  await forget(`${mine}-neu`)
  computing = false
  if (best.clear < 0.6) {
    people = undefined
    return show({ step: 2, title: 'Das wurde noch nicht gut', detail: 'Deine Stimme war nicht klar genug zu verstehen. Such dir einen ruhigen Platz und halte das iPhone beim Lesen etwa 30 cm vor den Mund.', orb: 'warnung', main: ['Noch einmal lesen', act(record)] })
  }
  await keep(mine, best.data.slice().buffer)
  await forget(`versuch-${partner.code}`)
  await useVoice(print, best.data)
  example = best.sound
  show({ step: 2, title: 'Deine Stimme ist fertig', detail: `Hör dir an, wie du auf ${partner.name} klingst.`, orb: 'gut', main: ['Anhören', act(async () => { await open(); await demo() })], more: ['Überspringen', home] })
}

function joined(parts) {
  const all = new Float32Array(parts.length * 512)
  parts.forEach((p, i) => all.set(p, i * 512))
  return all
}

const words = text => text.toLowerCase().match(/\p{L}+/gu) ?? []
const known = text => { const heard = new Set(words(text)), all = words(partner.sample); return all.filter(w => heard.has(w)).length / all.length }

/** Spricht den Probesatz unhörbar und prüft selbst, ob er zu verstehen ist und nach dir klingt. */
async function proof(print) {
  const parts = []
  engine.sounds.set(-3, ({ sound: part }) => parts.push(part))
  await engine('speak', partner.sample, -3).finally(() => engine.sounds.delete(-3))
  const all = new Float32Array(parts.reduce((sum, p) => sum + p.length, 0))
  parts.reduce((at, p) => (all.set(p, at), at + p.length), 0)
  const low = lower(all), { text } = await engine('recognize', low, partner.code), made = await imprint(low)
  return { sound: all, clear: known(text), alike: made.reduce((sum, x, i) => sum + x * print[i], 0) }
}

let example
async function demo() {
  stay()
  show({ step: 2, title: `So klingst du auf ${partner.name}`, detail: 'Drück jetzt am iPhone auf „Lauter“, bis es gut zu hören ist. So laut hört dich später dein Gegenüber.', orb: 'laut' })
  const before = sound.loudness, switched = await sound.route(sound.speaker), heard = []
  // Das Mikrofon hört mit. So steht im Protokoll, ob der Ton wirklich sauber aus dem iPhone kam.
  const end = sound.tap(16000, part => heard.push(part))
  sound.play(example)
  await sound.silence()
  await wait(0.3)
  end()
  stay()
  const all = joined(heard)
  const { text } = await engine('recognize', all, partner.code), loud = Math.sqrt(all.reduce((sum, x) => sum + x * x, 0) / all.length)
  log(`Hörprobe: Umschalten ${switched} ms, Mikrofon ${(20 * Math.log10((loud + 1e-5) / (before + 1e-5))).toFixed(0)} dB lauter, davon verstanden ${Math.round(known(text) * 100)} %, ${sound.context.sampleRate} Hz, ${sound.context.state}`)
  show({ step: 2, title: 'Hast du dich gehört?', detail: 'Zu leise? Dann hör es dir noch einmal an und drück währenddessen am iPhone auf „Lauter“.', main: ['Ja, weiter', () => { rest(); home() }], more: ['Noch einmal anhören', act(demo)] })
}

// --- Fertig eingerichtet ---
const home = () => show({
  title: 'Bereit', detail: 'Setz die AirPods ein und leg das iPhone zwischen euch.', orb: 'gut', choose: true,
  main: ['Gespräch starten', act(start)],
  more: ['Stimme neu aufnehmen', askVoice],
})

async function start(alone = false) {
  step = false
  show({ title: 'Einen Moment', detail: 'Mikrofon und AirPods werden verbunden.' })
  const { silent } = await open()
  if (silent) return microphoneDead()
  // Gleich nach dem Einsetzen stehen die AirPods manchmal noch nicht in der Liste.
  for (let i = 0; i < 8 && !sound.ear && !alone; i++) { await wait(0.25); stay(); await sound.look() }
  if (!sound.ear && !alone) {
    // Sobald sie da sind, geht es von selbst los.
    sound.onear = () => { if (sound.ear && !talk) { sound.onear = null; act(start)() } }
    return show({ title: 'Setz deine AirPods ein', detail: 'Es geht von selbst los, sobald sie verbunden sind. Ohne AirPods spricht das iPhone laut, erst nach zwei Sekunden Stille, und hört währenddessen nicht zu.', orb: 'warnung', main: ['Ohne AirPods starten', act(() => start(true))], more: ['Zurück', () => { rest(); home() }] })
  }
  sound.onear = null
  if (!alone && sound.ear) {
    if (!Sound.way) show({ title: 'Einen Moment', detail: 'Das iPhone prüft einmal den Ton. Lass die AirPods im Ohr, du hörst gleich kurze Töne.' })
    await sound.settle()
    stay()
    // Safari lässt das iPhone-Mikrofon nicht von selbst neben den AirPods laufen. Im Kontrollzentrum lässt es sich wählen.
    if (Sound.way === 'wechsel' && !localStorage.getItem('eingang-20')) return step = true, show({
      title: 'Ein Handgriff am iPhone', orb: 'warnung',
      detail: 'Wisch oben rechts nach unten, tippe oben auf „Safari-Steuerungen“ und wähle neben „Audioeingang“ das iPhone-Mikrofon. Komm danach hierher zurück.',
      main: ['Erledigt, prüfen', act(async () => {
        step = false
        show({ title: 'Einen Moment', detail: 'Lass die AirPods im Ohr, du hörst gleich kurze Töne.' })
        await sound.settle(true); stay()
        localStorage.setItem('eingang-20', Sound.way)
        await engage()
      })],
      more: ['Ohne diesen Schritt weiter', act(async () => { step = false; localStorage.setItem('eingang-20', 'nein'); await engage() })],
    })
  }
  await engage()
}

async function engage() {
  await sound.route(sound.rest)
  if (sound.foreign) log('Gespräch läuft mit dem Mikrofon der AirPods')
  sound.alive = performance.now()
  sound.watched = sound.mute = undefined
  guard = setInterval(() => sound.watch(), 500)
  $('list').replaceChildren()
  talk = new Talk({ engine, whisper, ears, sound, people, partner, leave: () => { rest(); home() } })
}

// Wer die Seite verlässt oder eine andere App öffnet, bekommt das Mikrofon sofort zurück.
function leave() {
  if (!sound || sound.closed) return
  const talked = !!talk
  step = false
  quiet()
  log('Seite verlassen, Mikrofon freigegeben')
  if (talked) show({ title: 'Pausiert', detail: 'Das Mikrofon ist frei für andere Apps.', main: ['Weiter sprechen', act(start)], more: ['Beenden', home] })
  else if (computing) return
  else if (people) home()
  else askMicrophone()
}
// Während des Handgriffs im Kontrollzentrum muss das Mikrofon offen bleiben, sonst verschwindet dort die Auswahl.
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return
  if (!step) return leave()
  log('Seite verdeckt, Mikrofon bleibt für den Handgriff offen')
  setTimeout(() => { if (document.hidden) leave() }, 60000)
})
addEventListener('pagehide', leave)
addEventListener('unhandledrejection', event => { if (!event.reason?.left) log(`Fehler: ${event.reason?.message ?? event.reason}`) })
$('copy').onclick = copyLog
for (const [code, { name }] of Object.entries(languages)) $('language').add(new Option(name, code, false, code === partner.code))
$('language').onchange = event => choose(event.target.value)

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
  show({ step: 0, title: 'Dein Dolmetscher', detail: `Du sprichst Deutsch, dein Gegenüber hört dich auf ${partner.name}. Lade die Sprache einmal herunter, danach geht alles auch ohne Internet.`, choose: true, main: [`Herunterladen (${Math.round(need.size / 1e6)} MB)`, act(() => load(need))] })
}
begin().catch(fail)
