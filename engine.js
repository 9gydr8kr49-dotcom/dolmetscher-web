// Spracherkennung, Übersetzung und Stimme im Hintergrund. Alles läuft auf dem Gerät.
import * as ort from './vendor/ort.wasm.min.mjs'
import { JsPreprocessor } from './vendor/mel.js'
import { PocketTTSEngine, SentencePieceTokenizer } from './vendor/pocket-tts.js'
import createBergamot from './vendor/bergamot-translator-worker.js'
import { bytes, json } from './files.js'

// Merkt sich die Speicher, damit der Test ihre Größe melden kann.
const memories = [], Memory = WebAssembly.Memory
WebAssembly.Memory = function (options) { const made = new Memory(options); memories.push(made); return made }
WebAssembly.Memory.prototype = Memory.prototype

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
async function recognize(sound, language) {
  const { features, length } = mel.process(sound)
  const turned = new Float32Array(features.length)
  for (let m = 0; m < 128; m++) for (let t = 0; t < length; t++) turned[t * 128 + m] = features[m * length + t]
  const begin = performance.now()
  const heard = await encoder.run({ x: new ort.Tensor('float32', turned, [1, length, 128]), x_len: new ort.Tensor('int64', BigInt64Array.of(BigInt(length)), [1]) })
  // Was nur vom Gehörten abhängt, einmal rechnen statt für jedes Wortstück.
  const known = await prepare.run({ enc_states: heard.enc_states, enc_mask: heard.enc_mask })
  const encoded = performance.now() - begin
  const id = name => tokens.indexOf(`<|${name}|>`)
  const prompt = ['startofcontext', 'startoftranscript', 'emo:undefined', language, language, 'pnc', 'noitn', 'notimestamp', 'nodiarize'].map(id)
  let mems = Object.fromEntries(Array.from({ length: layers }, (_, i) => [`decoder_mems_list_${i}`, new ort.Tensor('float32', new Float32Array(0), [1, 0, width])]))
  let next, place = 0
  const step = async token => {
    const result = await decoder.run({ decoder_input_ids: new ort.Tensor('int32', Int32Array.of(token, place++), [1, 2]), ...mems, ...known })
    mems = memory(result)
    const scores = result.logits.data
    next = 0
    for (let i = 1; i < scores.length; i++) if (scores[i] > scores[next]) next = i
  }
  for (const token of prompt) await step(token)
  const end = id('endoftext'), words = [], limit = Math.ceil(length / 100 * 8) + 8
  while (next !== end && words.length < limit) { words.push(tokens[next]); await step(next) }
  return { text: words.filter(w => !/^<\|/.test(w)).join('').replace(/▁/g, ' ').trim(), encoded: Math.round(encoded) }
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
workspace: 128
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

/** Stimmprobe (Mono, 24 kHz) in einen Abdruck verwandeln. Braucht kurz viel Speicher, den WebAssembly nie zurückgibt.
 *  Deshalb läuft das in einem eigenen Hintergrund, der danach beendet wird. */
async function encodeVoice(sound) {
  const session = await open('tts-mimi_encoder.onnx')
  // Dieses Modell sieht je Aufruf nur 13 Bilder (1,04 s), deshalb Stück für Stück, höchstens zehn Sekunden.
  const window = 13 * 1920, pieces = []
  for (let at = 0; at + window <= Math.min(sound.length, 240000); at += window) {
    const result = await session.run({ audio: new ort.Tensor('float32', sound.slice(at, at + window), [1, 1, window]) })
    pieces.push(Float32Array.from(result[session.outputNames[0]].data))
  }
  if (!pieces.length) throw new Error('Aufnahme zu kurz')
  const data = new Float32Array(pieces.length * pieces[0].length)
  pieces.forEach((piece, i) => data.set(piece, i * piece.length))
  return { data, shape: [1, pieces.length * 13, 1024] }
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

const work = { loadASR, loadMT, loadTTS, recognize, translate, encodeVoice, useVoice, speak, about: () => ({ threads: ort.env.wasm.numThreads, memory: memories.reduce((sum, m) => sum + m.buffer.byteLength, 0) >> 20 }) }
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
