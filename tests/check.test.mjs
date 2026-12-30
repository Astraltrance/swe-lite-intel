import test from 'node:test'
import assert from 'node:assert/strict'
import { readCommon, readPlace } from '../site/check.js'
import { rows } from '../site/select.js'
import { fixture, at } from './fixture.mjs'

const now = Date.parse('2026-12-29T12:10+01:00')
const text = (input, id) => { const r = rows({ ...input, now }).flatMap((g) => g.rows).find((x) => x.id === id); return [r.prev.text, r.now.text, r.next.text] }

test('riktig data går igenom oförändrad', () => {
  const { common, data } = fixture()
  assert.deepEqual(readCommon(common).values, common.values)
  assert.deepEqual(readCommon(common).power, common.power)
  assert.deepEqual(readPlace(data, '0331'), { weather: data.weather, air: data.air })
})

test('ett trasigt värde påverkar bara sin egen rad', () => {
  for (const bad of [{ v: 1, at: '2026-00' }, { v: 1, at: 'x' }, { v: 1, at: '9999-99-99' }, { v: '1', at: '2026-10' }, { v: null, at: '2026-10' }, { at: '2026-10' }, 3, { v: 1, at: null }]) {
    const input = fixture()
    input.common.values.inflation.prev = bad
    input.common.values.kp.next = bad
    const common = readCommon(input.common)
    assert.deepEqual(text({ ...input, common }, 'inflation'), ['–', '–', '–'])
    assert.deepEqual(text({ ...input, common }, 'eur'), ['11,22', '11,23', '–'])
    assert.equal(text({ ...input, common }, 'temp')[1], '12,0')
  }
})

test('trasigt väder tar inte med sig luften', () => {
  for (const change of [(b) => { b.time[0] = null }, (b) => { b.temp.pop() }, (b) => { b.temp[3] = 'x' }, (b) => { b.fetched = null }, (b) => { b.fetched = { toString: 1 } }, (b) => { b.daily.date[1] = 'x' },
    (b) => { b.daily.rain = 3 }, (b) => { b.source = 5 }, (b) => { b.time = Array(300).fill(b.time[0]); for (const k of ['temp', 'wind', 'pressure', 'rainrisk', 'snow']) b[k] = Array(300).fill(1) }]) {
    const { data } = fixture()
    change(data.weather)
    const got = readPlace(data, '0331')
    assert.equal(got.weather, null)
    assert.ok(got.air)
  }
  assert.equal(readPlace(fixture().data, '1280'), null)
  assert.equal(readPlace(null, '0331'), null)
})

test('elpriser granskas per område och får inte vara hur många som helst', () => {
  const { common } = fixture()
  common.power.areas[3] = at('2026-12-28', 5000, () => 1)
  common.power.areas[4] = [{ s: 1, e: 2, v: 'x' }]
  assert.deepEqual(Object.keys(readCommon(common).power.areas), ['1', '2'])
  for (const power of [null, 3, { areas: [] }, { areas: { __proto__: null, 3: 5 } }]) assert.deepEqual(readCommon({ ...common, power }).power.areas, {})
})

test('tidsstämpeln måste vara text med en riktig tid', () => {
  for (const generated of [null, { toString: 1 }, 'x', 5]) assert.equal(readCommon({ ...fixture().common, generated }).generated, null)
  assert.equal(readCommon(null), null)
})

test('värden från framtiden räknas inte som färska', () => {
  const input = fixture()
  input.data.weather.fetched = '2026-12-31T11:00:00Z'
  const r = rows({ ...input, now }).flatMap((g) => g.rows).find((x) => x.id === 'temp')
  assert.deepEqual([r.stale, r.now.label], [true, 'från 31 dec'])
})
