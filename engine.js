// Spracherkennung, Übersetzung und Stimme im Hintergrund. Alles läuft auf dem Gerät.
// Muss vor allem anderen stehen: begrenzt den Speicher.
import { memories } from './memory.js'
import * as ort from './vendor/ort.wasm.min.mjs'
import { JsPreprocessor } from './vendor/mel.js'
import { PocketTTSEngine, SentencePieceTokenizer } from './vendor/pocket-tts.js'
import createBergamot from './vendor/bergamot-translator-worker.js'
import { bytes, json } from './files.js'
import { denoise, tidy } from './clean.js'

ort.env.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1
const setup = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }
const progress = name => (done, size) => postMessage({ progress: name, done, size })
const open = async name => ort.InferenceSession.create(await bytes(name, progress(name)), setup)

// --- Erkennung (NVIDIA Canary 180M Flash, CC BY 4.0) ---
const layers = 6, width = 1024
let encoder, prepare, decoder, tokens, mel
async function loadASR() {
  tokens = await json('asr-tokens.json')
  mel = new JsPreprocessor({ nMels: 128 })
  encoder = await open('asr-encoder.onnx')
  prepare = await open('asr-prepare.onnx')
  decoder = await open('asr-decoder.onnx')
}

const memory = result => Object.fromEntries(Array.from({ length: layers }, (_, i) => [`decoder_mems_list_${i}`, result[`next_decoder_mem_list_${i}`]]))

/** `sound` ist Mono mit 16 kHz. */
async function recognize(sound, language) { return decode(await listen(sound), language) }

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

async function decode({ length, known }, language) {
  const id = name => tokens.indexOf(`<|${name}|>`)
  const prompt = ['startofcontext', 'startoftranscript', 'emo:undefined', language, language, 'pnc', 'noitn', 'notimestamp', 'nodiarize'].map(id)
  let mems = Object.fromEntries(Array.from({ length: layers }, (_, i) => [`decoder_mems_list_${i}`, new ort.Tensor('float32', new Float32Array(0), [1, 0, width])]))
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
  while (next !== end && words.length < limit) { sure += likely; words.push(tokens[next]); await step(next) }
  return { text: words.filter(w => !/^<\|/.test(w)).join('').replace(/▁/g, ' ').replace(/\s+([.,!?])/g, '$1').trim(), sure: (sure + likely) / (words.length + 1) }
}

// --- Übersetzung (Mozilla, MPL 2.0) ---
let bergamot, service
const pairs = {}
async function loadMT() {
  bergamot = await createBergamot({ wasmBinary: await (await fetch('vendor/bergamot-translator-worker.wasm')).arrayBuffer() })
  service = new bergamot.BlockingService({ cacheSize: 0 })
  for (const pair of ['de-en', 'en-de']) {
    const aligned = async (end, by) => {
      const data = await bytes(`mt-${pair}.${end}`, progress(`mt-${pair}`)), space = new bergamot.AlignedMemory(data.length, by)
      space.getByteArrayView().set(new Int8Array(data.buffer))
      return space
    }
    const vocabulary = new bergamot.AlignedMemoryList()
    vocabulary.push_back(await aligned('spm', 64))
    pairs[pair] = new bergamot.TranslationModel(`beam-size: 1
normalize: 1.0
word-penalty: 0
cpu-threads: 0
gemm-precision: int8shiftAlphaAll
skip-cost: true
alignment: soft
quiet: true
quiet-translation: true
max-length-break: 128
mini-batch-words: 1024
workspace: 24
max-length-factor: 2.0
`, await aligned('bin', 256), await aligned('lex', 64), vocabulary, null)
  }
}

function translate(text, pair) {
  const input = new bergamot.VectorString(), options = new bergamot.VectorResponseOptions()
  input.push_back(text)
  options.push_back({ alignment: false, html: false, qualityScores: false })
  const answer = service.translate(pairs[pair], input, options), result = answer.get(0).getTranslatedText()
  input.delete(); options.delete(); answer.delete()
  return { text: result }
}

