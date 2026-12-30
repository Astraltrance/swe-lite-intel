// Väljer Föregående, Nu och Nästa ur datafilerna. Ren logik utan sidan, så att den går att testa.
import { clock, date, time, shift, fromLocal, dayMonth, dayMonthLong, dayMonthTime, month, monthYear, fullDate } from './clock.js'
import { sunDay } from './sun.js'
import { season, phase, lit, elong } from './sky.js'

const NB = '\u00a0', DASH = '–', HOUR = 36e5
const SEASONS = ['Vår', 'Sommar', 'Höst', 'Vinter']
const COMPASS = ['norr', 'nordost', 'öster', 'sydost', 'söder', 'sydväst', 'väster', 'nordväst']

const known = (v) => typeof v === 'number' && Number.isFinite(v)
const round = (v, d) => +v.toFixed(d) + 0 || 0
export function number(v, d) {
  if (!known(v)) return DASH
  const text = Math.abs(round(v, d)).toLocaleString('sv-SE', { minimumFractionDigits: d, maximumFractionDigits: d })
  return (round(v, d) < 0 ? '−' : '') + text
}
const signed = (v, d, tail = '') => (round(v, d) > 0 ? '+' : '') + number(v, d) + tail
const hm = (minutes) => { const m = ((Math.floor(minutes) % 1440) + 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }

/** Vindkyla enligt den internationella formeln, med vind i m/s. */
export const feelsLike = (t, wind) => t > 10 || wind < 1.3 ? t : 13.12 + 0.6215 * t + (0.3965 * t - 11.37) * (wind * 3.6) ** 0.16

/** Fyra kvartar i rad med lägst snittpris. */
export function cheapestHour(quarters) {
  let best = null
  for (let i = 0; i + 4 <= quarters.length; i++) {
    const mean = quarters.slice(i, i + 4).reduce((sum, q) => sum + q.v, 0) / 4
    if (!best || mean < best.mean - 1e-9) best = { start: quarters[i].s, mean }
  }
  return best
}

/** `at` är ett datum, en månad eller en tidpunkt från datafilen. */
function when(at, today) {
  if (!at) return ''
  if (at.length === 7) return monthYear(fromLocal(at + '-15T12:00'))
  if (at.length === 10) return dayMonth(fromLocal(at + 'T12:00'))
  const ms = Date.parse(at)
  return date(ms) === today ? time(ms) : dayMonth(ms)
}

const trend = (a, b, d) => known(a) && known(b) ? Math.sign(round(round(b, d) - round(a, d), d)) : null

/** En rad med tal. `labels` är texten under Föregående och Nästa. Med ett tredje värde visas texten under Nästa även när talet saknas. */
function numeric(id, name, unit, d, values, labels, info, source, age = null) {
  const [a, b, c] = values, stale = values.some(known) ? age : null, diff = known(a) && known(b) ? round(round(b, d) - round(a, d), d) : null
  return { id, icon: id, name, unit, word: false,
    prev: { text: number(a, d), label: known(a) ? labels[0] : '' },
    now: { text: number(b, d), label: stale ? stale : diff === null ? '' : diff ? signed(diff, d) : 'samma' },
    next: { text: number(c, d), label: known(c) || labels[2] ? labels[1] : '' },
    trend: [trend(a, b, d), trend(b, c, d)], info, source, stale: Boolean(stale) }
}

function worded(id, name, unit, texts, labels, info, source) {
  const [prev, now, next] = texts.map((text, i) => ({ text: text ?? DASH, label: text ? labels[i] : '' }))
  return { id, icon: id, name, unit, word: true, prev, now, next, trend: [null, null], info, source, stale: false }
}

/** Texten som visas när ett värde är äldre än det borde vara. */
function age(checked, limit, now, error = false) {
  const ms = Date.parse(checked ?? '')
  if (!Number.isFinite(ms) || (!error && now - ms <= limit * HOUR && ms - now <= HOUR / 6)) return null // mer än tio minuter fram är inte heller rätt
  return 'från ' + (date(ms) === date(now) ? time(ms) : dayMonth(ms))
}

const DAILY = ['i går', 'i morgon'], MEAN = ['medel i går', 'medel i morgon']
const MEAN_INFO = 'Nu är aktuellt värde. Föregående är gårdagens medel och Nästa är väntat medel i morgon.'

function local({ data, place }, now, today) {
  const w = data?.weather, a = data?.air, days = [shift(today, -1), today, shift(today, 1)], hour = clock(now).slice(11, 13)
  const at = (block, key, day, h = hour) => block?.[key][block.time.indexOf(`${day}T${h}:00`)] ?? null
  const daily = (block, key) => days.map((d) => block?.daily[key][block.daily.date.indexOf(d)] ?? null)
  const around = (block, key) => { const v = daily(block, key); return [v[0], at(block, key, today), v[2]] }
  const top = (key, day, from = '') => {
    const found = w ? w[key].filter((v, i) => known(v) && w.time[i].slice(0, 10) === day && w.time[i].slice(11, 13) >= from) : []
    return found.length ? Math.max(...found) : null
  }
  const old = age(w?.fetched, 6, now), oldAir = age(a?.fetched, 6, now), source = w?.source ?? 'Open-Meteo'
  const temp = around(w, 'temp'), wind = around(w, 'wind')
  const row = (id, name, unit, d, values, labels, info, from = source, stale = old) => numeric(id, name, unit, d, values, labels, info, from, stale)
  const weather = [
    row('temp', 'Temperatur', '°C', 1, temp, MEAN, 'Nu är aktuell temperatur. Föregående är gårdagens medeltemperatur och Nästa är väntad medeltemperatur i morgon.'),
    row('feels', 'Känns som', '°C, med vinden', 1, temp.map((t, i) => known(t) && known(wind[i]) ? feelsLike(t, wind[i]) : null), DAILY, 'Så kall luften känns när det blåser. Räknas ut från temperatur och vind i raderna intill. Över 10 grader, eller när det nästan är vindstilla, visas vanlig temperatur.', 'Beräknat från ' + source),
    row('wind', 'Vind', 'm/s', 1, wind, MEAN, MEAN_INFO),
    row('gust', 'Vindbyar', 'm/s, dygnets högsta', 1, daily(w, 'gust'), DAILY, 'Dygnets starkaste by. Nu gäller hela dagen, även timmar som är kvar enligt prognosen.'),
    row('pressure', 'Lufttryck', 'hPa', 0, around(w, 'pressure'), MEAN, MEAN_INFO + ' Omräknat till havsnivå, så att orter går att jämföra.'),
    row('rain', 'Nederbörd', 'mm, per dygn', 1, daily(w, 'rain'), DAILY, 'Total mängd per dygn. Nu gäller hela dagen, även timmar som är kvar enligt prognosen.'),
    row('rainrisk', 'Regnrisk', '%, även snö', 0, [null, top('rainrisk', today, hour), top('rainrisk', days[2])], DAILY, 'Högsta risken för regn eller snö under någon av timmarna. Nu gäller resten av dagen. Gårdagen har ingen risk, se i stället Nederbörd för vad som föll.'),
    row('snow', 'Snödjup', 'cm', 0, days.map((d) => at(w, 'snow', d)), DAILY, 'Beräknat med modell, inte uppmätt på plats. Föregående och Nästa gäller samma klockslag i går och i morgon.')]
  const air = [
    row('aqi', 'Luftkvalitet', 'EU-index', 0, around(a, 'aqi'), MEAN, MEAN_INFO + ' Lägre är bättre. Modellberäknat, inte uppmätt på plats.', 'Open-Meteo', oldAir),
    row('uv', 'UV-index', 'dygnets högsta', 1, daily(a, 'uv'), DAILY, 'Solens styrka på huden. Från 3 rekommenderas solskydd. På vintern ligger värdet nära noll.', 'Open-Meteo', oldAir),
    row('pollen', 'Pollen', 'korn/m³, högst', 0, daily(a, 'pollen'), DAILY, 'Det högsta värdet av al, björk, gräs och gråbo. Beräknat med modell, inte uppmätt på plats. Hassel ingår inte. Utanför säsongen är värdet noll.', 'Open-Meteo', oldAir)]
  const sunshine = row('sunshine', 'Soltimmar', 'timmar', 1, daily(w, 'sunshine'), DAILY, 'Tid då solen väntas skina, alltså inte skymd av moln. Nu gäller prognosen för hela dagen.')
  return [{ id: 'weather', title: 'Väder i ' + place.name, rows: weather }, { id: 'air', title: 'Luft i ' + place.name, rows: air },
    { id: 'sun', title: 'Solen i ' + place.name, rows: [...sun(place, today, now), sunshine] }]
}

function sun(place, today, now) {
  const source = 'Beräknat från ortens läge och datum'
  const [before, ...days] = [-2, -1, 0, 1].map((n) => sunDay(shift(today, n), place.lat, place.lon)), day = days[1]
  const polar = day.rise === null ? day.daylight ? 'Midnattssol' : 'Polarnatt' : null
  const clockRow = (id, name, key, none) => {
    const [a, b, c] = days.map((d) => d[key]), diff = known(a) && known(b) ? Math.floor(b) - Math.floor(a) : null
    return { id, icon: id, name, unit: 'klockan', word: false, prev: { text: known(a) ? hm(a) : DASH, label: known(a) ? 'i går' : '' },
      now: { text: known(b) ? hm(b) : DASH, label: diff === null ? '' : diff ? signed(diff, 0, ' min') : 'samma' },
      next: { text: known(c) ? hm(c) : DASH, label: known(c) ? 'i morgon' : '' },
      trend: [trend(a && Math.floor(a), b && Math.floor(b), 0), trend(b && Math.floor(b), c && Math.floor(c), 0)],
      info: polar ? none : 'Svensk tid. Nu gäller i dag.', source, stale: false }
  }
  const away = { up: polar === 'Midnattssol' ? 'Solen är uppe hela dygnet i dag på den här orten, så den går inte upp.' : 'Solen går inte upp i dag på den här orten.',
    down: polar === 'Midnattssol' ? 'Solen är uppe hela dygnet i dag på den här orten, så den går inte ned.' : 'Solen går inte upp i dag på den här orten, så den går inte heller ned.' }
  const direction = (id, name, key, word) => numeric(id, name, 'grader', 1, days.map((d) => d[key]), days.map((d) => d[key]).every((v) => v === null) ? ['', ''] : DAILY,
    polar ? away[key] : `Solen går ${word} i ${COMPASS[Math.round(day[key] / 45) % 8]}. 0° är norr, 90° öster, 180° söder och 270° väster. Gäller plan horisont.`, source)
  const change = [before, ...days].slice(1).map((d, i) => round((d.daylight - [before, ...days][i].daylight) * 60, 1))
  const year = +today.slice(0, 4), [turn, ahead] = [[season(year, 1), 'ljusare'], [season(year, 3), 'mörkare'], [season(year + 1, 1), 'ljusare']].find(([ms]) => ms > now)
  const darker = change[1] < 0, minutes = (v) => signed(v, 1, NB + 'min')
  const lighter = polar
    ? worded('lighter', 'Dagarna blir', 'mot dagen före', [null, polar, null], ['', '', ''], polar === 'Polarnatt' ? 'Solen är under horisonten hela dygnet, så dagslängden ändras inte just nu.' : 'Solen är uppe hela dygnet, så dagslängden ändras inte just nu.', source)
    : worded('lighter', 'Dagarna blir', 'mot dagen före', [minutes(change[0]), change[1] > 0 ? 'Ljusare' : darker ? 'Mörkare' : 'Lika', minutes(change[2])], ['i går', minutes(change[1]), 'i morgon'],
      `I dag är dagen ${change[1] ? `${number(Math.abs(change[1]), 1)} minuter ${darker ? 'kortare' : 'längre'} än` : 'lika lång som'} i går. Det blir ${ahead} fram till ${dayMonthLong(turn)}.`, source)
  return [lighter, clockRow('sunrise', 'Soluppgång', 'rise', away.up), clockRow('sunset', 'Solnedgång', 'set', away.down),
    direction('azup', 'Riktning upp', 'up', 'upp'), direction('azdown', 'Riktning ned', 'down', 'ned'),
    numeric('daylight', 'Dagsljus', 'timmar', 2, days.map((d) => d.daylight), DAILY, 'Tid från soluppgång till solnedgång.', source)]
}

function sky(now) {
  const source = 'Beräknat från datum', year = +clock(now).slice(0, 4), from = (ms) => 'från ' + dayMonth(ms)
  const all = [year - 1, year, year + 1].flatMap((y) => SEASONS.map((name, k) => ({ name, at: season(y, k) })))
  const i = all.findIndex((x) => x.at > now) - 1, [a, b, c] = all.slice(i - 1, i + 2)
  let last = phase(now, -1), next = phase(now, 1)
  const near = [last, next].find((p) => Math.abs(p.at - now) < 12 * HOUR)
  if (near === last) last = phase(last.at - 24 * HOUR, -1)
  if (near === next) next = phase(next.at + 24 * HOUR, 1)
  return { id: 'sky', title: 'Årstid och måne', rows: [
    worded('season', 'Årstid', 'astronomisk', [a.name, b.name, c.name], [a, b, c].map((x) => from(x.at)),
      `Astronomisk årstid, som styrs av solstånd och dagjämningar. ${c.name} börjar ${dayMonthTime(c.at)}, på en kvart när.`, source),
    worded('moon', 'Månfas', 'huvudfaser', [last.name, near?.name ?? (elong(now) < 180 ? 'Växer' : 'Avtar'), next.name], [dayMonth(last.at), '', dayMonth(next.at)],
      `${next.name} ${dayMonthTime(next.at)}, på tio minuter när. Växer betyder på väg mot fullmåne, avtar på väg mot nymåne.`, source),
    numeric('moonlit', 'Månen lyser', '% av ytan', 0, [-1, 0, 1].map((n) => lit(now + n * 24 * HOUR)), DAILY, 'Hur stor del av månskivan som är solbelyst. 0 är nymåne och 100 är fullmåne.', source)] }
}

const VAT = 'Spotpris utan moms, nätavgift och påslag.'

function power(common, area, now, today) {
  const all = common?.power?.areas?.[area] ?? [], source = 'elprisetjustnu.se', name = (text) => `${text} SE${area}`
  const i = all.findIndex((q) => q.s * 1000 <= now && now < q.e * 1000), q = (n) => i < 0 ? undefined : all[n]
  const days = [shift(today, -1), today, shift(today, 1)].map((d) => all.filter((x) => date(x.s * 1000) === d))
  const why = (missing) => common?.power?.error && missing ? 'Källan har inte svarat, så ett pris saknas just nu. ' : ''
  const cheap = days.map(cheapestHour), price = (c) => c ? number(c.mean, 2) + NB + 'kr' : ''
  return [
    numeric('power', name('Elpris'), 'kr/kWh', 3, [q(i - 1)?.v, q(i)?.v, q(i + 1)?.v], [q(i - 1), q(i + 1)].map((x) => x ? time(x.s * 1000) : ''),
      why(i < 0 || !q(i + 1)) + 'Priset ändras varje kvart. ' + VAT + ' Nästa pris är redan fastställt, inte en gissning.', source),
    numeric('powermax', name('Högsta elpris'), 'kr/kWh, dygn', 3, days.map((d) => d.length ? Math.max(...d.map((x) => x.v)) : null), DAILY,
      why(days.some((d) => !d.length)) + 'Dygnets högsta spotpris. Morgondagens priser brukar publiceras efter klockan 13. Före dess visas ett streck.', source),
    worded('cheapest', name('Billigaste timmen'), 'klockan, från', cheap.map((c) => c && time(c.start * 1000)), ['i går ' + price(cheap[0]), price(cheap[1]), 'i morgon ' + price(cheap[2])],
      why(cheap.some((c) => !c)) + 'Starttid för dygnets billigaste sammanhängande timme, med snittpriset i kr/kWh under. ' + VAT, source)]
}

function shared(common, rateDates, now, today) {
  const values = common?.values ?? {}
  const row = (id, name, unit, d, info, source, { prev = (at) => when(at, today), next = '' } = {}) => {
    const v = values[id], stale = v ? age(v.checked, 3, now, v.error) : null
    return numeric(id, name, unit, d, [v?.prev?.v, v?.now?.v, v?.next?.v], [prev(v?.prev?.at), v?.now ? next : '', id === 'rate'], info, source, stale)
  }
  const at = (id) => values[id]?.now?.at, clockOnly = (x) => x ? time(Date.parse(x)) : ''
  const list = 'Listpris inklusive moms, inte priset på en enskild station. Kommande pris är inte känt.'
  const fx = (id) => at(id) ? `Riksbankens kurs från ${dayMonthLong(fromLocal(at(id) + 'T12:00'))}, inte realtid. Kommande kurs är inte känd.` : 'Riksbankens kurs, inte realtid.'
  const decision = (rateDates ?? []).find((d) => d >= today), kpNext = values.kp?.next?.at
  return {
    fuel: [row('petrol', 'Bensin 95', 'kr/l', 2, list, 'Preem'), row('diesel', 'Diesel', 'kr/l', 2, list, 'Preem')],
    economy: [row('eur', 'Euro', 'kr', 2, fx('eur'), 'Riksbanken'), row('usd', 'Dollar', 'kr', 2, fx('usd'), 'Riksbanken'), row('gbp', 'Pund', 'kr', 2, fx('gbp'), 'Riksbanken'),
      row('rate', 'Styrränta', 'procent', 2, (at('rate') ? `Gäller sedan ${fullDate(fromLocal(at('rate') + 'T12:00'))}. ` : '') + (decision ? 'Datumet för nästa besked är känt, men inte räntan.' : 'Kommande ränta är inte känd.'), 'Riksbanken',
        { prev: (x) => x ? 'till ' + dayMonth(fromLocal(x + 'T12:00')).replace(' ', NB) : '', next: decision ? 'besked ' + dayMonth(fromLocal(decision + 'T12:00')).replace(' ', NB) : '' }),
      row('inflation', 'Inflation', '%, KPIF', 1, `Hur mycket priserna har ökat på ett år, med fast bolåneränta. ${at('inflation') ? `Nu gäller ${monthYear(fromLocal(at('inflation') + '-15T12:00'))}. ` : ''}Kommer en gång i månaden.`, 'SCB',
        { prev: (x) => x ? month(fromLocal(x + '-15T12:00')) : '' })],
    space: [row('kp', 'Kp-index', 'skala 0–9', 1, `${kpNext ? `Nästa är NOAA:s uppskattning för perioden från ${clockOnly(kpNext)}. ` : ''}Mäter störningar i jordens magnetfält. Från 5 räknas det som geomagnetisk storm.`, 'NOAA', { prev: clockOnly, next: clockOnly(kpNext) }),
      row('solarwind', 'Solvind', 'km/s', 0, 'Uppmätt av satellit. Källan ger inget kommande värde.', 'NOAA', { prev: clockOnly }),
      row('quakes', 'Jordskalv', 'M4,5+, dygn', 0, 'Antal skalv i världen det senaste dygnet. Föregående är samma räkning en timme tidigare. Skalv går inte att förutse.', 'USGS', { prev: clockOnly })],
    safety: [row('vma', 'VMA', 'hämtade', 0, 'Antal viktiga meddelanden till allmänheten som hämtats. Föregående är det senaste antalet som var ett annat.', 'Krisinformation.se'),
      row('terror', 'Terrorhot', 'nivå 1–5', 0, 'Officiell svensk terrorhotnivå, beslutad av Säkerhetspolisen.', 'Krisinformation.se'),
      row('vulns', 'Sårbarheter', 'kända, aktiva', 0, 'It-sårbarheter som har utnyttjats i attacker. Global siffra, inte svensk hotnivå.', 'CISA')] }
}

/** Alla grupper för vald ort. `data` är ortens fil eller null, `common` de gemensamma värdena eller null. */
export function rows({ common, place, data, area, rateDates, now }) {
  const today = date(now), all = shared(common, rateDates, now, today)
  return [...local({ data, place }, now, today), sky(now),
    { id: 'energy', title: 'El och drivmedel', rows: [...power(common, area, now, today), ...all.fuel] },
    { id: 'economy', title: 'Ekonomi', rows: all.economy }, { id: 'space', title: 'Rymd och jord', rows: all.space }, { id: 'safety', title: 'Säkerhet', rows: all.safety }]
}
