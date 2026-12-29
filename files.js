// Lädt die Modelle in Teilen und legt sie auf dem Gerät ab. Beim nächsten Öffnen kommt nichts mehr aus dem Netz.
const store = 'modelle-2'
// Die Zahl erhöhen, sobald sich das Verzeichnis ändert, sonst gilt auf dem Gerät weiter das alte.
const list = 'models/index.json?13'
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
export async function loaded() {
  const cache = await caches.open(store), first = await cache.match(list)
  if (!first) return false
  const have = new Set((await cache.keys()).map(r => r.url.split('/').pop()))
  return Object.values(await first.json()).every(entry => entry.parts.every(p => have.has(p)))
}