// --- Stimme (Kyutai Pocket TTS, CC BY 4.0) ---
let speech
const host = {
  tensor: (type, data, dims) => new ort.Tensor(type, data, dims),
  readAsset: name => name === 'bundle.json' ? bytes('tts-bundle.json') : Promise.resolve(new Uint8Array()),
  async loadModel({ stem, transform }) {
    const name = `tts-${stem}.onnx`, data = await bytes(name, progress(name))
    return ort.InferenceSession.create(transform ? transform(data) : data, setup)
  },
}
async function loadTTS() {
  const pieces = await json('tts-tokenizer.json')
  // Dieses Modell bringt seine Wortteile als JSON mit, nicht als SentencePiece-Datei.
  SentencePieceTokenizer.fromBytes = () => {
    const made = new SentencePieceTokenizer()
    pieces.forEach(([piece, score], id) => {
      made.idToPiece.push(piece); made.scores.push(score); made.pieceToId.set(piece, id)
      made.minScore = Math.min(made.minScore, score)
      const byte = /^<0x([0-9A-Fa-f]{2})>$/.exec(piece)
      if (byte) made.byteTokenId[parseInt(byte[1], 16)] = id
      made.maxPieceChars = Math.max(made.maxPieceChars, [...piece].length)
    })
    return made
  }
  speech = await PocketTTSEngine.load(host, { voiceCloning: false })
}

let mimi
/** Stimmprobe (Mono, 24 kHz) in einen Abdruck verwandeln. Braucht kurz viel Speicher, den WebAssembly nie zurückgibt.
 *  Deshalb läuft das in einem eigenen Hintergrund, der danach beendet wird. */
async function encodeVoice(recorded, clean = true) {
  const raw = tidy(recorded), { sound } = clean ? tidy(await denoise(recorded, ort)) : raw
  mimi ??= await open('tts-encoder.onnx')
  const frames = Math.floor(Math.min(sound.length, 240000) / 1920)
  if (frames < 25) throw new Error('Aufnahme zu kurz')
  const result = await mimi.run({ audio: new ort.Tensor('float32', sound.slice(0, frames * 1920), [1, 1, frames * 1920]) })
  const data = Float32Array.from(result[mimi.outputNames[0]].data)
  return { data, shape: [1, data.length / 1024, 1024], clarity: raw.clarity, seconds: sound.length / 24000, memory: memories.map(m => m.buffer.byteLength >> 20) }
}

async function useVoice(embedding) {
  speech.unloadVoice('ich')
  await speech.loadVoiceEmbedding(embedding, 'ich')
  return {}
}

async function speak(text, id) {
  const begin = performance.now(), parts = []
  let first
  // Selten findet die Stimme das Satzende nicht. Dann endet sie nach der Länge des Textes.
  const made = await speech.generate(text, 'ich', { maxFrames: 25 + 10 * text.split(/\s+/).length, firstChunkFrames: 2, deliveryFrames: 6, onChunk: sound => { first ??= Math.round(performance.now() - begin); parts.push(sound); postMessage({ sound, id, first: parts.length === 1 }) } })
  return { first, speed: made.rtfx }
}

const work = { loadASR, loadMT, loadTTS, recognize, recognizeEither, translate, encodeVoice, useVoice, speak, about: () => ({ threads: ort.env.wasm.numThreads, memory: memories.map(m => m.buffer.byteLength >> 20) }) }
let queue = Promise.resolve()
onmessage = ({ data: { id, name, args } }) => {
  queue = queue.then(async () => {
    const begin = performance.now()
    try {
      const result = await work[name](...args)
      postMessage({ id, result, time: Math.round(performance.now() - begin) })
    } catch (error) { postMessage({ id, error: `${error.name ?? ''} ${error.message ?? error}` }) }
  })
}
