// Textübersetzung mit den offenen Modellen von Mozilla (MPL 2.0), umgewandelt von Tools/marian.py. Läuft mit demselben
// Rechenwerk wie Verstehen und Sprechen und braucht dadurch nur etwa so viel Speicher, wie die Modelle groß sind.
import { SentencePieceTokenizer } from './vendor/pocket-tts.js'
import { bytes, json, release } from './files.js'

export async function loadTranslation(ort, pair, progress) {
  const file = end => `mt-${pair}.${end}`, options = { executionProviders: ['wasm'] }
  const { scale, dim } = await json(file('json')), words = new Int8Array((await bytes(file('worte'), progress)).buffer), count = words.length / dim
  const tokens = SentencePieceTokenizer.fromBytes(await bytes(file('spm')))
  const open = async (end, more) => { const data = await bytes(file(end)), session = await ort.InferenceSession.create(data, { ...options, ...more }); release(data); return session }
  const encoder = await open('enc')
  // Der Decoder braucht dieselbe Worttabelle, sie liegt nur einmal in den Dateien.
  const decoder = await open('dec', { externalData: [{ path: 'worte', data: new Uint8Array(words.buffer) }] })
  const layers = encoder.outputNames.length / 2, half = dim / 2, slow = Float64Array.from({ length: half }, (_, i) => Math.exp(-i * Math.log(10000) / (half - 1)))

  /** Wort und Stelle im Satz als Zahlenreihe. Vor dem ersten Wort steht nur die Stelle. */
  function put(all, at, place, word) {
    const size = Math.sqrt(dim) / scale
    for (let i = 0; i < half; i++) { all[at + i] = Math.sin(place * slow[i]); all[at + half + i] = Math.cos(place * slow[i]) }
    if (word !== undefined) for (let i = 0; i < dim; i++) all[at + i] += words[i * count + word] * size
  }
  async function one(text) {
    const ids = [...tokens.encodeIds(text.normalize('NFKC').replace(/\s+/g, ' ').trim()), 0], x = new Float32Array(ids.length * dim)
    ids.forEach((id, i) => put(x, i * dim, i, id))
    const known = await encoder.run({ x: new ort.Tensor('float32', x, [1, ids.length, dim]) })
    let state = Object.fromEntries(Array.from({ length: layers }, (_, i) => [`c${i + 1}`, new ort.Tensor('float32', new Float32Array(dim), [1, 1, dim])]))
    const out = []
    for (let word; out.length < ids.length * 2 + 8;) {
      const y = new Float32Array(dim)
      put(y, 0, out.length, word)
      const result = await decoder.run({ y: new ort.Tensor('float32', y, [1, 1, dim]), ...known, ...state }), scores = result.logits.data
      word = 0
      for (let i = 2; i < scores.length; i++) if (scores[i] > scores[word]) word = i
      if (!word) break
      out.push(word)
      state = Object.fromEntries(Object.keys(state).map(name => [name, result[name.replace('c', 'n')]]))
    }
    return tokens.decodeIds(out)
  }
  return async text => { const all = []; for (const part of text.split(/(?<=[.!?])\s+(?=\S)/)) if (part.trim()) all.push(await one(part)); return all.join(' ') }
}
