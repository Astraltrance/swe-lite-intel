// Svensk tid, oberoende av enhetens tidszon.
const format = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
const words = (options) => { const f = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', ...options }); return (ms) => f.format(ms).replace('.', '') }

/** `2026-12-29 17:00:05` */
export function clock(ms) {
  const p = Object.fromEntries(format.formatToParts(ms).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`
}
export const date = (ms) => clock(ms).slice(0, 10)
export const time = (ms) => clock(ms).slice(11, 16)
export const shift = (day, n) => new Date(Date.parse(day + 'T00:00Z') + n * 864e5).toISOString().slice(0, 10)

/** Svensk tid `2026-12-29T08:55` till millisekunder. */
export function fromLocal(iso) {
  const guess = Date.parse(iso.slice(0, 16) + 'Z')
  const offset = (ms) => Date.parse(clock(ms).replace(' ', 'T') + 'Z') - ms
  return guess - offset(guess - offset(guess))
}

export const dayMonth = words({ day: 'numeric', month: 'short' })
export const dayMonthLong = words({ day: 'numeric', month: 'long' })
export const dayMonthTime = words({ day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
export const month = words({ month: 'long' })
export const monthYear = words({ month: 'long', year: 'numeric' })
export const fullDate = words({ day: 'numeric', month: 'long', year: 'numeric' })
