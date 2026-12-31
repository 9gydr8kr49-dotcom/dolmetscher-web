// Lädt die Modelle in Teilen und legt sie auf dem Gerät ab. Beim nächsten Öffnen kommt nichts mehr aus dem Netz.
import { needed } from './languages.js'
const store = 'modelle-2'
// Die Zahl erhöhen, sobald sich das Verzeichnis ändert, sonst gilt auf dem Gerät weiter das alte.
const list = 'models/index.json?18'
let index

async function part(path) {
  const cache = await caches.open(store).catch(() => null)
  const known = await cache?.match(path)
  if (known) return known.arrayBuffer()
  const answer = await fetch(path)
  if (!answer.ok) throw new Error(`${path}: ${answer.status}`)
  const data = await answer.arrayBuffer()
  await cache?.put(path, new Response(data)).catch(() => {})
  return data
}

/** Gibt den Speicher sofort zurück, statt auf das Aufräumen des Browsers zu warten. Auf dem iPhone zählt jedes MB. */
export function release(data) { try { (data.buffer ?? data).transfer?.(0) } catch {} }

export async function bytes(name, progress) {
  index ??= JSON.parse(new TextDecoder().decode(await part(list)))
  const { bytes: size, parts } = index[name], all = new Uint8Array(size)
  let at = 0
  for (const name of parts) {
    const piece = await part(`models/${name}`)
    all.set(new Uint8Array(piece), at)
    release(piece)
    at = Math.min(size, at + (40 << 20))
    progress?.(at, size)
  }
  return all
}

export const json = async name => JSON.parse(new TextDecoder().decode(await bytes(name)))

/** Alles Persönliche (Stimme) bleibt in diesem Speicher auf dem Gerät. */
const own = 'ich-1'
export async function keep(name, data) { await (await caches.open(own)).put(`/${name}`, new Response(data)) }
export async function forget(name) { await (await caches.open(own)).delete(`/${name}`) }
export async function kept(name) { return (await (await caches.open(own)).match(`/${name}`))?.arrayBuffer() }
/** Was fehlt noch auf dem Gerät? Was nur eine ältere Fassung brauchte, wird dabei gelöscht. */
export async function missing() {
  const cache = await caches.open(store)
  let first = await cache.match(list)
  if (!first) {
    await part(list)
    first = await cache.match(list)
    if (!first) throw new Error('Kein Speicherplatz für die Sprachmodelle')
  }
  const all = [], have = new Set(), need = new Set()
  for (const [file, { bytes: size, parts }] of Object.entries(await first.json())) parts.forEach((name, i) => { need.add(name); if (needed(file)) all.push({ name, size: Math.min(size - i * (40 << 20), 40 << 20) }) })
  for (const request of await cache.keys()) { const name = request.url.split('/').pop(); if (need.has(name)) have.add(name); else if (!request.url.endsWith(list)) await cache.delete(request) }
  const open = all.filter(p => !have.has(p.name))
  return { open, size: open.reduce((sum, p) => sum + p.size, 0), known: have.size }
}
/** Direkt vom Netz in den Speicher des Geräts, ohne den Umweg über den Arbeitsspeicher. */
async function fill(path) {
  const cache = await caches.open(store), answer = await fetch(path)
  if (!answer.ok) throw new Error(`${path}: ${answer.status}`)
  await cache.put(path, new Response(answer.body))
}
/** Mehrere Teile zugleich laden. Was schon da ist, bleibt bei einem Abbruch erhalten. */
export async function fetchAll({ open, size }, progress) {
  const waiting = [...open].sort((a, b) => b.size - a.size)
  let done = 0
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next; (next = waiting.shift());) {
      for (let tries = 1; ; tries++) {
        try { await fill(`models/${next.name}`); break } catch (error) { if (tries === 3) throw error; await new Promise(r => setTimeout(r, 1000 * tries)) }
      }
      done += next.size
      progress(done / size)
    }
  }))
}
