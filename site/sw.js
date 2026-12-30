// Sidans egna filer sparas tillsammans, en uppsättning per version. Då blandas aldrig gamla och nya filer.
// Vid publicering byts v1 mot versionens nummer. Mätvärdena hämtas alltid från nätet först.
const SHELL_CACHE = 'swe-lite-v1', DATA_CACHE = 'swe-lite-data', PATIENCE = 5000
const SHELL = ['./', 'index.html', 'privacy.html', 'style.css', 'theme.js', 'app.js', 'check.js', 'select.js', 'clock.js', 'sun.js', 'sky.js', 'icons.js', 'places.json', 'rate-dates.json', 'manifest.json', 'icon.svg', 'fonts/archivo.woff2']

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL.map((file) => new Request(file, { cache: 'reload' })))).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (event) => {
  // Bara appens egna gamla cachar tas bort. Andra appar kan dela samma webbadress.
  const old = (name) => name.startsWith('swe-lite-') && name !== SHELL_CACHE && name !== DATA_CACHE
  event.waitUntil(caches.keys().then((names) => Promise.all(names.filter(old).map((name) => caches.delete(name)))).then(() => self.clients.claim()))
})

/** Bara hela och riktiga datafiler sparas. Svarar om filen gick att använda. */
async function save(cache, url, reply) {
  const value = await reply.clone().json().catch(() => null)
  if (value?.schema !== 1) return false
  await cache.put(url, reply.clone()).catch(() => { /* lagringen är full */ })
  return true
}

async function data(event, url) {
  const cache = await caches.open(DATA_CACHE), found = await cache.match(url)
  const online = fetch(event.request, { cache: 'no-cache' }).then(async (reply) => {
    return { reply, good: reply.status === 404 || reply.ok && await save(cache, url, reply) } // 404: filen är borta
  })
  if (!found) return (await online).reply
  event.waitUntil(online.catch(() => { /* den sparade versionen visas */ }))
  // X-Saved talar om för sidan att värdena är sparade, så att den försöker igen snart
  const saved = () => new Response(found.body, { headers: { 'Content-Type': 'application/json', 'X-Saved': '1' } })
  const wait = new Promise((done) => { setTimeout(done, PATIENCE) }).then(() => null)
  const answer = await Promise.race([online.catch(() => null), wait])
  return answer?.good ? answer.reply : saved()
}

async function shell(request, url) {
  return await (await caches.open(SHELL_CACHE)).match(url) ?? fetch(request)
}

self.addEventListener('fetch', (event) => {
  const { request } = event, url = request.url.split(/[?#]/)[0], { scope } = self.registration
  if (request.method !== 'GET' || !url.startsWith(scope)) return
  const answer = url.startsWith(scope + 'data/') ? data(event, url) : shell(request, url)
  event.respondWith(answer.catch(() => fetch(request))) // lagringen kan vara trasig
})
