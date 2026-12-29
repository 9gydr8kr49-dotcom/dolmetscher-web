// Hört laufend zu: Wo beginnt und endet ein Satz, und wer spricht? Eigener Hintergrund, damit das Rechnen am Satz
// davor das Zuhören nie aufhält.
import { memories } from './memory.js'
import * as ort from './vendor/ort.wasm.min.mjs'
import { fbank } from './fbank.js'
import { bytes } from './files.js'
import { createSmartTurnFeatureExtractor } from './vendor/turn-features.js'

ort.env.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href
ort.env.wasm.numThreads = 1
const block = 512, rate = 16000, seconds = blocks => blocks * block / rate
const rules = { lead: 0.35, pause: 0.26, end: 0.4, mine: 0.5, theirs: 0.85, torn: 1.1, openEnd: 1.4, thinking: 1.7, unknown: 1.1, late: 0.5, shortest: 0.35, longest: 14, patient: 10 }

const tone = createSmartTurnFeatureExtractor()
let vad, print, turn, h, c
const loading = (async () => {
  const open = async name => ort.InferenceSession.create(await bytes(name), { executionProviders: ['wasm'] })
  vad = await open('vad.onnx')
  print = await open('stimme.onnx')
  turn = await open('satzende.onnx')
  fresh()
})()
function fresh() { h = new ort.Tensor('float32', new Float32Array(128), [2, 1, 64]); c = new ort.Tensor('float32', new Float32Array(128), [2, 1, 64]) }

async function imprint(sound) {
  const { data, count } = fbank(sound)
  const { embs } = await print.run({ feats: new ort.Tensor('float32', data, [1, count, 80]) })
  const norm = Math.hypot(...embs.data)
  return Float32Array.from(embs.data, x => x / norm)
}

const join = parts => { const all = new Float32Array(parts.length * block); parts.forEach((p, i) => all.set(p, i * block)); return all }
let past = [], speech = null, deaf = false, reading = false, number = 0

/** Das Mikrofon des iPhones ist ohne Aufbereitung sehr leise. Der Lauteste der letzten Sekunden gibt das Maß vor. */
let top = 0.03
function louder(sound) {
  let peak = 0
  for (const x of sound) peak = Math.max(peak, Math.abs(x))
  top = Math.max(0.01, peak, top * 0.997)
  return sound.map(x => x * 0.5 / top)
}

/** Zustand eines Satzes: `quiet` zählt die Stille am Ende. Bei kurzer Stille wird schon gerechnet („vielleicht“),
 *  bei etwas längerer gilt der Satz als beendet. Spricht die Person weiter, verfällt das Vorgerechnete. */
async function hear(sound) {
  if (deaf) return
  const result = await vad.run({ x: new ort.Tensor('float32', louder(sound), [1, block]), h, c })
  h = result.new_h; c = result.new_c
  const talking = result.prob.data[0] > (speech ? 0.35 : 0.5)
  if (reading) { postMessage({ event: 'block', talking }); return }
  if (!speech) {
    past.push(sound)
    if (seconds(past.length) > rules.lead) past.shift()
    run = talking ? run + 1 : 0
    if (run >= 3) { speech = { id: ++number, parts: past, voiced: run, quiet: 0 }; past = []; run = 0; postMessage({ event: 'spricht', id: number }) }
    return
  }
  speech.parts.push(sound)
  if (talking) {
    speech.voiced++
    speech.quiet = 0
    speech.verdict = speech.over = undefined
    if (speech.asked) { speech.asked = false; postMessage({ event: 'weiter', id: speech.id }) }
  } else speech.quiet++
  const still = seconds(speech.quiet), long = seconds(speech.parts.length) > rules.longest
  if (!speech.asked && (still >= rules.pause || long)) {
    if (seconds(speech.voiced) < rules.shortest) { if (still > rules.end) drop(); return }
    speech.over ??= long ? 1 : await complete(join(speech.parts))
    // Mitten im Satz lohnt das Verstehen noch nicht, meist geht es gleich weiter.
    if (still < needed(speech) - 0.5 && speech.over < 0.1) return
    speech.asked = true
    const all = join(speech.parts), current = speech
    postMessage({ event: 'vielleicht', id: speech.id, sound: all, tone: speech.over, still })
    postMessage({ event: 'stimme', id: current.id, print: await imprint(all) })
  }
  if (speech?.asked && (still >= needed(speech) || long)) { postMessage({ event: 'fertig', id: speech.id }); drop() }
}
/** Eine Atempause beendet noch keinen Satz. Nur wenn Tonfall (Smart Turn) und Text beide „fertig“ sagen, geht es
 *  schnell. Beim Gegenüber darf die Pause länger sein: In dieser Zeit wird die Übersetzung ohnehin schon vorbereitet. */
function needed({ over, verdict, who, parts }) {
  if (seconds(parts.length) > rules.patient) return rules.late
  if (over < 0.1) return rules.thinking
  if (!verdict) return rules.unknown
  if (verdict === 'ganz' && over >= 0.6) return who === 'ich' ? rules.mine : rules.theirs
  return verdict === 'ganz' || over >= 0.6 ? rules.torn : rules.openEnd
}

/** Wie wahrscheinlich ist der Satz am Tonfall zu Ende? Zählt die letzten acht Sekunden. */
async function complete(sound) {
  const features = tone.extract(sound.slice(-128000).map(x => x * 0.5 / top))
  return (await turn.run({ [turn.inputNames[0]]: new ort.Tensor('float32', features, [1, 80, 800]) }))[turn.outputNames[0]].data[0]
}
let run = 0
function drop() { past = speech ? speech.parts.slice(-10) : []; speech = null; run = 0 }

let queue = loading
const work = {
  hear: ({ sound }) => hear(sound),
  // Nach dem Verstehen: Klingt der Satz vollständig oder geht er wohl weiter?
  verdict: ({ id, verdict, who }) => { if (speech?.id === id && speech.asked) Object.assign(speech, { verdict, who }) },
  // Solange das iPhone selbst laut spricht, nicht zuhören.
  deaf: ({ on }) => { deaf = on; if (on) { if (speech) postMessage({ event: 'weiter', id: speech.id }); speech = null; past = []; run = 0 } else fresh() },
  // Beim Vorlesen nur melden, ob gerade gesprochen wird.
  read: ({ on }) => { reading = on; speech = null; past = []; run = 0; fresh() },
  imprint: async ({ sound, id }) => postMessage({ event: 'stimme', id, print: await imprint(sound) }),
}
onmessage = ({ data }) => { queue = queue.then(() => work[data.do](data)).catch(error => postMessage({ event: 'fehler', text: String(error.message ?? error) })) }
loading.then(() => postMessage({ event: 'bereit', memory: memories.map(m => m.buffer.byteLength >> 20) }), error => postMessage({ event: 'fehler', text: String(error.message ?? error) }))
