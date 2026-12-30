import { clock, date, time, dayMonth } from './clock.js'
import { sunDay } from './sun.js'
import { rows } from './select.js'
import { readCommon, readPlace } from './check.js'
import { GROUP_ICONS, ROW_ICONS } from './icons.js'

const COLUMNS = [['weather', 'air'], ['sun', 'sky', 'energy'], ['economy', 'space', 'safety']]
const SHORT = { weather: 'Väder', air: 'Luft', sun: 'Solen', sky: 'Måne', energy: 'El', economy: 'Ekonomi', space: 'Rymd', safety: 'Säkerhet' }
const THEMES = [['', 'Blå timmen'], ['varsel', 'Varsel'], ['block', 'Tunnelbana'], ['mansken', 'Månsken']]
const MODES = [['dark', 'Mörkt'], ['light', 'Ljust']]
const REFRESH = 10 * 60e3, RETRY = 60e3, TIMEOUT = 15e3, OLD = 3 * 36e5, AHEAD = 10 * 60e3, HITS = 12

const $ = (selector) => document.querySelector(selector)
function el(tag, props = {}, ...children) {
  const node = document.createElement(tag)
  for (const [key, value] of Object.entries(props)) key in node ? node[key] = value : node.setAttribute(key, value)
  node.append(...children)
  return node
}
function svg(attributes, ...paths) {
  const make = (tag, all) => { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(all)) n.setAttribute(k, v); return n }
  const node = make('svg', { 'aria-hidden': 'true', fill: 'none', ...attributes })
  node.append(...paths.map((p) => make('path', p)))
  return node
}
const icon = (d, size, width, name = '') => svg({ class: name, width: size, height: size, viewBox: '0 0 24 24', stroke: 'currentColor', 'stroke-width': width }, { d })
const text = (node, value) => { if (node.textContent !== value) node.textContent = value }

// Lagringen kan vara spärrad eller innehålla vad som helst. Allt som läses kontrolleras.
const store = {
  read(key) { try { return localStorage.getItem('swe-lite-' + key) } catch { return null } },
  write(key, value) { try { value === null ? localStorage.removeItem('swe-lite-' + key) : localStorage.setItem('swe-lite-' + key, value) } catch { /* valet gäller tills sidan stängs */ } }
}
function savedShut() {
  try { const list = JSON.parse(store.read('shut')); return new Set(Array.isArray(list) ? list.filter((id) => Object.hasOwn(SHORT, id)) : []) } catch { return new Set() }
}

const [places, rateDates] = await Promise.all(['places.json', 'rate-dates.json'].map(async (file) => {
  const reply = await fetch(file)
  if (!reply.ok) throw new Error(file)
  return reply.json()
})).catch((error) => { text($('.status'), 'Sidan kunde inte laddas. Kontrollera anslutningen och ladda om.'); throw error })

const home = places.find((p) => p.kommun === 'Stockholm')
const start = places.find((p) => p.id === store.read('place')) ?? home
/** Eget elområde sparas ihop med orten, så att det aldrig följer med till en annan ort. */
const savedArea = (place) => { const [id, area] = (store.read('area') ?? '').split(':'); return id === place.id && /^[1-4]$/.test(area) ? Number(area) : null }
const state = {
  place: start, area: savedArea(start),
  onlyNext: store.read('next') === '1', shut: savedShut(), open: '',
  common: null, data: null, loaded: false, failed: false, retry: false, fetched: 0
}

// ── Data ────────────────────────────────────────────────────────────────

/** Null om filen saknas. Alla andra fel kastas, så att det som redan visas får stå kvar. */
async function load(file) {
  const reply = await fetch('data/' + file, { cache: 'no-cache', signal: AbortSignal.timeout(TIMEOUT) })
  if (reply.status === 404) return null
  if (!reply.ok) throw new Error('Servern svarade ' + reply.status)
  if (reply.headers.has('X-Saved')) state.retry = true // sparad version, försök igen snart
  const value = await reply.json()
  if (value?.schema !== 1) throw new Error('Okänt format')
  return value
}

/** De två filerna visas var för sig, så att den ena aldrig väntar på den andra. */
async function refresh() {
  const { id } = state.place
  state.fetched = Date.now()
  state.retry = false
  await Promise.all([
    load('common.json').then((value) => { if (value) state.common = readCommon(value) }).catch(() => { state.retry = true }).then(() => {
      state.failed = !state.common?.generated
      paint()
    }),
    load(`place/${id}.json`).then((value) => { if (state.place.id === id) state.data = readPlace(value, id) }).catch(() => { state.retry = true }).then(() => {
      if (state.place.id !== id) return // ett sent svar för en annan ort kastas
      state.loaded = true
      paint()
    })])
}

