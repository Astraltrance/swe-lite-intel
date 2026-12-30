import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { rows, feelsLike, cheapestHour } from '../site/select.js'
import { fixture, at } from './fixture.mjs'

const build = (time, change = () => {}) => { const input = fixture(); change(input); return rows({ ...input, now: Date.parse(time) }) }
const pick = (groups, id) => groups.flatMap((g) => g.rows).find((r) => r.id === id)
const row = (id, time = '2026-12-29T12:10+01:00', change) => pick(build(time, change), id)
const texts = (r) => [r.prev.text, r.now.text, r.next.text]

test('grupper och rader ligger i prototypens ordning', () => {
  const groups = build('2026-12-29T12:10+01:00')
  assert.deepEqual(groups.map((g) => [g.title, g.rows.length]), [['Väder i Heby', 8], ['Luft i Heby', 3], ['Solen i Heby', 7],
    ['Årstid och måne', 3], ['El och drivmedel', 5], ['Ekonomi', 5], ['Rymd och jord', 3], ['Säkerhet', 3]])
  assert.equal(new Set(groups.flatMap((g) => g.rows.map((r) => r.id))).size, 37)
})

test('väder: medel i går, aktuell timme, medel i morgon', () => {
  assert.deepEqual(texts(row('temp')), ['1,0', '12,0', '3,0'])
  assert.deepEqual([row('temp').prev.label, row('temp').now.label, row('temp').next.label], ['medel i går', '+11,0', 'medel i morgon'])
  assert.deepEqual(texts(row('gust')), ['9,0', '10,0', '11,0'])
  assert.deepEqual(texts(row('pressure')), ['990', '991', '992'])
  assert.deepEqual(texts(row('snow')), ['6', '7', '8'])
  assert.deepEqual(texts(row('uv')), ['0,1', '0,2', '0,3'])
})

test('midnatt byter dygn', () => {
  const before = row('rain', '2026-12-29T23:50+01:00'), after = row('rain', '2026-12-30T00:10+01:00')
  assert.equal(before.next.text, after.now.text)
  assert.equal(before.now.text, after.prev.text)
})

test('känns som', () => {
  assert.equal(feelsLike(1, 3.5).toFixed(1), '-2.7')
  assert.equal(feelsLike(15, 10), 15)
  assert.equal(feelsLike(0, 1), 0)
})

test('regnrisk räknar bara återstående timmar i dag', () => {
  const early = (i) => { const r = i.data.weather.rainrisk; r[24 + 3] = 90; r[24 + 15] = 40 }
  assert.equal(row('rainrisk', '2026-12-29T02:00+01:00', early).now.text, '90')
  assert.equal(row('rainrisk', '2026-12-29T12:10+01:00', early).now.text, '40')
  assert.deepEqual([row('rainrisk').prev.text, row('rainrisk').next.text], ['–', '20'])
})

test('billigaste timmen', () => {
  const q = (...v) => v.map((x, i) => ({ s: i * 900, e: i * 900 + 900, v: x }))
  assert.deepEqual(cheapestHour(q(5, 1, 1, 1, 1, 5)), { start: 900, mean: 1 })
  assert.deepEqual(cheapestHour(q(1, 1, 1, 1, 1, 1)), { start: 0, mean: 1 })
  assert.equal(cheapestHour(q(1, -1, -1, -1, -1, 3)).mean, -1)
  assert.equal(cheapestHour(q(1, 2, 3)), null)
})

test('elpris: rätt kvart, område och dygn', () => {
  const r = row('power')
  assert.deepEqual([r.name, ...texts(r)], ['Elpris SE3', '0,447', '0,448', '0,449']) // kvart 48 är 12:00–12:15
  assert.deepEqual([r.prev.label, r.next.label], ['11:45', '12:15'])
  assert.equal(row('power', undefined, (i) => { i.area = 1 }).now.text, '0,248')
  assert.deepEqual(texts(row('powermax')), ['0,395', '0,495', '0,595'])
  assert.deepEqual(texts(row('cheapest')), ['00:00', '00:00', '00:00'])
  assert.equal(row('cheapest').next.label, 'i morgon 0,50\u00a0kr')
})

