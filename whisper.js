// Spricht dem Nutzer die Übersetzung ins Ohr. Safaris eigene Vorlesestimme geht nicht: Sie läuft außerhalb der Seite
// und hält dabei das Mikrofon an. Eigener Hintergrund, damit Zuhören und Sprechen gleichzeitig rechnen.
import { memories } from './memory.js'
import * as ort from './vendor/ort.wasm.min.mjs'
import { bytes } from './files.js'
import { loadVoice } from './pocket.js'

ort.env.wasm.wasmPaths = new URL('./vendor/', import.meta.url).href
ort.env.wasm.numThreads = self.crossOriginIsolated ? Number(new URLSearchParams(location.search).get('kerne')) || 4 : 1
const progress = name => (done, size) => postMessage({ progress: name, done, size })
let voice, current

async function load() {
  voice = await loadVoice(ort, 'de', progress, { temperature: 0.7, seed: 2 }) // Von elf Startwerten der verständlichste bei kurzen Sätzen.
  await voice.use(new Float32Array((await bytes('de-voice.bin')).buffer))
  await voice.speak('Hallo.', () => {})
  return { memory: memories.map(m => m.buffer.byteLength >> 20) }
}

async function speak(text, id) {
  if (dropped.has(id)) return { speed: 0 }
  current = id
  try { return await voice.speak(text.replace(/(\d+),(\d\d) (Euro|€|Dollar|Pfund)/g, '$1 $3 $2').replace(/€/g, 'Euro').replace(/(\d{1,2})[:.](\d\d) Uhr/g, (_, h, m) => `${h} Uhr${m === '00' ? '' : ` ${Number(m)}`}`), sound => postMessage({ sound, id, rate: 24000 })) } finally { current = undefined }
}

/** Vorbereitetes, das doch nicht gebraucht wird, weil die Person weiterspricht. */
const dropped = new Set()
const work = { load, speak }
let queue = Promise.resolve()
onmessage = ({ data: { id, name, args } }) => {
  if (name === 'drop') {
    dropped.add(args[0])
    if (current === args[0]) voice.stop()
    postMessage({ id, result: {} })
    return
  }
  queue = queue.then(async () => {
    const begin = performance.now()
    try { postMessage({ id, result: await work[name](...args), time: Math.round(performance.now() - begin) }) } catch (error) { postMessage({ id, error: `${error.name ?? ''} ${error.message ?? error}` }) }
  })
}