function setPlace(place) {
  if (place.id !== state.place.id) Object.assign(state, { place, data: null, area: null, loaded: false })
  store.write('place', place.id)
  if (state.area === null) store.write('area', null)
  paint()
  refresh()
}

// ── Tabellerna byggs en gång. Sedan ändras bara texterna, så att fokus aldrig tappas. ──

const view = {}

function buildRow(row, group) {
  const line = (dotted) => dotted ? svg({ class: 'tr', viewBox: '0 0 100 18', preserveAspectRatio: 'none' }, { class: 'ln' }, { class: 'dot' })
    : svg({ class: 'tr', viewBox: '0 0 100 18', preserveAspectRatio: 'none' }, { class: 'ln' }, { class: 'ring' }, { class: 'hole' })
  const cell = (name) => { const v = el('span', { className: 'v' }), s = el('span', { className: 's' }); return { v, s, td: el('td', { className: name }, v, s) } }
  const name = el('span', { className: 'nm' }), unit = el('span', { className: 's' }), label = document.createTextNode('')
  name.append(label, unit)
  const button = el('button', { type: 'button', className: 'rowbtn', 'aria-expanded': 'false', 'aria-controls': 'det-' + group }, icon(ROW_ICONS[row.icon], 22, 1.5, 'ic'), name)
  button.addEventListener('click', () => { state.open = state.open === row.id ? '' : row.id; paint() })
  const [p, n, x] = ['p', 'n', 'x'].map(cell), lines = row.word ? null : [line(true), line(false), line(true)]
  if (lines) [p, n, x].forEach((c, i) => c.td.append(lines[i]))
  const tr = el('tr', { 'data-row': row.id }, el('th', { scope: 'row', className: 'm' }, button), p.td, n.td, x.td)
  return { tr, label, unit, button, cells: [p, n, x], lines }
}

function buildGroup(group) {
  const { id } = group, title = el('span'), arrow = icon('', 22, 1.75, 'ar')
  const button = el('button', { type: 'button' }, el('span', { className: 'gt' }, icon(GROUP_ICONS[id], 24, 1.75, 'gi'), title), arrow)
  const head = el('tr', {}, ...[['m', 'Mätvärde'], ['p', 'Föregående'], ['n', 'Nu'], ['x', 'Nästa']].map(([c, t]) => el('th', { scope: 'col', className: c }, t)))
  const lines = Object.fromEntries(group.rows.map((r) => [r.id, buildRow(r, id)]))
  const table = el('table', { className: 't' }, el('thead', {}, head), el('tbody', {}, ...Object.values(lines).map((r) => r.tr)))
  const detail = { name: el('strong'), info: el('p'), source: el('p', { className: 'mut' }) }
  const det = el('div', { className: 'det', id: 'det-' + id, hidden: true }, detail.name, detail.info, detail.source)
  const split = el('p', { className: 'split', hidden: true }), body = el('div', { id: 'body-' + id }, table, det, ...(id === 'energy' ? [split] : []))
  button.setAttribute('aria-controls', body.id)
  const section = el('section', { className: 'grp', 'data-group': id }, el('h2', {}, button), body)
  const jump = el('button', { type: 'button' }, el('span', { className: 'stop', 'aria-hidden': 'true' }, icon(GROUP_ICONS[id], 24, 1.75)), el('span', {}, SHORT[id]))
  button.addEventListener('click', () => fold(id, !state.shut.has(id)))
  jump.addEventListener('click', () => { fold(id, false); section.scrollIntoView({ block: 'start' }); button.focus({ preventScroll: true }) })
  return { section, title, button, arrow: arrow.firstChild, body, lines, det, detail, split, jump }
}

function fold(id, shut) {
  shut ? state.shut.add(id) : state.shut.delete(id)
  store.write('shut', JSON.stringify([...state.shut]))
  paint()
}

