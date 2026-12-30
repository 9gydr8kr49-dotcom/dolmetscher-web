// Hört laufend zu: Wo beginnt und endet ein Satz, und wer spricht? Eigener Hintergrund, damit das Rechnen am Satz
// davor das Zuhören nie aufhält.
import { memories } from './memory.js'
import * as ort from './vendor/ort.wasm.min.mjs'
import { fbank } from './fbank.js'
import { bytes, release } from './files.js'
import { createSmartTurnFeatureExtractor } from './vendor/turn-features.js'

ort.env.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href
ort.env.wasm.numThreads = 1
const block = 512, rate = 16000, seconds = blocks => blocks * block / rate
const rules = { lead: 0.35, pause: 0.16, twice: 0.6, every: 0.4, first: 1, mineEvery: 5, end: 0.35, whole: 1.3, torn: 1.6, unsure: 2, openEnd: 3.5, thinking: 2.5, shortest: 0.3 }

const tone = createSmartTurnFeatureExtractor()
let vad, print, turn, h, c
const loading = (async () => {
  const open = async name => { const data = await bytes(name), session = await ort.InferenceSession.create(data, { executionProviders: ['wasm'] }); release(data); return session }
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

/** Das Mikrofon des iPhones ist ohne Aufbereitung sehr leise. Der Lauteste der letzten Sekunden gibt das Maß vor.
 *  Ist niemand mehr dran, sinkt es schnell: Wer leiser spricht als die Person davor, wäre sonst lange nicht zu hören.
 *  In den Atempausen eines Satzes bleibt es, sonst klingt Rauschen dort wie Sprache. */
let top = 0.03
function louder(sound) {
  let peak = 0
  for (const x of sound) peak = Math.max(peak, Math.abs(x))
  top = Math.max(0.01, peak, top * (speech || reading ? 0.997 : 0.98))
  return sound.map(x => x * 0.5 / top)
}

/** `parts` ist alles, was noch nicht übersetzt ist. In jeder kleinen Pause und sonst alle `every` Sekunden geht es zum
 *  Verstehen. Wer fertig ist, zeigt erst die längere Stille („fertig“). */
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
    if (run >= 3) { speech = { id: ++number, parts: past, flags: past.map((_, i) => i >= past.length - run), cut: 0, voiced: run, quiet: 0, sent: 0 }; past = []; run = 0; postMessage({ event: 'spricht', id: number }) }
    return
  }
  speech.parts.push(sound); speech.flags.push(talking)
  if (talking) {
    speech.voiced++
    if (speech.quiet) speech.passed = speech.twice = false
    if (seconds(speech.quiet) >= 0.4) postMessage({ event: 'weiter', id: speech.id, at: speech.cut + speech.parts.length - 1 - speech.quiet + 4, still: seconds(speech.quiet), tone: speech.over })
    speech.quiet = 0
    speech.verdict = speech.over = undefined; speech.late = false
  } else speech.quiet++
  const still = seconds(speech.quiet)
  if (seconds(speech.voiced) < rules.shortest) { if (still > rules.end) drop(); return }
  if (still >= rules.pause && !speech.passed) { speech.passed = true; await give(speech.parts.length - speech.quiet + 4) }
  // Direkt am Wortende setzt die Erkennung oft ein Komma statt des Punkts. Mit mehr Stille dahinter hört sie es richtig.
  else if (still >= rules.twice && !speech.twice && speech.verdict && speech.verdict !== 'ganz') { speech.twice = true; await give(speech.parts.length - speech.quiet + 4) }
  else if (talking && seconds(speech.parts.length) >= rules.first && seconds(speech.parts.length - speech.sent) >= (speech.who === 'ich' ? rules.mineEvery : rules.every)) await give()
  if (still >= rules.end) {
    // Mit etwas mehr Stille urteilt der Tonfall sicherer als in der ersten kleinen Pause.
    if (!speech.late) { speech.late = true; if (!(speech.over >= 0.9)) speech.over = await complete(join(speech.parts)) }
    if (still >= needed(speech)) { postMessage({ event: 'fertig', id: speech.id, tone: speech.over, still }); drop() }
  }
}
/** Orte zählen ab Beginn des Sprechens, damit sie auch nach einem Schnitt noch stimmen. */
async function give(pause) {
  const { id, cut, parts, voiced } = speech, sound = join(parts)
  speech.sent = parts.length
  postMessage({ event: 'stück', id, cut, length: parts.length, pause, sound, print: !speech.sure && (seconds(voiced) > 0.8 || pause) ? await imprint(sound.slice(-6 * rate)) : undefined })
  // Der Tonfall kommt nach, während der Text schon entsteht.
  if (pause && speech.who !== 'ich') postMessage({ event: 'tonfall', id, length: parts.length, tone: speech.over = await complete(sound) })
}
/** So lange muss es still sein, bis ein Satz als beendet gilt. Tonfall und Text allein genügen nie: „Ich gehe am Strand
 *  entlang“ klingt fertig, und nach dem Luftholen kommt „bevor ich zur Arbeit gehe“. Wer mitten im Satz lange Pausen
 *  macht, bekommt mehr Zeit (`patience`). */
function needed(speech) { return Math.max(silence(speech), speech.patience ?? 0) }
function silence({ over, verdict }) {
  if (over < 0.1) return rules.thinking
  if (!verdict) return rules.torn
  if (verdict === 'ganz') return over >= 0.8 ? rules.whole : rules.torn
  return over >= 0.95 || verdict === 'ohne Punkt' ? rules.unsure : rules.openEnd // Der Text klingt offen, die Stimme aber fertig: meist nur ein falsch gehörtes Komma.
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
  verdict: ({ id, verdict, who, sure, patience }) => { if (speech?.id === id) { speech.patience = patience; speech.who = who; speech.sure = sure; if (speech.passed) speech.verdict = verdict } },
  // Bis hierhin ist alles übersetzt.
  cut: ({ id, at }) => { if (speech?.id === id && at > speech.cut) { const n = at - speech.cut; speech.parts.splice(0, n); speech.flags.splice(0, n); speech.voiced = speech.flags.filter(Boolean).length; speech.cut = at; speech.sent = Math.max(0, speech.sent - n) } },
  // Solange das iPhone selbst laut spricht, nicht zuhören.
  deaf: ({ on }) => { deaf = on; if (on) { if (speech) postMessage({ event: 'fertig', id: speech.id, tone: 0, still: 0 }); speech = null; past = []; run = 0 } else fresh() },
  // Beim Vorlesen nur melden, ob gerade gesprochen wird.
  read: ({ on }) => { reading = on; speech = null; past = []; run = 0; fresh() },
  imprint: async ({ sound, id }) => postMessage({ event: 'stimme', id, print: await imprint(sound) }),
}
onmessage = ({ data }) => { queue = queue.then(() => work[data.do](data)).catch(error => postMessage({ event: 'fehler', text: String(error.message ?? error) })) }
loading.then(() => postMessage({ event: 'bereit', memory: memories.map(m => m.buffer.byteLength >> 20) }), error => postMessage({ event: 'fehler', text: String(error.message ?? error) }))
