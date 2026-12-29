// Macht aus einer Aufnahme eine brauchbare Stimmprobe: Rauschen weg (GTCRN), Stille weg, gleichmäßige Lautstärke.
// Schon mäßiges Rauschen oder ein einzelner Klick macht aus der nachgebildeten Stimme sonst leise Geräusche.
import { bytes } from './files.js'

// 24 kHz mit 768 Werten je Fenster hat dieselben Frequenzschritte wie 16 kHz mit 512, die das Modell kennt.
const size = 768, hop = 384, bins = 385, known = 257
const cos = Float32Array.from({ length: size }, (_, i) => Math.cos(2 * Math.PI * i / size)), sin = Float32Array.from({ length: size }, (_, i) => Math.sin(2 * Math.PI * i / size))
const curve = Float32Array.from({ length: size }, (_, i) => Math.sqrt(0.5 - 0.5 * cos[i]))

export async function denoise(sound, ort) {
  const session = await ort.InferenceSession.create(await bytes('rauschen.onnx'), { executionProviders: ['wasm'] })
  const zeros = (...shape) => new ort.Tensor('float32', new Float32Array(shape.reduce((a, b) => a * b)), shape)
  let conv_cache = zeros(2, 1, 16, 16, 33), tra_cache = zeros(2, 3, 1, 1, 16), inter_cache = zeros(2, 1, 33, 16)
  const out = new Float32Array(sound.length), frame = new Float32Array(size), re = new Float32Array(bins), im = new Float32Array(bins)
  for (let at = 0; at + size <= sound.length; at += hop) {
    for (let i = 0; i < size; i++) frame[i] = sound[at + i] * curve[i]
    for (let k = 0; k < bins; k++) {
      let a = 0, b = 0
      for (let i = 0, j = 0; i < size; i++, j = (j + k) % size) { a += frame[i] * cos[j]; b -= frame[i] * sin[j] }
      re[k] = a; im[k] = b
    }
    const mix = new Float32Array(known * 2)
    for (let k = 0; k < known; k++) { mix[2 * k] = re[k] / 1.5; mix[2 * k + 1] = im[k] / 1.5 }
    const made = await session.run({ mix: new ort.Tensor('float32', mix, [1, known, 1, 2]), conv_cache, tra_cache, inter_cache })
    conv_cache = made.conv_cache_out; tra_cache = made.tra_cache_out; inter_cache = made.inter_cache_out
    const enh = made.enh.data
    let before = 0, after = 0
    for (let k = 200; k < known; k++) { before += Math.hypot(mix[2 * k], mix[2 * k + 1]); after += Math.hypot(enh[2 * k], enh[2 * k + 1]) }
    // Über 8 kHz kennt das Modell nichts, dort gilt die Dämpfung der Höhen darunter.
    const high = Math.min(1, after / (before + 1e-9))
    for (let k = 0; k < bins; k++) {
      if (k < known) { re[k] = enh[2 * k] * 1.5; im[k] = enh[2 * k + 1] * 1.5 } else { re[k] *= high; im[k] *= high }
    }
    for (let i = 0; i < size; i++) {
      let sum = re[0] + (i % 2 ? -re[bins - 1] : re[bins - 1])
      for (let k = 1, j = i; k < bins - 1; k++, j = (j + i) % size) sum += 2 * (re[k] * cos[j] - im[k] * sin[j])
      out[at + i] += sum / size * curve[i]
    }
  }
  await session.release()
  return out
}

const step = 480
/** Lautstärke je 20 ms. Einzelne Klicks fallen bei der Auswertung nach Rang nicht ins Gewicht. */
function levels(sound) {
  return Float32Array.from({ length: Math.floor(sound.length / step) }, (_, n) => {
    let sum = 0
    for (let i = n * step; i < (n + 1) * step; i++) sum += sound[i] * sound[i]
    return Math.sqrt(sum / step)
  })
}

/** Pausen kürzen, Klicks begrenzen, übliche Sprachlautstärke. `clarity`: Abstand von Sprache zu Hintergrund in dB. */
export function tidy(sound) {
  const all = levels(sound), sorted = all.slice().sort(), speech = sorted[Math.floor(sorted.length * 0.8)], floor = sorted[Math.floor(sorted.length * 0.1)]
  const keep = []
  let still = 99
  for (let n = 0; n < all.length; n++) {
    // 60 ms voraus schauen, damit leise Wortanfänge erhalten bleiben.
    const loud = Math.max(all[n], all[n + 1] ?? 0, all[n + 2] ?? 0, all[n + 3] ?? 0) > speech * 0.12
    still = loud ? 0 : still + 1
    if (still < 15) keep.push(n)
  }
  const out = new Float32Array(keep.length * step), gain = 0.14 / (speech + 1e-9)
  keep.forEach((n, to) => { for (let i = 0; i < step; i++) out[to * step + i] = Math.tanh(sound[n * step + i] * gain) })
  return { sound: out, clarity: 20 * Math.log10((speech + 1e-9) / (floor + 1e-9)) }
}
