// Testserver: sidan på samma sökväg som på GitHub Pages, med påhittad data per ort.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fixture } from './fixture.mjs'

const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', json: 'application/json', svg: 'image/svg+xml', woff2: 'font/woff2', png: 'image/png' }
const places = JSON.parse(await readFile('site/places.json', 'utf-8'))

/** Varje ort får en egen temperatur (platsen i listan delat med tio), så att en förväxling syns. */
export const placeData = (id) => {
  const { data } = fixture(), t = places.findIndex((p) => p.id === id) / 10
  return { ...data, id, weather: { ...data.weather, temp: data.weather.temp.map(() => t) } }
}

if (process.argv[1].endsWith('server.mjs')) {
  createServer(async (request, response) => {
    const path = new URL(request.url, 'http://x').pathname.replace(/^\/swe-lite-intel\//, '').replace(/^$/, 'index.html')
    const send = (code, type, body) => { response.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'max-age=600' }); response.end(body) }
    try {
      if (path === 'data/common.json') return send(200, TYPES.json, JSON.stringify(fixture().common))
      const id = path.match(/^data\/place\/(\d{4})\.json$/)?.[1]
      if (id && places.some((p) => p.id === id)) return send(200, TYPES.json, JSON.stringify(placeData(id)))
      if (path.includes('..')) throw new Error('utanför')
      send(200, TYPES[path.split('.').pop()] ?? 'text/plain', await readFile('site/' + path))
    } catch { send(404, 'text/plain', 'Saknas') }
  }).listen(4173, '127.0.0.1')
}
