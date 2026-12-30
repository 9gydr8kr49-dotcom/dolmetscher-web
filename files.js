// Lädt die Modelle in Teilen und legt sie auf dem Gerät ab. Beim nächsten Öffnen kommt nichts mehr aus dem Netz.
const store = 'modelle-2'
// Die Zahl erhöhen, sobald sich das Verzeichnis ändert, sonst gilt auf dem Gerät weiter das alte.
const list = 'models/index.json?15'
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

export async function bytes(name, progress) {
  index ??= JSON.parse(new TextDecoder().decode(await part(list)))
  const { bytes: size, parts } = index[name], all = new Uint8Array(size)
  let at = 0
  for (const name of parts) {
    all.set(new Uint8Array(await part(`models/${name}`)), at)
    at = Math.min(size, at + (40 << 20))
    progress?.(at, size)
  }
  return all
}

export const json = async name => JSON.parse(new TextDecoder().decode(await bytes(name)))

/** Alles Persönliche (Stimme) bleibt in diesem Speicher auf dem Gerät. */
const own = 'ich-1'
export async function keep(name, data) { await (await caches.open(own)).put(`/${name}`, new Response(data)) }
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
  const all = [], have = new Set()
  for (const { bytes: size, parts } of Object.values(await first.json())) parts.forEach((name, i) => all.push({ name, size: Math.min(size - i * (40 << 20), 40 << 20) }))
  const need = new Set(all.map(p => p.name))
  for (const request of await cache.keys()) { const name = request.url.split('/').pop(); if (need.has(name)) have.add(name); else if (!request.url.endsWith(list)) await cache.delete(request) }
  const open = all.filter(p => !have.has(p.name))
  return { open, size: open.reduce((sum, p) => sum + p.size, 0), known: have.size }
}
/** Mehrere Teile zugleich laden. Was schon da ist, bleibt bei einem Abbruch erhalten. */
export async function fetchAll({ open, size }, progress) {
  const waiting = [...open].sort((a, b) => b.size - a.size)
  let done = 0
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let next; (next = waiting.shift());) {
      for (let tries = 1; ; tries++) {
        try { await part(`models/${next.name}`); break } catch (error) { if (tries === 3) throw error; await new Promise(r => setTimeout(r, 1000 * tries)) }
      }
      done += next.size
      progress(done / size)
    }
  }))
}
