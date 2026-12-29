// Spricht dem Nutzer die Übersetzung ins Ohr (Supertonic 3). Safaris eigene Vorlesestimme geht nicht: Sie läuft
// außerhalb der Seite und hält dabei das Mikrofon an.
import { memories } from './memory.js'
import * as ort from './vendor/ort.wasm.min.mjs'
import { bytes } from './files.js'

ort.env.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href
ort.env.wasm.numThreads = self.crossOriginIsolated ? 4 : 1
const progress = name => (done, size) => postMessage({ progress: name, done, size })
const parts = {}
let codes, ttl, dp
const speaker = 5, rate = 44100, frame = 3072, depth = 144

async function load() {
  for (const name of ['duration', 'text', 'vector', 'vocoder']) parts[name] = await ort.InferenceSession.create(await bytes(`ohr-${name}.onnx`, progress(name)), { executionProviders: ['wasm'] })
  codes = new Int32Array((await bytes('ohr-codes.bin')).buffer)
  const voice = (await bytes('ohr-voice.bin')).buffer, sizes = Array.from(new BigInt64Array(voice, 0, 6), Number)
  const a = sizes[1] * sizes[2], b = sizes[4] * sizes[5], all = new Float32Array(voice, 48)
  ttl = new ort.Tensor('float32', all.slice(speaker * a, (speaker + 1) * a), [1, sizes[1], sizes[2]])
  dp = new ort.Tensor('float32', all.slice(sizes[0] * a + speaker * b, sizes[0] * a + (speaker + 1) * b), [1, sizes[4], sizes[5]])
  await sentence('Hallo.', 'de')
  return { memory: memories.map(m => m.buffer.byteLength >> 20) }
}

async function sentence(text, language, speed = 1.15, steps = 5, stop = () => false) {
  if (language === 'de') text = text.replace(/(\d+),(\d\d) (Euro|€|Dollar|Pfund)/g, '$1 $3 $2').replace(/€/g, 'Euro')
  text = text.replace(/[–—‑]/g, '-').replace(/[“”„]/g, '"').replace(/[‘’´`]/g, "'").replace(/[_[\]|/#\\]/g, ' ').replace(/\s+([,.!?;:])/g, '$1').replace(/\s+/g, ' ').trim()
  if (!/[.!?;:,'")]$/.test(text)) text += '.'
  const ids = [...`<${language}>${text}</${language}>`.normalize('NFKD')].map(c => codes[c.codePointAt(0)] ?? -1).filter(id => id >= 0)
  const ones = n => new ort.Tensor('float32', new Float32Array(n).fill(1), [1, 1, n])
  const text_ids = new ort.Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]), text_mask = ones(ids.length)
  const { duration } = await parts.duration.run({ text_ids, style_dp: dp, text_mask })
  const { text_emb } = await parts.text.run({ text_ids, style_ttl: ttl, text_mask })
  const samples = Math.max(rate * 0.2, duration.data[0] / speed * rate), length = Math.ceil(samples / frame)
  const start = Float32Array.from({ length: depth * length }, () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random()))
  let latent = new ort.Tensor('float32', start, [1, depth, length])
  const latent_mask = ones(length), total_step = new ort.Tensor('float32', Float32Array.of(steps), [1])
  for (let i = 0; i < steps && !stop(); i++) latent = (await parts.vector.run({ noisy_latent: latent, text_emb, style_ttl: ttl, latent_mask, text_mask, current_step: new ort.Tensor('float32', Float32Array.of(i), [1]), total_step })).denoised_latent
  return Float32Array.from((await parts.vocoder.run({ latent })).wav_tts.data.subarray(0, Math.floor(samples)))
}

/** Teilt an Satzenden, lange Sätze auch an Kommas. So ist der erste Teil früh zu hören. */
function pieces(text) {
  const result = []
  for (const part of text.match(/[^.!?,;]+[.!?,;]*/g) ?? [text]) {
    const last = result.at(-1), words = t => t.trim().split(/\s+/).length
    // Zahlen wie 3,50 und sehr kurze Stücke bleiben beim Nachbarn.
    if (last && (/\d[.,]$/.test(last) && /^\d/.test(part) || (/[,;]\s*$/.test(last) && (words(last) < 4 || words(part) < 4)))) result[result.length - 1] += part
    else result.push(part)
  }
  return result.filter(p => /[\p{L}\d]/u.test(p))
}

async function speak(text, language, id, speed, steps) {
  const begin = performance.now()
  let first, seconds = 0
  for (const piece of pieces(text)) {
    if (dropped.has(id)) break
    const sound = await sentence(piece, language, speed, steps, () => dropped.has(id))
    if (dropped.has(id)) break
    first ??= Math.round(performance.now() - begin)
    seconds += sound.length / rate
    postMessage({ sound, id, rate })
  }
  return { first, seconds, speed: seconds * 1000 / (performance.now() - begin) }
}

/** Vorbereitetes, das doch nicht gebraucht wird, weil die Person weiterspricht. */
const dropped = new Set()
const work = { load, speak }
let queue = Promise.resolve()
onmessage = ({ data: { id, name, args } }) => {
  if (name === 'drop') { dropped.add(args[0]); postMessage({ id, result: {} }); return }
  queue = queue.then(async () => {
    const begin = performance.now()
    try { postMessage({ id, result: await work[name](...args), time: Math.round(performance.now() - begin) }) } catch (error) { postMessage({ id, error: `${error.name ?? ''} ${error.message ?? error}` }) }
  })
}
