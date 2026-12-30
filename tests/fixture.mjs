// Påhittade men igenkännbara värden: timvärdet är timmen på dygnet och dygnsvärdena stiger med ett per dygn.
const midnight = (day) => { const t = Date.parse(day + 'T00:00Z') / 1000; const h = +new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit' }).format(t * 1000); return t - h * 3600 }
export const at = (day, count, value) => Array.from({ length: count }, (_, i) => ({ s: midnight(day) + i * 900, e: midnight(day) + i * 900 + 900, v: value(i) }))
const DAYS = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']
const time = DAYS.flatMap((d) => Array.from({ length: 24 }, (_, h) => `${d}T${String(h).padStart(2, '0')}:00`))
const up = (first, step = 1) => DAYS.map((_, i) => +(first + i * step).toFixed(2))
const value = (prev, now, next, checked = '2026-12-29T11:00:00Z') => ({ prev, now, next: next ?? null, checked, error: false })
const p = (v, at) => ({ v, at })

export const fixture = () => JSON.parse(JSON.stringify({
  place: { id: '0331', name: 'Heby', kommun: 'Heby', lat: 59.94, lon: 16.86, se: 3, split: false },
  area: 3,
  rateDates: ['2026-12-16', '2027-02-03'],
  data: { schema: 1, id: '0331',
    weather: { fetched: '2026-12-29T11:00:00Z', source: 'Open-Meteo', time, temp: time.map((t) => +t.slice(11, 13)), wind: time.map(() => 3.5),
      pressure: time.map(() => 991), rainrisk: time.map(() => 20), snow: time.map((t) => 6 + DAYS.indexOf(t.slice(0, 10))),
      daily: { date: DAYS, temp: up(1), wind: up(3), gust: up(9), pressure: up(990), rain: up(0.5), sunshine: up(4) } },
    air: { fetched: '2026-12-29T11:00:00Z', source: 'Open-Meteo', time, aqi: time.map(() => 19), daily: { date: DAYS, aqi: up(18), uv: up(0.1, 0.1), pollen: up(0, 0) } } },
  common: { schema: 1, generated: '2026-12-29T11:00:00Z',
    power: { checked: '2026-12-29T11:00:00Z', error: false, areas: Object.fromEntries([1, 2, 3, 4].map((a) => [a, at(DAYS[0], 288, (i) => a / 10 + Math.floor(i / 96) / 10 + (i % 96) / 1000)])) },
    values: {
      petrol: value(p(18.24, '2026-12-22'), p(18.34, '2026-12-23')), diesel: value(p(22.89, '2026-12-23'), p(22.29, '2026-12-29')),
      eur: value(p(11.2235, '2026-12-23'), p(11.2335, '2026-12-28')), usd: value(p(10.5077, '2026-12-23'), p(10.5212, '2026-12-28')), gbp: value(p(13.4236, '2026-12-23'), p(13.4472, '2026-12-28')),
      kp: value(p(2.33, '2026-12-28T21:00:00Z'), p(2, '2026-12-29T00:00:00Z'), p(1.67, '2026-12-29T03:00:00Z')),
      solarwind: value(p(371.3, '2026-12-29T10:00:00Z'), p(399.5, '2026-12-29T11:00:00Z')), quakes: value(p(11, '2026-12-29T10:00:00Z'), p(12, '2026-12-29T11:00:00Z')),
      vma: value(p(0, '2026-12-29T10:00:00Z'), p(0, '2026-12-29T11:00:00Z')), terror: value(p(4, '2025-05'), p(3, '2025-05')), vulns: value(p(1867, '2026-12-23'), p(1870, '2026-12-28')),
      rate: value(p(1.75, '2026-11-10'), p(2, '2026-11-11')), inflation: value(p(1.1, '2026-10'), p(1.9, '2026-11')) } }
}))
