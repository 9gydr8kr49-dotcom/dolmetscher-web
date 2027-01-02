// Misst auf dem Gerät, bei welchem Umschaltweg zwischen AirPods und Lautsprecher das Mikrofon weiterhört. Läuft von allein:
// Ein echtes Mikrofon rauscht immer, genau null heißt also verstummt. Ins Ergebnis kommen nur Zeiten und Pegel.
const $ = id => document.getElementById(id), now = () => performance.now(), wait = s => new Promise(done => setTimeout(done, s * 1000))
const lines = [], begun = now()
const log = text => { lines.push(`${((now() - begun) / 1000).toFixed(1)} ${text}`); localStorage.setItem('tonpruefung', lines.join('\n')) }
const limit = (work, seconds, name) => Promise.race([work, wait(seconds).then(() => { throw new Error(`${name} hängt`) })])
const PITCH = 1046
const plain = { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
let stream, out, inputs, ids = {}, elements, current, voice = false, lock

function clip(seconds) {
  const n = Math.round(24000 * seconds), v = new DataView(new ArrayBuffer(44 + n * 2)), t = (at, s) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)))
  t(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); t(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true)
  v.setUint32(24, 24000, true); v.setUint32(28, 48000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); t(36, 'data'); v.setUint32(40, n * 2, true)
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.sin(i / 3) * 30, true)
  return URL.createObjectURL(new Blob([v.buffer], { type: 'audio/wav' }))
}
/** Ein Lauscher: merkt sich, wann zuletzt wirklich etwas ankam, und die Lücken dazwischen. */
class Ear {
  last = now(); gaps = []; heard = []; blocks = 0
  constructor(context) { this.context = context }
  connect(stream) {
    this.node?.port && (this.node.port.onmessage = null); this.source?.disconnect()
    this.source = this.context.createMediaStreamSource(stream)
    this.node = new AudioWorkletNode(this.context, 'listen', { numberOfOutputs: 0, processorOptions: { rate: 16000 } })
    this.node.port.onmessage = ({ data }) => {
      this.blocks++
      if (!data.some(x => x !== 0)) return
      const t = now()
      if (t - this.last > 250) this.gaps.push(Math.round(t - this.last))
      this.last = t
      if (this.keep) this.heard.push(data)
    }
    this.source.connect(this.node)
  }
  get alive() { return now() - this.last < 400 }
}
const label = () => stream.getAudioTracks()[0].label || '?', foreign = () => /airpods/i.test(label())
const list = async () => navigator.mediaDevices.enumerateDevices()
const ears = {}
async function context() { const c = new AudioContext(); c.resume(); await limit(c.audioWorklet.addModule('listen.js'), 5, 'Tonmodul'); return c }
async function microphone(id) {
  const since = now()
  stream?.getTracks().forEach(t => t.stop())
  stream = await limit(navigator.mediaDevices.getUserMedia({ audio: { ...plain, echoCancellation: voice, ...(id && { deviceId: { exact: id } }) } }), 20, 'Mikrofon')
  const track = stream.getAudioTracks()[0]
  for (const name of ['mute', 'unmute', 'ended']) track.addEventListener(name, () => log(`  Ereignis ${name} (${track.label})`))
  for (const ear of Object.values(ears)) { ear.connect(stream); ear.last = now() }
  return Math.round(now() - since)
}
/** Wie im Dolmetscher: erst kurz die AirPods, dann das iPhone. So hält Safari das iPhone-Mikrofon fest. */
async function pin() {
  const other = (await list()).find(d => d.kind === 'audioinput' && /airpods/i.test(d.label)), a = other ? await microphone(other.deviceId) : 0
  await wait(0.3)
  const b = await microphone(ids.own)
  const came = await flows(6)
  log(`  Mikrofon festgehalten: AirPods ${a} ms, iPhone ${b} ms, erster Ton nach ${came} ms, jetzt ${label()}`)
  current = undefined
}
async function flows(seconds) {
  const since = now()
  while (now() - since < seconds * 1000) { if (ears.haupt.last > since + 20) return Math.round(ears.haupt.last - since); await wait(0.03) }
  return -1
}
/** Umschalten geht nur kurz nach dem Ende eines freigeschalteten Stücks. */
async function sink(id) {
  for (let i = 0; ; i++) {
    try {
      await limit(new Promise((done, fail) => { elements.key.onended = done; elements.key.currentTime = 0; elements.key.play().catch(fail) }), 3, 'Schaltstück')
      const since = now()
      await limit(elements.switcher.setSinkId(id), 8, 'Umschalten')
      return Math.round(now() - since)
    } catch (error) { if (i === 2) throw error; await wait(0.2) }
  }
}
function strength(parts) {
  let best = 0
  const all = parts.flatMap(p => [...p]), size = 1600, w = 2 * Math.cos(2 * Math.PI * PITCH / 16000)
  for (let at = 0; at + size <= all.length; at += 400) { let a = 0, b = 0; for (let i = at; i < at + size; i++) { const c = all[i] + w * a - b; b = a; a = c } best = Math.max(best, Math.sqrt(Math.max(0, a * a + b * b - w * a * b)) * 2 / size) }
  return best
}
/** Wo kommt der Ton heraus? Aus dem Lautsprecher hört ihn das Mikrofon deutlich. */
async function tone() {
  const ear = ears.haupt
  if (!ear.alive) return 'Ort unbekannt'
  ear.heard = []; ear.keep = true
  await wait(0.25)
  const quiet = strength(ear.heard.splice(0)), o = out.createOscillator(), g = out.createGain(), at = out.currentTime + 0.03
  o.frequency.value = PITCH; g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.15, at + 0.03); g.gain.setValueAtTime(0.15, at + 0.3); g.gain.linearRampToValueAtTime(0, at + 0.35)
  o.connect(g).connect(out.destination); o.start(at); o.stop(at + 0.36)
  await wait(0.7)
  ear.keep = false
  const rise = 20 * Math.log10((strength(ear.heard) + 1e-6) / (quiet + 1e-6))
  return `${rise > 15 ? 'laut' : 'ohr'} ${rise.toFixed(0)} dB`
}
/** Ein Wechsel: Dauer, Lücken in beiden Lauschern, Mikrofon, Ort. Bleibt es stumm, der Reihe nach alles versuchen. */
async function change(way, where) {
  const id = where === 'laut' ? ids.speaker : way.ear()
  for (const ear of Object.values(ears)) { ear.gaps = []; ear.blocks = 0 }
  const result = { where, took: 0, gap: 0, dead: false }
  await way.before?.(where)
  try { result.took = await sink(id) } catch (error) { result.error = error.message }
  await way.after?.(where)
  current = where
  // Mindestens 2 s zusehen, bei Stille bis zu 6 s: Kommt es von selbst wieder?
  const since = now()
  while (now() - since < 2000 || (!ears.haupt.alive && now() - since < 6000)) await wait(0.05)
  let help = ''
  if (!ears.haupt.alive) {
    result.dead = true
    const steps = [
      ['neu angeschlossen', async () => ears.haupt.connect(stream)],
      ['Spur aus und an', async () => { const t = stream.getAudioTracks()[0]; t.enabled = false; await wait(0.1); t.enabled = true }],
      ['Ton angehalten und fortgesetzt', async () => { await ears.haupt.context.suspend(); await ears.haupt.context.resume() }],
      ['neuer Tonkontext', async () => { ears.haupt.context = await context(); ears.haupt.connect(stream) }],
      ['neu geöffnet', async () => { help += ` (${await microphone(ids.own)} ms)` }],
    ]
    for (const [name, step] of steps) { const t = now(); await limit(step(), 20, name).catch(e => { help += ` ${e.message}` }); const ms = await flows(1.5); if (ms >= 0) { help = `${name}${help}, nach ${Math.round(now() - t)} ms`; break } }
  }
  result.gap = Math.max(0, ...ears.haupt.gaps)
  result.foreign = foreign()
  const place = await tone()
  result.right = place.startsWith(where)
  log(`  ${where}: Umschalten ${result.took} ms${result.error ? ` FEHLER ${result.error}` : ''}, Lücke ${result.dead ? 'bleibt stumm' : `${result.gap} ms`}, zweiter Lauscher ${Math.max(0, ...(ears.zweit?.gaps ?? [0]))} ms${ears.zweit && !ears.zweit.alive ? ' stumm' : ''}, Ton ${place}, ${label()}, ${ears.haupt.context.sampleRate} Hz, ${ears.haupt.context.state}${help ? `. Hilfe: ${help}` : ''}`)
  return result
}
const reopen = async where => { if (where === 'ohr') { const ms = await microphone(ids.own); log(`  danach neu geöffnet: ${ms} ms`) } }
const ways = [
  { name: 'offen', ear: () => '' },
  { name: 'gewählt', ear: () => ids.ear },
  { name: 'offen, Mikrofon danach gleich neu öffnen', ear: () => '', after: reopen },
  { name: 'gewählt, Mikrofon danach gleich neu öffnen', ear: () => ids.ear, after: reopen },
  { name: 'offen, Ton beim Umschalten angehalten', ear: () => '', before: () => Promise.all([out.suspend(), ears.haupt.context.suspend()]), after: () => Promise.all([out.resume(), ears.haupt.context.resume()]) },
  { name: 'offen mit Aufbereitung von Safari', voice: true, ear: () => '' },
  { name: 'gewählt mit Aufbereitung von Safari', voice: true, ear: () => ids.ear },
]
const progress = (part, text) => { $('bar').value = part; $('detail').textContent = text }
async function run(way, times) {
  log(`Weg „${way.name}“`)
  if (voice !== !!way.voice || way.fresh !== false) { voice = !!way.voice; await pin() }
  const all = []
  if (!await flows(1).then(ms => ms >= 0)) log('  Mikrofon schon vorher stumm')
  all.push(await change(way, 'ohr'))
  for (let i = 0; i < times; i++) { all.push(await change(way, 'laut')); all.push(await change(way, 'ohr')) }
  const used = all.slice(1)
  way.score = used.reduce((s, r) => s + r.gap + (r.dead ? 6000 : 0) + (r.foreign ? 8000 : 0) + (r.right ? 0 : 8000) + (r.error ? 8000 : 0), 0) / used.length
  log(`  Ergebnis: ${used.filter(r => !r.dead && !r.foreign && r.right && !r.error).length} von ${used.length} gut, größte Lücke ${Math.max(...used.map(r => r.gap))} ms, Wert ${Math.round(way.score)}`)
  return way.score
}
async function start() {
  $('go').hidden = true; $('bar').hidden = false; $('title').textContent = 'Prüfung läuft'
  progress(0, 'Lass die AirPods im Ohr. Du hörst kurze Töne, mal im Ohr und mal aus dem iPhone.')
  out = new AudioContext(); out.resume()
  elements = { key: new Audio(clip(0.06)), switcher: new Audio(clip(0.06)) }
  elements.key.play().catch(() => {}); elements.switcher.play().catch(() => {})
  navigator.wakeLock?.request('screen').then(l => { lock = l }, () => {})
  let hidden = false
  document.addEventListener('visibilitychange', () => { if (document.hidden) { hidden = true; log('Seite verdeckt') } })
  log(`Tonprüfung 1, ${navigator.userAgent.match(/OS [\d_]+|Version\/[\d.]+/g)?.join(', ') ?? 'anderer Browser'}`)
  try {
    ears.haupt = new Ear(await context())
    log(`Erstes Öffnen ${await microphone()} ms, ${label()}`)
    for (let i = 0; i < 20; i++) {
      const all = await list(), fixed = all.filter(d => d.kind === 'audiooutput' && d.deviceId !== 'default' && !/^(standard|default)\b/i.test(d.label))
      ids = { own: all.find(d => d.kind === 'audioinput' && /iphone|built.?in|eingebaut/i.test(d.label))?.deviceId, ear: fixed.find(d => /airpods/i.test(d.label))?.deviceId, speaker: fixed.find(d => /lautsprecher|speaker/i.test(d.label))?.deviceId }
      if (ids.own && ids.ear && ids.speaker) break
      await wait(0.25)
    }
    if (!ids.ear || !ids.speaker || !ids.own) throw Object.assign(new Error('AirPods fehlen'), { airpods: true })
    ears.zweit = new Ear(await context()); ears.zweit.connect(stream)
    navigator.mediaDevices.addEventListener?.('devicechange', () => log(`  Ereignis Geräte geändert (${label()})`))
    for (const [i, way] of ways.entries()) {
      progress(i / (ways.length + 2), `Weg ${i + 1} von ${ways.length}. Lass die AirPods im Ohr und die Seite offen.`)
      try { await run(way, 2) } catch (error) { way.score = Infinity; log(`  abgebrochen: ${error.message}`) }
    }
    const best = ways.reduce((a, b) => b.score < a.score ? b : a)
    progress(ways.length / (ways.length + 2), 'Fast fertig. Der beste Weg muss jetzt zehnmal hintereinander halten.')
    log('Dauerprobe mit dem besten Weg')
    if (best.score < Infinity) await run(best, 5)
    log(`BESTER WEG: „${best.name}“, Wert ${Math.round(best.score)}${hidden ? ' (Seite war zwischendurch verdeckt)' : ''}`)
    $('title').textContent = 'Fertig'
    $('detail').textContent = 'Tippe unten auf „Ergebnis kopieren“ und füg es im Chat ein.'
  } catch (error) {
    log(`Abbruch: ${error.name} ${error.message}`)
    $('title').textContent = error.airpods ? 'AirPods nicht gefunden' : 'Prüfung abgebrochen'
    $('detail').textContent = error.airpods ? 'Setz beide AirPods ein, warte kurz und lade die Seite neu.' : 'Kopier trotzdem das Ergebnis und füg es im Chat ein. Es zeigt, woran es lag.'
  }
  stream?.getTracks().forEach(t => t.stop())
  for (const c of [out, ...Object.values(ears).map(e => e.context)]) c.close().catch(() => {})
  lock?.release().catch(() => {})
  $('bar').hidden = true; $('go').hidden = false; $('go').textContent = 'Ergebnis kopieren'
  $('go').onclick = async () => {
    try { await navigator.clipboard.writeText(lines.join('\n')); $('go').textContent = 'Kopiert, jetzt im Chat einfügen' }
    catch { $('text').textContent = lines.join('\n'); $('text').hidden = false; getSelection().selectAllChildren($('text')) }
  }
}
$('go').onclick = start