test('saknad morgondag för elpris ger streck', () => {
  const cut = (i) => { for (const a of '1234') i.common.power.areas[a].length = 192 }
  assert.equal(row('powermax', undefined, cut).next.text, '–')
  assert.equal(row('cheapest', undefined, cut).next.text, '–')
  assert.equal(row('power', '2026-12-29T23:50+01:00', cut).next.text, '–')
  assert.equal(row('power', '2026-12-31T12:00+01:00', cut).now.text, '–')
})

test('sommartidsdygn', () => {
  const change = (i) => { for (const a of '1234') i.common.power.areas[a] = at('2027-03-27', 288 - 4, (n) => n / 1000) }
  const r = row('power', '2027-03-28T12:10+02:00', change) // 23-timmarsdygn: 12:00 är kvart 44
  assert.deepEqual([r.now.text, r.prev.label], ['0,140', '11:45'])
  assert.deepEqual(texts(row('powermax', '2027-03-28T12:10+02:00', change)), ['0,095', '0,187', '0,283'])
})

test('gemensamma värden', () => {
  assert.deepEqual(texts(row('petrol')), ['18,24', '18,34', '–'])
  assert.deepEqual([row('petrol').prev.label, row('petrol').now.label], ['22 dec', '+0,10'])
  assert.deepEqual(texts(row('kp')), ['2,3', '2,0', '1,7'])
  assert.deepEqual([row('kp').prev.label, row('kp').next.label], ['22:00', '04:00'])
  assert.deepEqual([row('rate').prev.label, row('rate').next.text, row('rate').next.label], ['till 10\u00a0nov', '–', 'besked 3\u00a0feb'])
  assert.equal(row('inflation').prev.label, 'oktober')
  assert.equal(row('terror').prev.label, 'maj 2025')
  assert.equal(row('terror').now.label, '−1')
  assert.equal(row('vma').now.label, 'samma')
  assert.match(row('inflation').info, /november 2026/)
})

test('räntebesked som har passerat visas inte', () => {
  assert.equal(row('rate', '2027-02-04T12:00+01:00').next.label, '')
})

test('solen och dagarna', () => {
  assert.equal(row('sunrise').now.text, '08:55')
  assert.equal(row('lighter').now.text, 'Ljusare')
  assert.match(row('lighter').now.label, /^\+1,\d\u00a0min$/)
  assert.match(row('lighter').info, /ljusare fram till 21 juni/)
  assert.equal(row('lighter', '2026-07-10T12:00+02:00').now.text, 'Mörkare')
  assert.match(row('lighter', '2026-07-10T12:00+02:00').info, /mörkare fram till 21 december/)
  assert.match(row('azup').info, /sydost/)
})

test('polarnatt och midnattssol ger streck och förklaring', () => {
  const kiruna = (i) => { i.place = { ...i.place, name: 'Kiruna', lat: 67.86, lon: 20.23 } }
  assert.deepEqual(texts(row('sunrise', undefined, kiruna)), ['–', '–', '–'])
  assert.match(row('sunrise', undefined, kiruna).info, /går inte upp/)
  assert.equal(row('lighter', undefined, kiruna).now.text, 'Polarnatt')
  assert.equal(row('lighter', '2027-06-21T12:00+02:00', kiruna).now.text, 'Midnattssol')
  assert.match(row('sunset', '2027-06-21T12:00+02:00', kiruna).info, /går inte ned/)
  assert.equal(row('daylight', undefined, kiruna).now.text, '0,00')
})

test('årstid och måne', () => {
  assert.deepEqual(texts(row('season')), ['Höst', 'Vinter', 'Vår'])
  assert.deepEqual(texts(row('moon')), ['Fullmåne', 'Avtar', 'Halvmåne'])
})

test('trenden följer värdena', () => {
  assert.deepEqual(row('temp').trend, [1, -1])
  assert.deepEqual(row('petrol').trend, [1, null])
  assert.deepEqual(row('vma').trend, [0, null])
  assert.deepEqual(row('season').trend, [null, null])
})

test('negativ nolla visas som noll', () => {
  assert.equal(row('temp', undefined, (i) => { i.data.weather.temp[36] = -0.04 }).now.text, '0,0')
  assert.equal(row('temp', undefined, (i) => { i.data.weather.temp[36] = -0.8 }).now.text, '−0,8')
})

