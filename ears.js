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
const rules = { lead: 0.35, pause: 0.16, twice: 0.6, every: 0.4, first: 1, mineEvery: 5, end: 0.35, sure: 0.8, whole: 1.3, breath: 1.8, torn: 1.6, unsure: 2, openEnd: 3.5, thinking: 2.5, shortest: 0.3 }

const tone = createSmartTurnFeatureExtractor()
let vad, print, turn, head, h, c
const loading = (async () => {
  const open = async name => { const data = await bytes(name), session = await ort.InferenceSession.create(data, { executionProviders: ['wasm'] }); release(data); return session }
  vad = await open('vad.onnx')
  print = await open('stimme.onnx')
  turn = await open('satzende-2.onnx')
  head = new Float32Array((await bytes('satzende-2.kopf')).buffer)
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
/** Alles bisher Gesprochene. Wechselte mitten darin das Mikrofon, ist der Rest plötzlich viel leiser: Dann wird er so weit
 *  angehoben, dass beide Teile gleich laut sind. */
function spoken(speech) {
  const { parts, flags, cut, jump } = speech
  let at = jump - cut
  if (!(at > 0) || at >= parts.length) return join(parts)
  const power = part => { let sum = 0; for (const x of part) sum += x * x; return sum / block }
  const level = (from, to) => { let sum = 0, count = 0; for (let i = from; i < to; i++) if (flags[i]) { sum += power(parts[i]); count++ } return count > 4 ? Math.sqrt(sum / count) : 0 }
  const before = level(0, at), after = level(at + delay, parts.length)
  if (!before || !after) return join(parts)
  // Die Meldung kommt manchmal vor dem letzten Ton des alten Mikrofons an. Der bleibt, wie er ist.
  for (let i = Math.min(parts.length, at + delay) - 1; i >= at; i--) if (Math.sqrt(power(parts[i])) > after * 4) { at = i + 1; break }
  const lift = Math.min(40, Math.max(0.05, before / after))
  return join(parts.map((p, i) => i < at ? p : p.map(x => x * lift)))
}
/** So viele Blöcke lang kann nach der Meldung noch Ton vom alten Mikrofon kommen. */
const delay = 12
/** Gezählt in Blöcken: jetzt, und wann zuletzt ein Satz zu Ende war. */
let clock = 0, ended = -1e4
let past = [], speech = null, deaf = false, reading = false, number = 0

/** Das Mikrofon des iPhones ist ohne Aufbereitung sehr leise. Der Lauteste der letzten Sekunden gibt das Maß vor.
 *  Ist niemand mehr dran, sinkt es schnell: Wer leiser spricht als die Person davor, wäre sonst lange nicht zu hören.
 *  In den Atempausen eines Satzes bleibt es, sonst klingt Rauschen dort wie Sprache. */
let top = 0.03, floor = 0.01, settle = 0
function louder(sound) {
  let peak = 0
  for (const x of sound) peak = Math.max(peak, Math.abs(x))
  top = Math.max(floor, peak, top * (settle > 0 ? 0.88 : speech || reading ? 0.997 : 0.98))
  settle--
  return sound.map(x => x * 0.5 / top)
}

/** `parts` ist alles, was noch nicht übersetzt ist. In jeder kleinen Pause und sonst alle `every` Sekunden geht es zum
 *  Verstehen. Wer fertig ist, zeigt erst die längere Stille („fertig“). */
async function hear(sound) {
  clock++
  for (const x of sound) loudest = Math.max(loudest, Math.abs(x))
  if (deaf) return
  const result = await vad.run({ x: new ort.Tensor('float32', louder(sound), [1, block]), h, c })
  h = result.new_h; c = result.new_c
  likely = Math.max(likely, result.prob.data[0])
  const talking = result.prob.data[0] > (speech ? 0.35 : 0.5)
  if (reading) { postMessage({ event: 'block', talking }); return }
  if (!speech) {
    past.push(sound)
    if (seconds(past.length) > rules.lead) past.shift()
    run = talking ? run + 1 : 0
    if (run >= 3) { speech = { id: ++number, parts: past, flags: past.map((_, i) => i >= past.length - run), cut: 0, voiced: run, quiet: 0, sent: 0, fresh: clock - ended > 3 / 0.032 }; past = []; run = 0; postMessage({ event: 'spricht', id: number }) }
    return
  }
  speech.parts.push(sound); speech.flags.push(talking)
  if (talking) {
    speech.voiced++
    if (speech.quiet) speech.passed = speech.twice = speech.early = false
    if (seconds(speech.quiet) >= 0.3) postMessage({ event: 'weiter', id: speech.id, at: speech.cut + speech.parts.length - 1 - speech.quiet + 4, still: seconds(speech.quiet), tone: speech.over, ahead: speech.ahead })
    // Klang es davor nach einem Satzende, zeigen schon die ersten Silben danach, ob wirklich ein neuer Satz beginnt.
    if (seconds(speech.quiet) >= 0.3 && speech.ahead >= 0.35) speech.next = { at: speech.cut + speech.parts.length + 10, left: 3 }
    speech.quiet = 0
    speech.verdict = speech.over = speech.ahead = speech.brief = undefined; speech.late = false
  } else speech.quiet++
  const still = seconds(speech.quiet)
  if (seconds(speech.voiced) < rules.shortest) { if (still > rules.end) { postMessage({ event: 'weg', id: speech.id }); drop() } return }
  if (speech.next && speech.cut + speech.parts.length >= speech.next.at) { if (--speech.next.left) speech.next.at += 10; else speech.next = undefined; await give() }
  else if (still >= rules.pause && !speech.passed) { speech.passed = true; await give(speech.parts.length - speech.quiet + 4) }
  // Direkt am Wortende setzt die Erkennung oft ein Komma statt des Punkts. Mit mehr Stille dahinter hört sie es richtig.
  else if (still >= rules.twice && !speech.twice && speech.verdict && speech.verdict !== 'ganz') { speech.twice = true; await give(speech.parts.length - speech.quiet + 4) }
  else if (talking && seconds(speech.parts.length) >= rules.first && seconds(speech.parts.length - speech.sent) >= (speech.who === 'ich' ? rules.mineEvery : rules.every)) await give()
  // Zweimal vorausahnen, ob der Satz zu Ende ist: gleich nach dem Wortende und mit etwas mehr Stille noch einmal.
  if (still >= 0.25 && !speech.early) { speech.early = true; await foresee(speech) }
  if (still >= rules.end) {
    if (!speech.late && still >= 0.5) { speech.late = true; await foresee(speech) }
    if (still >= needed(speech)) { postMessage({ event: 'fertig', id: speech.id, tone: speech.over, ahead: speech.ahead, brief: speech.fresh ? speech.brief : undefined, still }); ended = clock; drop() }
    // Meine Übersetzung kommt gleich aus dem Lautsprecher. Er wird schon umgeschaltet, das spart eine halbe Sekunde.
    else if (still >= rules.sure && speech.who === 'ich' && speech.verdict === 'ganz' && speech.over >= 0.8 && !speech.soon) { speech.soon = true; postMessage({ event: 'gleich', id: speech.id }) }
  }
}
/** Orte zählen ab Beginn des Sprechens, damit sie auch nach einem Schnitt noch stimmen. */
async function give(pause) {
  const { id, cut, parts, voiced } = speech, sound = spoken(speech)
  speech.sent = parts.length
  postMessage({ event: 'stück', id, cut, length: parts.length, pause, sound, print: !speech.sure && (seconds(voiced) > 0.8 || pause) ? await imprint(sound.slice(-6 * rate)) : undefined })
}
/** So lange muss es still sein, bis ein Satz als beendet gilt. Tonfall und Text allein genügen nie: „Ich gehe am Strand
 *  entlang“ klingt fertig, und nach dem Luftholen kommt „bevor ich zur Arbeit gehe“. Wer mitten im Satz lange Pausen
 *  macht, bekommt mehr Zeit (`patience`). */
function needed(speech) {
  // Stimme und Text sagen beide „fertig“: Dann genügt weniger Stille, es sei denn, diese Person macht lange Atempausen.
  // In einem Gespräch sind Sätze kurz. Deshalb gilt für den ersten Satz nach einer Unterbrechung ein eigener Maßstab.
  if (speech.verdict === 'ganz' && (speech.ahead >= (speech.who === 'ich' ? 0.5 : 0.35) || speech.who === 'partner' && speech.fresh && !speech.cut && speech.brief >= 0.75)) return Math.min(rules.whole, Math.max(rules.sure, (speech.patience ?? 0) - 0.3))
  // Meine Übersetzung kommt laut heraus, und solange kann das iPhone nicht zuhören. Klingt der Tonfall gar nicht nach einem
  // Ende („Nur eine intensive Betreuung | ist nicht selbstverständlich“), bekommt der Rest etwas mehr Zeit.
  const early = speech.who === 'ich' && !speech.asks && speech.brief < 0.15 ? rules.breath : 0
  return Math.max(silence(speech), early, speech.patience ?? 0)
}
function silence({ over, verdict }) {
  if (over < 0.1) return rules.thinking
  if (!verdict) return rules.torn
  if (verdict === 'ganz') return over >= 0.8 ? rules.whole : rules.torn
  return over >= 0.95 || verdict === 'ohne Punkt' ? rules.unsure : rules.openEnd // Der Text klingt offen, die Stimme aber fertig: meist nur ein falsch gehörtes Komma.
}

/** Wie wahrscheinlich ist der Satz am Tonfall zu Ende? Zählt die letzten acht Sekunden. */
async function foresee(speech) {
  const { ahead, brief } = await ending(spoken(speech), speech.quiet, speech), mix = (old, now) => old === undefined ? now : (old + now) / 2
  speech.ahead = mix(speech.ahead, ahead)
  speech.brief = mix(speech.brief, brief)
}
/** `quiet`: so viele Blöcke Stille stehen am Ende von `all`. */
async function ending(everything, quiet, speech) {
  const sound = everything.slice(-128000)
  let peak = 0.001
  for (const x of sound) peak = Math.max(peak, Math.abs(x))
  const all = await turn.run({ [turn.inputNames[0]]: new ort.Tensor('float32', tone.extract(sound.map(x => x * 0.5 / peak)), [1, 80, 800]) })
  // Der eigene Kopf (Tools/satzende) urteilt über dieselbe innere Darstellung viel sicherer als der mitgelieferte. Er sieht
  // das Ganze, die letzten 0,6 s und 0,2 s Sprache und die Stille danach.
  const width = 384, times = all.layer_norm_8_DequantizeLinear_Output.data, over = 400 - Math.round(seconds(quiet) * 50)
  const looks = [[0, 0, 1, all.sum_1_DequantizeLinear_Output.data], [1, over - 30, over, times], [2, over - 10, over, times], [3, over + 2, 400, times]]
  // Drei Köpfe: einer aus vorgelesenen Sätzen, einer auch aus Gesprächen und halligen Räumen. Beide müssen zustimmen, der
  // zweite etwas weniger. Der dritte kennt auch kurze Sätze.
  const [read, free, brief] = [0, 4 * width + 1, 8 * width + 2].map(start => {
    let sum = head[start + 4 * width]
    for (const [part, from, to, data] of looks) for (let t = from; t < to; t++) for (let i = 0; i < width; i++) sum += data[t * width + i] * head[start + part * width + i] / (to - from)
    return 1 / (1 + Math.exp(-sum))
  })
  if (speech) speech.over = Math.max(speech.over ?? 0, all[turn.outputNames[0]].data[0])
  return { ahead: Math.min(read, free + 0.1), brief }
}
let run = 0, loudest = 0, likely = 0
function drop() { past = speech ? speech.parts.slice(-10) : []; speech = null; run = 0 }

let queue = loading
const work = {
  hear: ({ sound }) => hear(sound),
  // Nach dem Verstehen: Klingt der Satz vollständig oder geht er wohl weiter?
  verdict: ({ id, verdict, who, sure, patience, asks }) => { if (speech?.id === id) { speech.patience = patience; speech.asks = asks; speech.who = who; speech.sure = sure; if (speech.passed) speech.verdict = verdict } },
  // Klang es an dieser Stelle nach einem Satzende, obwohl kaum eine Pause zu hören war?
  judge: async ({ id, at }) => {
    if (speech?.id !== id || at - speech.cut < 20) return postMessage({ event: 'urteil', id, at, ahead: 0 })
    const still = Array.from({ length: 10 }, () => Float32Array.from({ length: block }, () => (Math.random() - 0.5) * top * 0.004))
    postMessage({ event: 'urteil', id, at, ahead: (await ending(join([...speech.parts.slice(0, at - speech.cut), ...still]), 10)).ahead })
  },
  // Bis hierhin ist alles übersetzt.
  cut: ({ id, at }) => { if (speech?.id === id && at > speech.cut) { const n = at - speech.cut; speech.parts.splice(0, n); speech.flags.splice(0, n); speech.voiced = speech.flags.filter(Boolean).length; speech.cut = at; speech.sent = Math.max(0, speech.sent - n) } },
  // Solange das iPhone selbst laut spricht, nicht zuhören.
  deaf: ({ on }) => { deaf = on; if (on) { if (speech) postMessage({ event: 'fertig', id: speech.id, tone: 0, still: 0 }); speech = null; past = []; run = 0 } else { ended = -1e4; fresh() } },
  // Safari hat das Mikrofon gewechselt. Ab hier gilt eine andere Lautstärke, die alte würde Leises verschlucken.
  jump: ({ foreign }) => { top = floor = foreign ? 0.003 : 0.01; settle = 40; if (speech) speech.jump = speech.cut + speech.parts.length },
  puls: ({ at }) => { postMessage({ event: 'puls', at, peak: loudest, voice: likely, top, deaf, reading, speech: !!speech }); loudest = likely = 0 },
  // Beim Vorlesen nur melden, ob gerade gesprochen wird.
  read: ({ on }) => { reading = on; speech = null; past = []; run = 0; fresh() },
  imprint: async ({ sound, id }) => postMessage({ event: 'stimme', id, print: await imprint(sound) }),
}
onmessage = ({ data }) => { queue = queue.then(() => work[data.do](data)).catch(error => postMessage({ event: 'fehler', text: String(error.message ?? error) })) }
loading.then(() => postMessage({ event: 'bereit', memory: memories.map(m => m.buffer.byteLength >> 20) }), error => postMessage({ event: 'fehler', text: String(error.message ?? error) }))