/** Linjen går ett steg upp, ned eller rakt fram. Den visar riktning, inte storlek. */
function course([a, b]) {
  if (a === null && b === null) return null
  const levels = [0, -(a ?? 0), -(a ?? 0) - (b ?? 0)], middle = (Math.max(...levels) + Math.min(...levels)) / 2
  const [p, n, x] = levels.map((v) => 9 + (v - middle) * 5.5), left = (p + n) / 2, right = (n + x) / 2, dot = (y) => `M50 ${y}h.01`
  return [a === null ? ['', ''] : [`M50 ${p}L100 ${left}`, dot(p)],
    [(a === null ? `M50 ${n}` : `M0 ${left}L50 ${n}`) + (b === null ? '' : `L100 ${right}`), dot(n), dot(n)],
    b === null ? ['', ''] : [`M0 ${right}L50 ${x}`, dot(x)]]
}

function paintRow(line, row) {
  const has = row.next.text !== '–', path = line.lines && course(row.trend)
  line.tr.hidden = state.onlyNext && !has
  line.tr.className = (path ? 'course' : 'plain') + (row.stale ? ' old' : '')
  line.label.data = row.name
  text(line.unit, row.unit)
  line.button.setAttribute('aria-expanded', String(state.open === row.id))
  for (const [i, part] of [row.prev, row.now, row.next].entries()) {
    const { v, s } = line.cells[i]
    v.className = row.word ? i === 1 && part.text.length > 7 ? 'v w long' : 'v w' : 'v'
    text(v, part.text)
    text(s, part.label)
    line.lines?.[i].toggleAttribute('hidden', !path)
    if (path) [...line.lines[i].children].forEach((p, k) => p.setAttribute('d', path[i][k]))
  }
  return !line.tr.hidden
}

function paintGroup(group) {
  const g = view[group.id], open = !state.shut.has(group.id)
  const visible = group.rows.map((r) => paintRow(g.lines[r.id], r)).some(Boolean)
  g.section.hidden = g.jump.hidden = !visible
  text(g.title, group.title)
  g.button.setAttribute('aria-expanded', String(open))
  g.arrow.setAttribute('d', open ? 'M6 15l6-6 6 6' : 'M6 9l6 6 6-6')
  g.body.hidden = !open
  const row = group.rows.find((r) => r.id === state.open && !g.lines[r.id].tr.hidden)
  g.det.hidden = !row
  if (row) {
    text(g.detail.name, row.name)
    text(g.detail.info, (row.stale ? 'Värdet är äldre än det borde vara, eftersom källan inte har svarat. ' : '') + row.info)
    text(g.detail.source, 'Källa: ' + row.source)
  }
  if (group.id === 'energy') {
    g.split.hidden = !state.place.split || state.area !== null
    text(g.split, `En gräns mellan två elområden går genom eller nära ${state.place.kommun} kommun. Kontrollera elområdet på din elräkning och ändra det under Ort om det behövs.`)
  }
}

// ── Överdelen ───────────────────────────────────────────────────────────

const two = (n) => String(n).padStart(2, '0')

function paintSun(now) {
  const { lat, lon } = state.place, day = sunDay(date(now), lat, lon), [h, m] = time(now).split(':').map(Number), at = h * 60 + m
  // Fält som passerar midnatt ritas även på andra sidan av skalan
  const path = (band) => band ? [-1440, 0, 1440].map((s) => [Math.max(0, Math.round(band[0] + s)), Math.min(1440, Math.round(band[1] + s))]).filter(([a, b]) => a < b).map(([a, b]) => `M${a} 10H${b}`).join('') : ''
  day.bands.forEach((band, i) => document.querySelectorAll(`.head .a${i + 1}`).forEach((p) => p.setAttribute('d', path(band))))
  for (const name of ['.at0', '.at']) $(name).setAttribute('d', `M${at} 0V20`)
  $('.under').style.setProperty('--at', (at / 14.4).toFixed(2) + '%')
  $('.hours').replaceChildren(...[0, 6, 12, 18, 24].filter((x) => x === 0 ? at > 160 : x === 24 ? at < 1280 : Math.abs(at - x * 60) > 80).map((x) => {
    const mark = el('span', { className: x === 0 ? 'h h0' : x === 24 ? 'h h24' : 'h' }, two(x))
    mark.style.left = x / 24 * 100 + '%'
    return mark
  }))
  const hm = (v) => { const t = Math.floor(v) % 1440; return two(Math.floor(t / 60)) + ':' + two(t % 60) }
  text($('.sunfact'), day.rise === null ? day.daylight ? 'Solen är uppe hela dygnet' : 'Solen går inte upp i dag' : `Soluppgång ${hm(day.rise)}, solnedgång ${hm(day.set)}`)
}

