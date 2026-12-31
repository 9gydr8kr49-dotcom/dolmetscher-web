// Spracherkennung, Übersetzung und Stimme im Hintergrund. Alles läuft auf dem Gerät.
// Muss vor allem anderen stehen: begrenzt den Speicher.
import { memories } from './memory.js'
import * as ort from './vendor/ort.wasm.min.mjs'
import { JsPreprocessor } from './vendor/mel.js'
import { loadVoice } from './pocket.js'
import { loadTranslation } from './marian.js'
import { bytes, json, release } from './files.js'
import { denoise, tidy } from './clean.js'

ort.env.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href
ort.env.wasm.numThreads = self.crossOriginIsolated ? Number(new URLSearchParams(location.search).get('kerne')) || 4 : 1
const setup = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }
const progress = name => (done, size) => postMessage({ progress: name, done, size })
const open = async name => {
  const data = await bytes(name, progress(name)), session = await ort.InferenceSession.create(data, setup)
  release(data)
  return session
}

// --- Erkennung (NVIDIA Canary 180M Flash, CC BY 4.0) ---
const width = 1024
let encoder, prepare, decoder, tokens, mel
async function loadASR() {
  tokens = await json('asr-tokens.json')
  mel = new JsPreprocessor({ nMels: 128 })
  encoder = await open('asr-encoder.onnx')
  prepare = await open('asr-prepare.onnx')
  decoder = await open('asr-worte.onnx')
}

/** Was der Decoder sich von den Wörtern davor merkt. */
const memory = result => Object.fromEntries(decoder.inputNames.filter(n => /^(key|value)_/.test(n)).map(n => [n, result ? result[`next_${n}`] : new ort.Tensor('float32', new Float32Array(0), [1, 0, width])]))

/** `sound` ist Mono mit 16 kHz. */
async function recognize(sound, language, ticket) {
  const known = await listen(sound)
  return outdated(ticket) ? { stale: true } : decode(known, language, ticket)
}
/** Gemeinsamer Zähler mit der Seite: Ist er weiter als der Auftrag, wartet schon neuerer Ton. Dann gleich aufhören. */
let counter
const outdated = ticket => ticket !== undefined && counter && Atomics.load(counter, 0) > ticket
const share = buffer => { counter = new Int32Array(buffer); return {} }

/** Welche Sprache war das? Beide versuchen, das sicherere Ergebnis zählt. Das Hören wird nur einmal gerechnet. */
async function recognizeEither(sound, languages) {
  const known = await listen(sound), all = []
  for (const language of languages) all.push({ language, ...await decode(known, language) })
  all.sort((a, b) => b.sure - a.sure)
  return { ...all[0], lead: all[0].sure - all[1].sure }
}

async function listen(sound) {
  const { features, length } = mel.process(sound)
  const turned = new Float32Array(features.length)
  for (let m = 0; m < 128; m++) for (let t = 0; t < length; t++) turned[t * 128 + m] = features[m * length + t]
  const heard = await encoder.run({ x: new ort.Tensor('float32', turned, [1, length, 128]), x_len: new ort.Tensor('int64', BigInt64Array.of(BigInt(length)), [1]) })
  // Was nur vom Gehörten abhängt, einmal rechnen statt für jedes Wortstück.
  return { length, known: await prepare.run({ enc_states: heard.enc_states, enc_mask: heard.enc_mask }) }
}

