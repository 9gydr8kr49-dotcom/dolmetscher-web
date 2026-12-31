// Eine Sprache von Pocket TTS (Kyutai, CC BY 4.0). Jede Sprache hat eigene Dateien: `de-…`, `en-…`.
import { PocketTTSEngine } from './vendor/pocket-tts.js'
import { bytes, release } from './files.js'

/** Sekunden, in denen wirklich etwas zu hören ist. */
function voiced(parts) {
  let count = 0
  for (const part of parts) for (let at = 0; at + 480 <= part.length; at += 480) {
    let sum = 0
    for (let i = at; i < at + 480; i++) sum += part[i] * part[i]
    if (Math.sqrt(sum / 480) > 0.012) count++
  }
  return count * 0.02
}

export async function loadVoice(ort, language, progress, options = {}) {
  const engine = await PocketTTSEngine.load({
    tensor: (type, data, dims) => new ort.Tensor(type, data, dims),
    readAsset: name => bytes(`${language}-${name}`),
    async loadModel({ stem, transform }) {
      const name = `${language}-${stem}.onnx`, data = await bytes(name, progress(name))
      const session = await ort.InferenceSession.create(transform ? transform(data) : data, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' })
      release(data)
      return session
    },
  }, { voiceCloning: false, ...options })
  let stopped = false
  const usual = engine.bundle.model_recommended_frames_after_eos
  return {
    stop: () => { stopped = true; engine.stop() },
    async use(data) {
      engine.unloadVoice('ich')
      await engine.loadVoiceEmbedding({ data, shape: [1, data.length / 1024, 1024] }, 'ich')
    },
    /** Töne kommen stückweise über `onsound`. Selten findet die Stimme das Satzende nicht, dann endet sie nach der Länge. */
    async speak(text, onsound) {
      // Kurze Antworten klingen sonst abgeschnitten.
      engine.bundle.model_recommended_frames_after_eos = text.split(/\s+/).length < 5 ? 5 : usual
      const begin = performance.now()
      let first, seconds = 0, silent = 0
      const words = text.split(/\s+/).length, seed = engine.options.seed
      const make = give => engine.generate(text, 'ich', { maxFrames: 25 + 10 * words, firstChunkFrames: 2, deliveryFrames: 6, onChunk: give })
      const send = sound => { first ??= Math.round(performance.now() - begin); seconds += sound.length / 24000; onsound(sound) }
      // Selten hängt die Stimme nach dem letzten Wort sekundenlang Stille an. So lange hört das iPhone nicht zu. Stille geht
      // deshalb erst hinaus, wenn danach noch etwas kommt.
      let rest = [], over = false
      const give = sound => {
        if (over) return
        if (voiced([sound]) >= 0.02) { rest.forEach(send); rest = []; return send(sound) }
        rest.push(sound.slice())
        if (rest.reduce((sum, p) => sum + p.length, 0) > 24000 * 0.9 && first !== undefined) { over = true; engine.stop() }
      }
      const finish = () => { if (rest.length) send(rest[0].subarray(0, 24000 * 0.3)); rest = [] }
      // Selten bricht die Stimme nach ein, zwei Silben ab. Dann mit anderem Startwert noch einmal, sonst fehlt der Satz.
      const least = text.length * 0.03
      if (words > 4) {
        for (const other of [seed, seed + 3, seed + 10]) {
          const before = seconds
          let held = [], length = 0, mute = false
          rest = []; over = false
          engine.options.seed = other
          stopped = false
          await make(sound => {
            if (!held) return give(sound)
            if (mute) return
            // Ganz selten bleibt die Stimme stumm und findet dann auch kein Ende. Nach 1,2 s ohne Ton von vorn beginnen.
            held.push(sound.slice()); length += sound.length / 24000
            if (voiced(held) > 0.04) { held.forEach(give); held = null } else if (length > 1.2) { mute = true; silent++; engine.stop() }
          })
          if (stopped || !mute && seconds - before >= least) break
        }
        engine.options.seed = seed
      } else {
        // Ganz kurze Sätze geraten manchmal fast stumm. Erst prüfen, dann abspielen, sonst mit anderem Startwert noch einmal.
        // Sobald sicher etwas zu hören ist, geht es ohne Warten hinaus.
        let best = [], most = -1, sent = false
        for (const other of [seed, seed + 3, seed + 10, seed + 4]) {
          const parts = []
          engine.options.seed = other
          stopped = false
          await make(sound => {
            if (sent) return give(sound)
            parts.push(sound.slice())
            if (voiced(parts) > Math.max(0.15, least * 0.35)) { sent = true; parts.forEach(give) }
          })
          if (sent) break
          const loud = voiced(parts)
          if (loud > most) { best = parts; most = loud }
          if (stopped) break
        }
        engine.options.seed = seed
        if (!sent) best.forEach(give)
      }
      finish()
      return { first, seconds, silent, speed: seconds * 1000 / (performance.now() - begin) }
    },
  }
}
