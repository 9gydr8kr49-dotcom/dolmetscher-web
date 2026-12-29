// Kaldi-Merkmale (80 Bänder, 25/10 ms), wie sie das Modell für den Stimmabdruck erwartet.
import { fft, precomputeTwiddles } from './vendor/mel.js'
const size = 512, width = 400, hop = 160, bands = 80
const mel = f => 1127 * Math.log(1 + f / 700)
const window = Float64Array.from({ length: width }, (_, i) => Math.pow(0.5 - 0.5 * Math.cos(2 * Math.PI * i / (width - 1)), 0.85))
const twiddles = precomputeTwiddles(size)
const low = mel(20), step = (mel(7600) - low) / (bands + 1)
const filters = Array.from({ length: bands }, (_, b) => {
  const left = low + b * step, center = left + step, right = center + step, result = []
  for (let k = 0; k < size / 2; k++) {
    const m = mel(k * 16000 / size)
    if (m > left && m < right) result.push([k, m <= center ? (m - left) / step : (right - m) / step])
  }
  return result
})

export function fbank(sound) {
  const count = Math.max(0, Math.floor((sound.length + hop / 2) / hop)), out = new Float32Array(count * bands)
  const re = new Float64Array(size), im = new Float64Array(size), frame = new Float64Array(width)
  const at = i => { while (i < 0 || i >= sound.length) i = i < 0 ? -i - 1 : 2 * sound.length - 1 - i; return sound[i] * 32768 }
  for (let t = 0; t < count; t++) {
    const start = t * hop + hop / 2 - width / 2
    let mean = 0
    for (let i = 0; i < width; i++) mean += frame[i] = at(start + i)
    mean /= width
    for (let i = 0; i < width; i++) frame[i] -= mean
    for (let i = width - 1; i > 0; i--) frame[i] -= 0.97 * frame[i - 1]
    frame[0] -= 0.97 * frame[0]
    re.fill(0); im.fill(0)
    for (let i = 0; i < width; i++) re[i] = frame[i] * window[i]
    fft(re, im, size, twiddles)
    for (let b = 0; b < bands; b++) {
      let sum = 0
      for (const [k, weight] of filters[b]) sum += weight * (re[k] * re[k] + im[k] * im[k])
      out[t * bands + b] = Math.log(Math.max(sum, 1.1920929e-7))
    }
  }
  // Mittelwert je Band abziehen, das nimmt den Klang des Mikrofons heraus.
  for (let b = 0; b < bands; b++) {
    let mean = 0
    for (let t = 0; t < count; t++) mean += out[t * bands + b]
    mean /= count
    for (let t = 0; t < count; t++) out[t * bands + b] -= mean
  }
  return { data: out, count }
}
