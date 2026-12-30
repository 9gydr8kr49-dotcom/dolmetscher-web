// Eine Sprache von Pocket TTS (Kyutai, CC BY 4.0). Jede Sprache hat eigene Dateien: `de-…`, `en-…`.
import { PocketTTSEngine } from './vendor/pocket-tts.js'
import { bytes } from './files.js'

export async function loadVoice(ort, language, progress, options = {}) {
  const engine = await PocketTTSEngine.load({
    tensor: (type, data, dims) => new ort.Tensor(type, data, dims),
    readAsset: name => bytes(`${language}-${name}`),
    async loadModel({ stem, transform }) {
      const name = `${language}-${stem}.onnx`, data = await bytes(name, progress(name))
      return ort.InferenceSession.create(transform ? transform(data) : data, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
    },
  }, { voiceCloning: false, ...options })
  const usual = engine.bundle.model_recommended_frames_after_eos
  return {
    stop: () => engine.stop(),
    async use(data) {
      engine.unloadVoice('ich')
      await engine.loadVoiceEmbedding({ data, shape: [1, data.length / 1024, 1024] }, 'ich')
    },
    /** Töne kommen stückweise über `onsound`. Selten findet die Stimme das Satzende nicht, dann endet sie nach der Länge. */
    async speak(text, onsound) {
      // Kurze Antworten klingen sonst abgeschnitten.
      engine.bundle.model_recommended_frames_after_eos = text.split(/\s+/).length < 5 ? 5 : usual
      const begin = performance.now()
      let first, seconds = 0
      await engine.generate(text, 'ich', {
        maxFrames: 25 + 10 * text.split(/\s+/).length, firstChunkFrames: 2, deliveryFrames: 6,
        onChunk: sound => { first ??= Math.round(performance.now() - begin); seconds += sound.length / 24000; onsound(sound) },
      })
      return { first, seconds, speed: seconds * 1000 / (performance.now() - begin) }
    },
  }
}
