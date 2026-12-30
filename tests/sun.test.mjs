import test from 'node:test'
import assert from 'node:assert/strict'
import { sunAzimuth, sunDay } from '../site/sun.js'

const hm = (m) => { const x = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(Math.floor(x % 60)).padStart(2, '0')}` }
const near = (a, b, d, text) => assert.ok(Math.abs(a - b) <= d, `${text ?? ''} ${a} ska vara inom ${d} från ${b}`)

test('solens riktning i Heby', () => {
  near(sunAzimuth('2026-12-29T08:55', 59.94, 16.86), 139.8, 0.5)
  near(sunAzimuth('2026-12-29T14:53', 59.94, 16.86), 220.4, 0.5)
})

// Facit från Open-Meteo (Heby, Göteborg, 28–30 december 2026)
test('tider och dagslängd stämmer med facit', () => {
  const heby = sunDay('2026-12-29', 59.94, 16.86), gbg = sunDay('2026-12-28', 57.71, 11.97)
  near(heby.rise, 535, 2, 'upp'); near(heby.set, 893, 2, 'ned'); near(heby.daylight, 5.98, 0.05, 'dagsljus')
  near(heby.up, 139.8, 0.5); near(heby.down, 220.4, 0.5)
  near(gbg.rise, 536, 2); near(gbg.set, 931, 2)
})

test('sommartid ger svensk klockslag', () => {
  const day = sunDay('2027-06-21', 59.33, 18.07) // Stockholm: 03:31 och 22:08
  near(day.rise, 211, 3, hm(day.rise)); near(day.set, 1328, 3, hm(day.set))
})

test('polarnatt och midnattssol har inga tider', () => {
  const night = sunDay('2026-12-29', 67.86, 20.23), light = sunDay('2027-06-21', 67.86, 20.23)
  assert.deepEqual([night.rise, night.set, night.up, night.down, night.daylight], [null, null, null, null, 0])
  assert.deepEqual([light.rise, light.set, light.up, light.down, light.daylight], [null, null, null, null, 24])
})

test('solnedgång efter midnatt räknas till rätt dygn', () => {
  const day = sunDay('2027-06-21', 65.58, 22.15) // Luleå
  assert.ok(day.set > 1440, `${day.set}`)
  assert.ok(day.daylight > 21 && day.daylight < 24)
})

test('fälten för gryning, dag och skymning', () => {
  const day = sunDay('2026-12-29', 59.94, 16.86)
  const [n, c, d] = day.bands
  assert.deepEqual(d.map(Math.round), [day.rise, day.set].map(Math.round))
  assert.ok(n[0] < c[0] && c[0] < d[0] && d[1] < c[1] && c[1] < n[1])
  const night = sunDay('2026-12-29', 67.86, 20.23), light = sunDay('2027-06-21', 67.86, 20.23)
  assert.equal(night.bands[2], null)
  assert.ok(night.bands[1], 'polarnatten har gryning mitt på dagen')
  assert.ok(light.bands.every((b) => b[1] - b[0] === 1440))
})