function paintStatus(now) {
  const made = Date.parse(state.common?.generated ?? '')
  const age = Number.isFinite(made) && `${now - made > OLD ? 'Äldre data, hämtad' : 'Data hämtad'} ${dayMonth(made)} ${time(made)}`
  text($('.status'), !state.loaded ? 'Hämtar värden för ' + state.place.name : state.broken ? 'Några värden kunde inte visas. Ladda om sidan.'
    : age ? made - now > AHEAD ? age + '. Går klockan på enheten rätt?' : age : state.failed ? 'Data kunde inte hämtas. Nytt försök görs automatiskt.' : 'Hämtar data')
  const gone = state.loaded ? [!state.data?.weather && 'väder', !state.data?.air && 'luft', state.common && !state.common.power?.areas[state.area ?? state.place.se] && 'elpris'].filter(Boolean) : []
  const names = gone.length > 1 ? gone.slice(0, -1).join(', ') + ' och ' + gone.at(-1) : gone.join('')
  $('.missing').hidden = !gone.length
  text($('.missing'), `${names.charAt(0).toUpperCase() + names.slice(1)} saknas för ${state.place.name} just nu. Övriga värden visas som vanligt.`)
}

/** Grupper som filtret har dolt räknas inte. */
const allShut = () => Object.keys(SHORT).every((id) => state.shut.has(id) || view[id].section.hidden)

function paint() {
  const focused = document.activeElement, now = Date.now(), area = state.area ?? state.place.se
  let groups
  const input = { common: state.common, place: state.place, data: state.data, area, rateDates, now }
  state.broken = false
  try { groups = rows(input) } catch { state.broken = true; groups = rows({ ...input, common: null, data: null }) } // hellre streck än en tom sida
  if (!view.weather) {
    for (const group of groups) view[group.id] = buildGroup(group)
    document.querySelectorAll('.col').forEach((col, i) => col.prepend(...COLUMNS[i].map((id) => view[id].section)))
    $('.navin').replaceChildren(...groups.map((g) => view[g.id].jump))
    for (const part of ['main', 'footer']) $(part).hidden = false
  }
  groups.forEach(paintGroup)
  if (focused?.closest('[hidden]')) { // raden med fokus doldes: gå till gruppens rubrik
    const heading = view[focused.closest('.grp')?.dataset.group]
    ;(heading && !heading.section.hidden ? heading.button : $('#only-next')).focus()
  }
  paintSun(now)
  paintStatus(now)
  text($('.place span'), 'Ort: ' + state.place.name)
  $('#se').value = String(area)
  $('#only-next').setAttribute('aria-pressed', String(state.onlyNext))
  $('#only-next .tick').setAttribute('d', state.onlyNext ? 'M7 12l4 4 6.5-8' : '')
  text($('#toggle-all'), allShut() ? 'Visa alla' : 'Fäll ihop alla')
}

// ── Paneler ─────────────────────────────────────────────────────────────

const panels = [[$('.place'), $('#choose')], [$('#open-settings'), $('#settings')]]
function show(panel) {
  for (const [button, section] of panels) {
    section.hidden = section !== panel
    button.setAttribute('aria-expanded', String(section === panel))
  }
}
for (const [button, section] of panels) {
  button.addEventListener('click', () => {
    show(section.hidden ? section : null)
    if (section.id === 'choose' && !section.hidden) { $('#ort').value = ''; paintHits(); $('#ort').focus() }
  })
  for (const part of [button, section]) part.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !section.hidden) { show(null); button.focus() } })
}