async function decode({ length, known }, language, ticket) {
  const id = name => tokens.indexOf(`<|${name}|>`)
  const prompt = ['startofcontext', 'startoftranscript', 'emo:undefined', language, language, 'pnc', 'noitn', 'notimestamp', 'nodiarize'].map(id)
  let mems = memory()
  let next, place = 0, sure = 0, likely
  const end = id('endoftext')
  const step = async (token, start) => {
    const result = await decoder.run({ decoder_input_ids: new ort.Tensor('int32', Int32Array.of(token, place++), [1, 2]), ...mems, ...known })
    mems = memory(result)
    const scores = result.logits.data
    next = 0
    for (let i = 1; i < scores.length; i++) if (scores[i] > scores[next] && !(start && tokens[i].startsWith('<|'))) next = i
    let sum = 0
    for (const x of scores) sum += Math.exp(x - scores[next])
    likely = -Math.log(sum)
  }
  // Manchmal hält das Modell klar Gesprochenes für leer. Das Gehör hat aber Sprache gemeldet, also muss ein Wort kommen.
  for (const [i, token] of prompt.entries()) await step(token, i === prompt.length - 1)
  const words = [], limit = Math.ceil(length / 100 * 8) + 8
  while (next !== end && words.length < limit) { if (outdated(ticket)) return { stale: true }; sure += likely; words.push(tokens[next]); await step(next) }
  return { text: words.filter(w => !/^<\|/.test(w)).join('').replace(/▁/g, ' ').replace(/\s+([.,!?])/g, '$1').trim(), sure: (sure + likely) / (words.length + 1) }
}

// --- Übersetzung (Mozilla, MPL 2.0) ---
const turners = {}
async function loadMT(wanted) { for (const pair of wanted) turners[pair] = await loadTranslation(ort, pair, progress(`mt-${pair}`)) }

/** Eine oder mehrere Übersetzungen hintereinander, zum Beispiel „de-en“ und dann „en-es“. */
async function translate(text, ...route) {
  for (const pair of route) text = await turners[pair](text)
  return { text }
}

// --- Eigene Stimme in der Sprache des Gegenübers ---
let speech
async function loadTTS(language) { speech = await loadVoice(ort, language, progress) }

let mimi
/** Stimmprobe (Mono, 24 kHz) in einen Abdruck verwandeln. Braucht kurz viel Speicher, den WebAssembly nie zurückgibt.
 *  Deshalb läuft das in einem eigenen Hintergrund, der danach beendet wird. */
async function encodeVoice(recorded, clean, language) {
  const raw = tidy(recorded), { sound } = clean ? tidy(await denoise(recorded, ort)) : raw
  mimi ??= await open(`${language}-encoder.onnx`)
  const frames = Math.floor(Math.min(sound.length, 240000) / 1920)
  if (frames < 25) throw new Error('Aufnahme zu kurz')
  const result = await mimi.run({ audio: new ort.Tensor('float32', sound.slice(0, frames * 1920), [1, 1, frames * 1920]) })
  const data = Float32Array.from(result[mimi.outputNames[0]].data)
  return { data, shape: [1, data.length / 1024, 1024], clarity: raw.clarity, seconds: sound.length / 24000, memory: memories.map(m => m.buffer.byteLength >> 20) }
}

const useVoice = async ({ data }) => { await speech.use(data); return {} }
let current
async function speak(text, id) {
  if (dropped.has(id)) return { speed: 0 }
  current = id
  try { return await speech.speak(text, sound => postMessage({ sound, id })) } finally { current = undefined }
}
/** Vorbereitetes, das doch nicht gebraucht wird, weil ich weiterspreche. */
const dropped = new Set()

const work = { loadASR, loadMT, loadTTS, recognize, recognizeEither, share, translate, encodeVoice, useVoice, speak, about: () => ({ threads: ort.env.wasm.numThreads, memory: memories.map(m => m.buffer.byteLength >> 20) }) }
let queue = Promise.resolve()
onmessage = ({ data: { id, name, args } }) => {
  if (name === 'drop') {
    dropped.add(args[0])
    if (current === args[0]) speech.stop()
    postMessage({ id, result: {} })
    return
  }
  queue = queue.then(async () => {
    const begin = performance.now()
    try {
      const result = await work[name](...args)
      postMessage({ id, result, time: Math.round(performance.now() - begin) })
    } catch (error) { postMessage({ id, error: `${error.name ?? ''} ${error.message ?? error}` }) }
  })
}
