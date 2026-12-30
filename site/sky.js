// Årstid och måne räknas ut från klockan, utan extern källa.
const DAY = 864e5, rad = Math.PI / 180, sin = (x) => Math.sin(x * rad)
const COEFFICIENTS = [[2451623.80984, 365242.37404, 0.05169, -0.00411], [2451716.56767, 365241.62603, 0.00325, 0.00888],
  [2451810.21715, 365242.01767, -0.11575, 0.00337], [2451900.05952, 365242.74049, -0.06223, -0.00823]]

/** Vårdagjämning (0), sommarsolstånd (1), höstdagjämning (2) och vintersolstånd (3) enligt Meeus medelformel. */
export function season(year, k) {
  const y = (year - 2000) / 1000, c = COEFFICIENTS[k]
  return (c[0] + c[1] * y + c[2] * y * y + c[3] * y * y * y - 2440587.5) * DAY
}

/** Vinkeln mellan måne och sol, 0 är nymåne och 180 fullmåne. */
export function elong(ms) {
  const d = ms / DAY + 2440587.5 - 2451545
  const D = 297.8502 + 12.19074912 * d, M = 357.5291 + 0.98560028 * d, N = 134.9634 + 13.06499295 * d, F = 93.2721 + 13.22935024 * d
  const moon = 6.289 * sin(N) + 1.274 * sin(2 * D - N) + 0.658 * sin(2 * D) + 0.214 * sin(2 * N) - 0.185 * sin(M) - 0.114 * sin(2 * F)
    + 0.059 * sin(2 * D - 2 * N) + 0.057 * sin(2 * D - M - N) + 0.053 * sin(2 * D + N) + 0.046 * sin(2 * D - M) - 0.041 * sin(M - N)
    - 0.035 * sin(D) - 0.030 * sin(M + N)
  return (((D + moon - 1.915 * sin(M) - 0.020 * sin(2 * M)) % 360) + 360) % 360
}

export const lit = (ms) => Math.round(50 * (1 - Math.cos(elong(ms) * rad)))

/** Närmaste huvudfas bakåt (-1) eller framåt (1). */
export function phase(ms, dir) {
  const quarter = (t) => Math.floor(elong(t) / 90), start = quarter(ms)
  let a = ms, b = ms
  while (quarter(b) === start) { a = b; b += dir * DAY / 4 }
  while (Math.abs(b - a) > 6e4) { const m = (a + b) / 2; if (quarter(m) === start) a = m; else b = m }
  return { at: b, name: ['Nymåne', 'Halvmåne', 'Fullmåne', 'Halvmåne'][dir > 0 ? (start + 1) % 4 : start] }
}