test('saknad ort ger streck, aldrig en annan orts värden', () => {
  for (const data of [null, { weather: null, air: null }]) {
    const groups = build('2026-12-29T12:10+01:00', (i) => { i.data = data })
    for (const id of ['temp', 'feels', 'wind', 'rainrisk', 'snow', 'aqi', 'pollen', 'sunshine']) assert.deepEqual(texts(pick(groups, id)), ['–', '–', '–'], id)
    assert.equal(pick(groups, 'sunrise').now.text, '08:55')
  }
  assert.deepEqual(texts(pick(build('2026-12-29T12:10+01:00', (i) => { i.common = null }), 'petrol')), ['–', '–', '–'])
})

test('gammal data märks', () => {
  assert.equal(row('temp').stale, false)
  assert.equal(row('temp', '2026-12-29T18:10+01:00').stale, true) // hämtat 12:00
  assert.match(row('temp', '2026-12-29T18:10+01:00').now.label, /från 12:00/)
  assert.equal(row('eur').stale, false)
  assert.equal(row('eur', '2026-12-29T15:10+01:00').stale, true)
  assert.equal(row('eur', undefined, (i) => { i.common.values.eur.error = true }).stale, true)
  assert.equal(row('eur', '2026-12-30T09:10+01:00').now.label, 'från 29 dec')
  assert.equal(row('season', '2026-12-30T09:10+01:00').stale, false)
  assert.equal(row('power', undefined, (i) => { i.common.power.error = true }).stale, false) // fastställda priser åldras inte
})

test('annan tidszon på enheten ger samma resultat', () => {
  const code = "import('./tests/fixture.mjs').then(async (f) => { const { rows } = await import('./site/select.js'); console.log(JSON.stringify(rows({ ...f.fixture(), now: Date.parse('2026-12-29T23:50+01:00') }))) })"
  const run = (TZ) => execFileSync(process.execPath, ['-e', code], { env: { ...process.env, TZ } }).toString()
  assert.equal(run('America/New_York'), run('Europe/Stockholm'))
  assert.equal(run('Asia/Tokyo'), run('Europe/Stockholm'))
})

test('utan värde står det inget under strecket, utom datum för räntebesked', () => {
  const groups = build('2026-12-29T12:10+01:00', (input) => { input.data = null; input.common.values.eur.next = null })
  for (const r of groups.flatMap((g) => g.rows)) for (const part of [r.prev, r.now, r.next]) {
    if (part.text === '–' && r.id !== 'rate') assert.equal(part.label, '', r.id)
  }
  assert.equal(pick(groups, 'rate').next.label, 'besked 3\u00a0feb')
})

test('gamla dygnsvärden märks även när Nu saknas', () => {
  const r = row('temp', '2027-01-01T12:00+01:00')
  assert.deepEqual([r.prev.text, r.now.text, r.now.label, r.stale], ['4,0', '–', 'från 29 dec', true])
})

test('elpris som saknas förklaras när källan inte har svarat', () => {
  const gone = (input) => { input.common.power.error = true; for (const a of [1, 2, 3, 4]) input.common.power.areas[a] = input.common.power.areas[a].slice(0, 192) }
  assert.match(row('powermax', '2026-12-29T15:10+01:00', gone).info, /Källan har inte svarat/)
  assert.doesNotMatch(row('powermax').info, /inte svarat/)
  assert.match(row('power', '2026-12-30T00:10+01:00', gone).info, /Källan har inte svarat/)
  assert.match(row('power', '2026-12-29T15:10+01:00', (i) => { delete i.common.power.areas[3]; i.common.power.error = true }).info, /Källan har inte svarat/)
})

test('texten om ljusare och mörkare följer nästa solstånd', () => {
  assert.match(row('lighter', '2026-06-21T18:00+02:00').info, /mörkare fram till 21\sdecember/)
  assert.match(row('lighter', '2028-12-21T18:00+01:00').info, /ljusare fram till 2[01]\sjuni/)
  assert.match(row('lighter').info, /ljusare fram till 21\sjuni/)
})

test('månfaser upprepas inte nära en huvudfas', () => {
  assert.deepEqual(texts(row('moon', '2026-12-24T08:28+01:00')), ['Halvmåne', 'Fullmåne', 'Halvmåne'])
  assert.deepEqual(texts(row('moon', '2026-12-23T20:28+01:00')), ['Halvmåne', 'Fullmåne', 'Halvmåne'])
})

test('lika lång dag skrivs ut som lika lång', () => {
  const r = row('lighter', '2026-12-22T12:00+01:00')
  assert.equal(r.now.text, 'Lika')
  assert.match(r.info, /lika lång som i går\. Det blir ljusare/)
})
