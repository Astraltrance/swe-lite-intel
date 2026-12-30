// Granskar datafilerna innan de visas. Ett trasigt värde faller bort för sig, utan att påverka de andra.
const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const isNumber = (v) => typeof v === 'number' && Number.isFinite(v)
const FORMS = [/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/, /^\d{4}-\d\d-\d\d$/, /^\d{4}-\d\d$/]
const isTime = (v) => typeof v === 'string' && FORMS.some((f) => f.test(v)) && Number.isFinite(Date.parse(v))
const isStamp = (v) => isTime(v) && FORMS[0].test(v)
const isDay = (v) => isTime(v) && FORMS[1].test(v)
const isHour = (v) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:00$/.test(v) && Number.isFinite(Date.parse(v + 'Z'))
const isSeries = (v, length) => Array.isArray(v) && v.length === length && v.every((x) => x === null || isNumber(x))
const only = (object, good) => Object.fromEntries(Object.entries(isObject(object) ? object : {}).filter(([, v]) => good(v)))

const isPoint = (p) => p === null || isObject(p) && isNumber(p.v) && isTime(p.at)
const isValue = (x) => isObject(x) && [x.prev, x.now, x.next].every(isPoint) && (x.checked === null || isStamp(x.checked))
const isPrices = (rows) => Array.isArray(rows) && rows.length <= 400 && rows.every((q) => isObject(q) && [q.s, q.e, q.v].every(isNumber))

/** De gemensamma värdena, eller null om filen är oanvändbar. */
export function readCommon(file) {
  if (!isObject(file)) return null
  const power = isObject(file.power) ? file.power : {}
  return { generated: isStamp(file.generated) ? file.generated : null, values: only(file.values, isValue),
    power: { ...power, areas: only(power.areas, isPrices) } }
}

function block(b, hourly, daily) {
  const good = isObject(b) && isStamp(b.fetched) && typeof b.source === 'string' && Array.isArray(b.time) && b.time.length <= 100 && b.time.every(isHour)
    && hourly.every((k) => isSeries(b[k], b.time.length)) && isObject(b.daily) && Array.isArray(b.daily.date) && b.daily.date.length <= 4 && b.daily.date.every(isDay)
    && daily.every((k) => isSeries(b.daily[k], b.daily.date.length))
  return good ? b : null
}

/** Ortens väder och luft. Null om filen gäller en annan ort. */
export function readPlace(file, id) {
  if (!isObject(file) || file.id !== id) return null
  return { weather: block(file.weather, ['temp', 'wind', 'pressure', 'rainrisk', 'snow'], ['temp', 'wind', 'gust', 'pressure', 'rain', 'sunshine']),
    air: block(file.air, ['aqi'], ['aqi', 'uv', 'pollen']) }
}