const plain = (s) => s.normalize('NFC').toLocaleLowerCase('sv').replace(/[\s-]+/g, ' ').trim().replace(/ kom\w*$/, '')
const bare = (s) => plain(s).normalize('NFD').replace(/\p{M}/gu, '')
function matches(query, simplify) {
  const q = simplify(query), rank = (p) => { const names = [simplify(p.name), simplify(p.kommun)]; return names.some((n) => n === q) ? 0 : names.some((n) => n.startsWith(q)) ? 1 : names.some((n) => n.includes(q)) ? 2 : 3 }
  return places.map((p) => [rank(p), p]).filter(([r]) => r < 3).sort((a, b) => a[0] - b[0] || a[1].name.localeCompare(b[1].name, 'sv')).map(([, p]) => p)
}
function search(query) {
  if (!plain(query)) return [state.place, ...places.filter((p) => p !== state.place && ['Stockholm', 'Göteborg', 'Malmö', 'Uppsala', 'Umeå', 'Luleå'].includes(p.kommun))]
  // Först som det skrevs, sedan utan genitiv-s, sist utan prickar och ringar
  const tries = [[query, plain], [plain(query).replace(/s$/, ''), plain], [query, bare], [plain(query).replace(/s$/, ''), bare]]
  for (const [text, simplify] of tries) { const found = simplify(text) ? matches(text, simplify) : []; if (found.length) return found }
  return []
}
function pick(place) { show(null); $('.place').focus(); setPlace(place) }
function paintHits() {
  const query = $('#ort').value, found = search(query)
  $('#choose .hits').replaceChildren(...found.slice(0, HITS).map((p) => {
    const button = el('button', { type: 'button', className: 'b', 'aria-pressed': String(p === state.place) }, p.name + ' ', el('span', { className: 'area' }, p.kommun === p.name ? 'SE' + p.se : `${p.kommun}, SE${p.se}`))
    button.addEventListener('click', () => pick(p))
    return button
  }))
  text($('.found'), !query.trim() ? 'Skriv namnet på en ort eller kommun. Alla 290 kommuners centralorter finns med.' : !found.length ? 'Ingen ort matchar. Prova namnet på kommunen.' : found.length > HITS ? `Visar ${HITS} av ${found.length}. Skriv mer för att hitta rätt.` : '')
}
$('#ort').addEventListener('input', paintHits)
$('#ort').addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.value.trim()) { const [first] = search(e.target.value); if (first) { e.preventDefault(); pick(first) } } })
$('#se').addEventListener('change', (e) => { state.area = Number(e.target.value); store.write('area', `${state.place.id}:${state.area}`); paint() })

function paintTheme() {
  const [mode, palette = ''] = document.documentElement.className.split(' ')
  const change = (m, p) => { const value = `${m} ${p}`.trim(); document.documentElement.className = value; store.write('theme', value); paintTheme() }
  const reuse = (box, items, make, on, act) => {
    if (!box.children.length) box.append(...items.map(([key, label]) => { const b = make(key, label); b.addEventListener('click', () => act(key)); return b }))
    items.forEach(([key], i) => box.children[i].setAttribute('aria-pressed', String(on === key)))
  }
  const current = () => document.documentElement.className.split(' ')
  reuse($('.modes'), MODES, (_, label) => el('button', { type: 'button', className: 'b' }, label), mode, (key) => change(key, current()[1] ?? ''))
  reuse($('.themes'), THEMES, (_, label) => el('button', { type: 'button', className: 'b' }, el('span', { 'aria-hidden': 'true' }, ...['w1', 'w2', 'w3', 'w4'].map((c) => el('i', { className: c }))), el('span', {}, label)), palette, (key) => change(current()[0], key))
  THEMES.forEach(([key], i) => { $('.themes').children[i].firstChild.className = `sw ${mode} ${key}`.trim() })
  $('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()
}

$('#only-next').addEventListener('click', () => { state.onlyNext = !state.onlyNext; store.write('next', state.onlyNext ? '1' : null); paint() })
$('#toggle-all').addEventListener('click', () => {
  state.shut = new Set(allShut() ? [] : Object.keys(SHORT))
  store.write('shut', JSON.stringify([...state.shut]))
  paint()
})
$('.top').addEventListener('click', () => { scrollTo(0, 0); $('.place').focus({ preventScroll: true }) })

// ── Start ───────────────────────────────────────────────────────────────

let minute = ''
function tick() {
  const now = clock(Date.now())
  text($('time'), now)
  if (now.slice(0, 16) !== minute) { minute = now.slice(0, 16); paint() }
  if (Date.now() - state.fetched > (state.retry ? RETRY : REFRESH) && !document.hidden) refresh()
}
paintTheme()
tick()
refresh()
setInterval(tick, 1000)
document.addEventListener('visibilitychange', () => { if (!document.hidden) tick() })
addEventListener('online', refresh)
if ('serviceWorker' in navigator) {
  // Vid första besöket hämtades värdena innan offlinestödet var igång. Hämta igen så att de sparas.
  navigator.serviceWorker.addEventListener('controllerchange', refresh)
  const url = window.trustedTypes ? trustedTypes.createPolicy('swe-lite', { createScriptURL: () => 'sw.js' }).createScriptURL('') : 'sw.js'
  navigator.serviceWorker.register(url).catch(() => { /* sidan fungerar utan offlinestöd */ })
}
