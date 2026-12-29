// Zwei Aufgaben: Rechnen auf mehreren Kernen freischalten (dafür verlangt Safari zwei Kopfzeilen, die GitHub Pages
// nicht senden kann) und die Seite ohne Netz öffnen. Die Modelle legt files.js selbst ab.
const shell = 'seite-1'
addEventListener('install', () => skipWaiting())
addEventListener('activate', event => event.waitUntil(clients.claim()))
addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET' || new URL(request.url).origin !== location.origin) return
  event.respondWith((async () => {
    const own = !request.url.includes('/models/')
    let answer
    try {
      answer = await fetch(request, own ? { cache: 'no-cache' } : {})
      if (own && answer.ok) {
        const copy = answer.clone()
        event.waitUntil(caches.open(shell).then(cache => cache.put(request, copy)))
      }
    } catch (error) {
      answer = await caches.match(request)
      if (!answer) throw error
    }
    const headers = new Headers(answer.headers)
    headers.set('Cross-Origin-Opener-Policy', 'same-origin')
    headers.set('Cross-Origin-Embedder-Policy', 'require-corp')
    headers.set('Cross-Origin-Resource-Policy', 'same-origin')
    return new Response(answer.body, { status: answer.status, statusText: answer.statusText, headers })
  })())
})
