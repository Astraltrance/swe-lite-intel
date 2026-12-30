// Solens läge enligt NOAA:s formler (Meeus, förenklad). Fel högst ett par minuter i Sverige.
import { fromLocal } from './clock.js'

const rad = Math.PI / 180, sin = (x) => Math.sin(x * rad), cos = (x) => Math.cos(x * rad)
const mod = (x, n) => ((x % n) + n) % n
const HORIZON = -0.833 // solskivans överkant syns, med normal ljusbrytning

/** Solens deklination i grader och tidsekvationen i minuter. */
function position(ms) {
  const t = (ms / 864e5 + 2440587.5 - 2451545) / 36525
  const L = mod(280.46646 + t * (36000.76983 + 0.0003032 * t), 360), M = 357.52911 + t * (35999.05029 - 0.0001537 * t)
  const e = 0.016708634 - t * 0.000042037
  const center = sin(M) * (1.914602 - 0.004817 * t) + sin(2 * M) * 0.019993 + sin(3 * M) * 0.000289
  const node = 125.04 - 1934.136 * t, lon = L + center - 0.00569 - 0.00478 * sin(node)
  const tilt = 23.439291 - 0.0130042 * t + 0.00256 * cos(node), y = Math.tan(tilt / 2 * rad) ** 2
  const equation = 4 / rad * (y * sin(2 * L) - 2 * e * sin(M) + 4 * e * y * sin(M) * cos(2 * L) - y * y / 2 * sin(4 * L) - 1.25 * e * e * sin(2 * M))
  return { decl: Math.asin(sin(tilt) * sin(lon)) / rad, equation }
}

function azimuthAt(ms, lat, lon) {
  const { decl, equation } = position(ms)
  const hour = mod(mod(ms / 6e4, 1440) + equation + 4 * lon, 1440) / 4 - 180
  return mod(Math.atan2(sin(hour), cos(hour) * sin(lat) - Math.tan(decl * rad) * cos(lat)) / rad + 180, 360)
}

/** Riktning till solen vid svensk tid, 0° är norr och 90° öster. */
export const sunAzimuth = (localIso, lat, lon) => azimuthAt(fromLocal(localIso), lat, lon)

/**
 * Solens dygn på en plats. Tider är minuter efter svensk midnatt och kan passera 1440 vid sen solnedgång.
 * `bands` är [nautisk, borgerlig, dag] som [från, till], eller null när solen aldrig når så högt.
 */
export function sunDay(day, lat, lon) {
  const midnight = fromLocal(day + 'T00:00'), wall = (ms) => {
    // Klockslag på väggen, även dygn när klockan ställs om
    const noonShift = fromLocal(day + 'T12:00') - midnight - 432e5
    return (ms - midnight - noonShift) / 6e4
  }
  let noon = Date.parse(day + 'T12:00Z') - lon * 24e4
  for (let i = 0; i < 2; i++) noon = Date.parse(day + 'T12:00Z') - (lon * 4 + position(noon).equation) * 6e4
  // Halva dygnsbågen i minuter: 0 under horisonten hela dygnet, 720 över den hela dygnet
  const half = (ms, height) => {
    const { decl } = position(ms), c = (sin(height) - sin(lat) * sin(decl)) / (cos(lat) * cos(decl))
    return c >= 1 ? 0 : c <= -1 ? 720 : Math.acos(c) / rad * 4
  }
  const cross = (height, side) => {
    let ms = noon
    for (let i = 0; i < 4; i++) {
      const h = half(ms, height)
      if (h === 0 || h === 720) return h
      ms = Date.parse(day + 'T12:00Z') - (lon * 4 + position(ms).equation) * 6e4 + side * h * 6e4
    }
    return { ms }
  }
  const band = (height) => {
    const a = cross(height, -1), b = cross(height, 1), n = wall(noon)
    if (a === 0 || b === 0) return null
    return a === 720 || b === 720 ? [n - 720, n + 720] : [wall(a.ms), wall(b.ms)]
  }
  const rise = cross(HORIZON, -1), set = cross(HORIZON, 1), bands = [-12, -6, HORIZON].map(band)
  if (!rise.ms || !set.ms) return { rise: null, set: null, up: null, down: null, daylight: rise === 720 || set === 720 ? 24 : 0, bands }
  return { rise: wall(rise.ms), set: wall(set.ms), up: azimuthAt(rise.ms, lat, lon), down: azimuthAt(set.ms, lat, lon), daylight: (set.ms - rise.ms) / 36e5, bands }
}
