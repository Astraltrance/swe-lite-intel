import test from 'node:test'
import assert from 'node:assert/strict'
import { season, phase, lit } from '../site/sky.js'

const near = (ms, iso, minutes) => assert.ok(Math.abs(ms - Date.parse(iso)) <= minutes * 6e4, new Date(ms).toISOString() + ' mot ' + iso)

test('årstid och månfas mot kända tider', () => {
  near(season(2026, 3), '2026-12-21T20:50:00Z', 15)
  near(season(2027, 0), '2027-03-20T20:25:00Z', 15)
  const full = phase(Date.parse('2026-12-29T12:00:00Z'), -1)
  assert.equal(full.name, 'Fullmåne')
  near(full.at, '2026-12-24T01:28:00Z', 15)
  assert.equal(phase(Date.parse('2026-12-20T12:00:00Z'), 1).name, 'Fullmåne')
})

test('månen lyser helt vid fullmåne', () => {
  assert.equal(lit(Date.parse('2026-12-24T01:28:00Z')), 100)
})
