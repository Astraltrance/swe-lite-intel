import { test, expect } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { fixture } from './fixture.mjs'

const NOW = '2026-12-29T12:10:00+01:00'
const places = JSON.parse(readFileSync('site/places.json', 'utf-8'))
const temp = (kommun) => (places.findIndex((p) => p.kommun === kommun) / 10).toFixed(1).replace('.', ',')
const cell = (page, id, col = 'n') => page.locator(`tr[data-row="${id}"] .${col} .v`)
const placeButton = (page) => page.locator('.place')

// Testdatan har fasta datum. Utan fast klocka slutar testerna fungera när datumen har passerat.
test.beforeEach(({ page }) => page.clock.setFixedTime(new Date(NOW)))

async function open(page, { now = NOW, storage = {} } = {}) {
  const problems = []
  page.on('pageerror', (e) => problems.push('fel: ' + e.message))
  page.on('console', (m) => { if (m.type() === 'error' && !/status of 404/.test(m.text())) problems.push('konsol: ' + m.text()) })
  page.on('request', (r) => { if (!r.url().startsWith('http://127.0.0.1:4173/swe-lite-intel/')) problems.push('anrop: ' + r.url()) })
  await page.clock.install({ time: new Date(now) })
  await page.addInitScript((s) => { if (!sessionStorage.x) { sessionStorage.x = 1; for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v) } }, storage)
  await page.goto('')
  await expect(page.locator('.status')).toContainText('hämtad ')
  return problems
}
async function choose(page, query, name = query) {
  await placeButton(page).click()
  await page.getByLabel('Sök ort').fill(query)
  await page.locator('.hits button', { hasText: name }).first().click()
}

test('startar med Stockholm, utan fel och utan anrop till andra adresser', async ({ page }) => {
  const problems = await open(page)
  await expect(placeButton(page)).toHaveText('Ort: Stockholm')
  await expect(cell(page, 'temp')).toHaveText(temp('Stockholm'))
  await expect(page.locator('time')).toHaveText(/^2026-12-29 12:10:\d\d$/)
  await expect(page.locator('tbody tr')).toHaveCount(37)
  await page.clock.runFor(15 * 60e3)
  expect(problems).toEqual([])
})

test('innehållspolicyn stoppar inline-skript och främmande adresser', async ({ page }) => {
  await open(page)
  const policy = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')
  expect(policy).toBe("default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'none'; require-trusted-types-for 'script'; trusted-types swe-lite")
  expect(await page.evaluate(() => fetch('https://example.org/').then(() => 'släpptes igenom', () => 'stoppad'))).toBe('stoppad')
})

test('varje rad och grupp har en ikon som är dold för skärmläsare', async ({ page }) => {
  await open(page)
  const paths = await page.locator('tbody .ic path, .gi path, .stop path').evaluateAll((all) => all.map((p) => [p.getAttribute('d').length > 8, p.closest('[aria-hidden=true]') !== null]))
  expect(paths).toHaveLength(37 + 8 + 8)
  expect(paths.every(([a, b]) => a && b)).toBe(true)
})

test('sök Värmdö och Gustavsberg ger samma ort', async ({ page }) => {
  await open(page)
  await choose(page, 'värmdö', 'Gustavsberg')
  await expect(placeButton(page)).toHaveText('Ort: Gustavsberg')
  await choose(page, 'gustavsb', 'Gustavsberg')
  await expect(cell(page, 'temp')).toHaveText(temp('Värmdö'))
  await placeButton(page).click()
  await page.getByLabel('Sök ort').fill('<b>finns inte')
  await expect(page.getByText('Ingen ort matchar')).toBeVisible()
})

test('ortsbyte ändrar väder, sol och elområde', async ({ page }) => {
  await open(page)
  const before = await cell(page, 'sunrise').textContent()
  await choose(page, 'Malmö')
  await expect(cell(page, 'temp')).toHaveText(temp('Malmö'))
  expect(await cell(page, 'sunrise').textContent()).not.toBe(before)
  await expect(page.locator('tr[data-row="power"] .nm')).toContainText('SE4')
  await expect(cell(page, 'power')).toHaveText('0,548')
  await expect(page.locator('h2').first()).toHaveText('Väder i Malmö')
  await expect(placeButton(page)).toBeFocused()
  await page.reload()
  await expect(placeButton(page)).toHaveText('Ort: Malmö')
  await expect(cell(page, 'temp')).toHaveText(temp('Malmö'))
})

test('eget elområde sparas tills orten byts', async ({ page }) => {
  await open(page)
  await placeButton(page).click()
  await page.getByLabel('Elområde', { exact: true }).selectOption('4')
  await expect(cell(page, 'power')).toHaveText('0,548')
  await page.reload()
  await expect(cell(page, 'power')).toHaveText('0,548')
  await choose(page, 'Uppsala')
  await expect(cell(page, 'power')).toHaveText('0,448')
})

test('delad kommun ber användaren kontrollera elräkningen', async ({ page }) => {
  await open(page)
  await expect(page.locator('.split')).toBeHidden()
  await choose(page, 'Gislaved')
  await expect(page.locator('.split')).toContainText('elräkning')
  await placeButton(page).click()
  await page.getByLabel('Elområde', { exact: true }).selectOption('4')
  await expect(page.locator('.split')).toBeHidden()
})

test('sent svar skriver inte över vald ort', async ({ page }) => {
  await open(page)
  let release
  const gate = new Promise((done) => { release = done })
  const id = places.find((p) => p.kommun === 'Kiruna').id
  await page.route(`**/data/place/${id}.json`, async (route) => { await gate; await route.continue() })
  await choose(page, 'Kiruna')
  await expect(cell(page, 'temp')).toHaveText('–') // aldrig den förra ortens värden
  await choose(page, 'Malmö')
  await expect(cell(page, 'temp')).toHaveText(temp('Malmö'))
  const late = page.waitForResponse(`**/data/place/${id}.json`)
  release()
  await late
  await page.clock.runFor(2000)
  await expect(cell(page, 'temp')).toHaveText(temp('Malmö'))
})

test('fil med fel ort visas aldrig', async ({ page }) => {
  await page.route('**/data/place/*.json', (route) => route.fulfill({ json: { ...fixture().data, id: '1280' } }))
  await open(page)
  await expect(cell(page, 'temp')).toHaveText('–')
  await expect(page.locator('.missing')).toContainText('Stockholm')
})

test('tillfälligt serverfel tar inte bort värden som redan visas', async ({ page }) => {
  await open(page)
  await page.route('**/data/**', (route) => route.fulfill({ status: 503, body: 'x' }))
  const tried = page.waitForResponse('**/data/place/*.json')
  await page.clock.runFor(11 * 60e3)
  await tried
  await page.clock.runFor(2000)
  await expect(cell(page, 'temp')).toHaveText(temp('Stockholm'))
  await expect(cell(page, 'petrol')).toHaveText('18,34')
  await expect(page.locator('.missing')).toBeHidden()
})

test('nytt försök en minut efter ett fel, och genast när nätet är tillbaka', async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) })
  await page.route('**/data/**', (route) => route.abort())
  await page.goto('')
  await expect(page.locator('.status')).toContainText('kunde inte hämtas')
  await page.unrouteAll()
  await page.clock.runFor(62e3)
  await expect(cell(page, 'temp')).toHaveText(temp('Stockholm'))
  await page.route('**/data/**', (route) => route.abort())
  await page.reload()
  await expect(page.locator('.status')).toContainText('kunde inte hämtas')
  await page.unrouteAll()
  await page.evaluate(() => dispatchEvent(new Event('online')))
  await expect(cell(page, 'temp')).toHaveText(temp('Stockholm'))
})

test('eget elområde från en annan flik följer inte med till fel ort', async ({ page, context }) => {
  await open(page)
  const other = await context.newPage()
  await open(other)
  await choose(other, 'Malmö')
  await placeButton(page).click()
  await page.getByLabel('Elområde', { exact: true }).selectOption('1')
  await other.reload()
  await expect(placeButton(other)).toHaveText('Ort: Malmö')
  await expect(other.locator('tr[data-row="power"] .nm')).toContainText('SE4')
})

test('vanliga sätt att skriva en ort hittar rätt', async ({ page }) => {
  await open(page)
  await placeButton(page).click()
  for (const [query, name] of [['Malmö kommun', 'Malmö'], ['Göteborgs', 'Göteborg'], ['goteborg', 'Göteborg'], ['Upplands-Väsby', 'Upplands Väsby'], ['upplands  väsby', 'Upplands Väsby'], ['Dals ed', 'Dals-Ed'], ['Malmo\u0308', 'Malmö'], [' ÅRE ', 'Åre'], ['Borås', 'Borås'], ['Mönsterås', 'Mönsterås']]) {
    await page.getByLabel('Sök ort').fill(query)
    await expect(page.locator('#choose .hits button').first(), query).toContainText(name)
  }
})

test('Escape stänger inställningarna direkt efter att de öppnats', async ({ page }) => {
  await open(page)
  const button = page.getByRole('button', { name: 'Inställningar' })
  await button.press('Enter')
  await expect(page.locator('#settings')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#settings')).toBeHidden()
  await expect(button).toBeFocused()
})

test('fokus finns kvar när en rad döljs vid midnatt', async ({ page }) => {
  await open(page, { now: '2026-12-29T23:59:30+01:00', storage: { 'swe-lite-next': '1' } })
  await page.locator('tr[data-row="powermax"] button').focus()
  await page.clock.runFor(60e3)
  await expect(page.locator('tr[data-row="powermax"]')).toBeHidden()
  await expect(page.locator('[data-group=energy] h2 button')).toBeFocused()
})

test('knappen för alla grupper räknar bara synliga grupper', async ({ page }) => {
  await open(page, { storage: { 'swe-lite-next': '1', 'swe-lite-shut': '["weather","air","sun","sky","energy"]' } })
  for (const h of await page.locator('h2 button[aria-expanded=true]:visible').all()) await h.click()
  await expect(page.locator('#toggle-all')).toHaveText('Visa alla')
})

test('bakåt med tabb döljs inte bakom knappraden', async ({ page }) => {
  await open(page)
  await page.locator('tr[data-row="vulns"] button').focus()
  const covered = []
  for (let i = 0; i < 45; i++) {
    await page.keyboard.press('Shift+Tab')
    const hit = await page.evaluate(() => { const e = document.activeElement, bar = document.querySelector('.nav'); return e.closest('main') && e.getBoundingClientRect().top < bar.getBoundingClientRect().bottom - 1 ? e.textContent : null })
    if (hit) covered.push(hit)
  }
  expect(covered).toEqual([])
})

test('knapparna flyttar sig inte när data kommer', async ({ page }) => {
  let release
  const gate = new Promise((done) => { release = done })
  await page.route('**/data/**', async (route) => { await gate; await route.continue() })
  await page.clock.install({ time: new Date(NOW) })
  await page.goto('')
  await expect(cell(page, 'sunrise')).toHaveText('08:44')
  const before = await placeButton(page).boundingBox()
  release()
  await expect(page.locator('.status')).toContainText('Data hämtad')
  expect(await placeButton(page).boundingBox()).toEqual(before)
})

test('gemensamma värden väntar inte på ortens fil', async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) })
  await page.route('**/data/place/*.json', () => { /* svarar aldrig */ })
  await page.goto('')
  await expect(cell(page, 'petrol')).toHaveText('18,34')
  await expect(page.locator('.status')).toHaveText('Hämtar värden för Stockholm')
})

test('fel klocka på enheten sägs ut', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-28T12:10:00+01:00') })
  await page.goto('')
  await expect(page.locator('.status')).toHaveText('Data hämtad 29 dec 12:00. Går klockan på enheten rätt?')
})

test('om appen inte startar sägs det', async ({ page }) => {
  await page.clock.install({ time: new Date(NOW) })
  await page.route('**/select.js', (route) => route.fulfill({ body: 'export const annat = 1', contentType: 'text/javascript' }))
  await page.goto('')
  await page.clock.runFor(16e3)
  await expect(page.locator('.status')).toHaveText('Sidan kunde inte laddas. Kontrollera anslutningen och ladda om.')
})

test('det sägs vilken del som saknas', async ({ page }) => {
  await page.route('**/data/place/*.json', (route) => route.fulfill({ json: { ...fixture().data, id: '0180', weather: null } }))
  await page.route('**/data/common.json', (route) => { const { common } = fixture(); common.power = { checked: null, error: true, areas: null }; return route.fulfill({ json: common }) })
  await open(page)
  await expect(page.locator('.missing')).toHaveText('Väder och elpris saknas för Stockholm just nu. Övriga värden visas som vanligt.')
})

for (const [i, body] of ['', '{', '[]', '{"schema":1}', '{"schema":1,"id":"0180","weather":{"time":3},"air":7,"values":{"kp":4},"power":{"areas":{"3":5}}}'].entries()) {
  test(`trasig data stoppar inte sidan (${i + 1})`, async ({ page }) => {
    await page.route('**/data/**', (route) => route.fulfill({ body, contentType: 'application/json' }))
    await page.goto('')
    await expect(page.locator('.status')).toContainText('kunde inte hämtas') // svaren är behandlade
    await expect(page.locator('.missing')).toContainText('Väder')
    await expect(page.locator('tbody tr')).toHaveCount(37)
    await expect(cell(page, 'temp')).toHaveText('–')
    await expect(cell(page, 'kp')).toHaveText('–')
    await expect(cell(page, 'sunrise')).toHaveText(/\d\d:\d\d/)
  })
}

test('trasig eller blockerad lagring ger Stockholm', async ({ page }) => {
  await open(page, { storage: { 'swe-lite-place': '<img src=x>', 'swe-lite-area': '0180:9', 'swe-lite-theme': 'ljust hemligt', 'swe-lite-shut': '{"a":', 'swe-lite-next': 'x' } })
  await expect(placeButton(page)).toHaveText('Ort: Stockholm')
  await expect(page.locator('html')).toHaveClass('dark')
  await expect(page.locator('table:visible')).toHaveCount(8)
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { get() { throw new Error('spärrad') } }))
  await page.reload()
  await expect(cell(page, 'temp')).toHaveText(temp('Stockholm'))
  await choose(page, 'Malmö')
  await expect(cell(page, 'temp')).toHaveText(temp('Malmö'))
})

test('hopfällda grupper minns valet efter omladdning', async ({ page }) => {
  await open(page)
  const heading = page.getByRole('button', { name: 'Ekonomi' }).last()
  await heading.click()
  await expect(cell(page, 'eur')).toBeHidden()
  await page.reload()
  await expect(cell(page, 'eur')).toBeHidden()
  await expect(heading).toHaveAttribute('aria-expanded', 'false')
  await page.getByRole('button', { name: 'Fäll ihop alla' }).click()
  await expect(page.locator('table:visible')).toHaveCount(0)
  await page.getByRole('button', { name: 'Visa alla' }).click()
  await expect(page.locator('table:visible')).toHaveCount(8)
})

test('snabbknapp öppnar hopfälld grupp, visar rubriken under knappraden och flyttar fokus dit', async ({ page }) => {
  await open(page, { storage: { 'swe-lite-shut': '["space","okänd"]' } })
  await page.locator('.navin button', { hasText: 'Rymd' }).click()
  await expect(cell(page, 'kp')).toBeVisible()
  const heading = page.locator('[data-group=space] h2 button')
  await expect(heading).toBeFocused()
  const [nav, title] = [await page.locator('.nav').boundingBox(), await heading.boundingBox()]
  expect(title.y).toBeGreaterThanOrEqual(nav.y + nav.height - 1)
  expect(title.y).toBeLessThan(400)
  await page.getByRole('button', { name: 'Toppen' }).click()
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
  await expect(placeButton(page)).toBeFocused()
})

test('bara med nästa värde döljer rader, tomma grupper och deras snabbknappar', async ({ page }) => {
  await open(page)
  await page.getByRole('button', { name: 'Bara med nästa värde' }).click()
  await expect(page.locator('tr[data-row="eur"]')).toBeHidden()
  await expect(page.locator('tr[data-row="temp"]')).toBeVisible()
  await expect(page.locator('[data-group=safety]')).toBeHidden()
  await expect(page.locator('.navin button:visible')).toHaveCount(6)
  await page.reload()
  await expect(page.locator('[data-group=safety]')).toBeHidden()
})

test('rad visar förklaring och källa', async ({ page }) => {
  await open(page)
  await page.locator('tr[data-row="quakes"] button').click()
  await expect(page.locator('[data-group=space] .det')).toContainText('Källa: USGS')
  await expect(page.locator('tr[data-row="quakes"] button')).toHaveAttribute('aria-expanded', 'true')
  await page.locator('tr[data-row="quakes"] button').click()
  await expect(page.locator('[data-group=space] .det')).toBeHidden()
})

test('inställningarna byter läge och färgtema och minns valet', async ({ page }) => {
  await open(page)
  await expect(page.locator('html')).toHaveClass('dark')
  await page.getByRole('button', { name: 'Inställningar' }).click()
  await page.getByRole('button', { name: 'Ljust' }).click()
  await page.getByRole('button', { name: 'Tunnelbana' }).click()
  await expect(page.locator('html')).toHaveClass('light block')
  await page.reload()
  await expect(page.locator('html')).toHaveClass('light block')
  await page.getByRole('button', { name: 'Inställningar' }).click()
  await expect(page.getByRole('button', { name: 'Tunnelbana' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('button', { name: 'Blå timmen' }).click()
  await expect(page.locator('html')).toHaveClass('light')
})

test('solskalan följer orten och visar polarnatt', async ({ page }) => {
  await open(page)
  const sun = page.locator('.day .a3')
  await expect(sun).toHaveAttribute('d', /^M52\d 10H89\d/)
  await expect(page.locator('.sunfact')).toHaveText('Soluppgång 08:44, solnedgång 14:54')
  await choose(page, 'Kiruna')
  await expect(sun).toHaveAttribute('d', '')
  await expect(page.locator('.sunfact')).toHaveText('Solen går inte upp i dag')
  await expect(cell(page, 'sunrise')).toHaveText('–')
})

test('elpriset byter kvart utan omladdning', async ({ page }) => {
  await open(page)
  await expect(cell(page, 'power')).toHaveText('0,448')
  await page.clock.runFor(6 * 60e3)
  await expect(cell(page, 'power')).toHaveText('0,449')
})

test('trendlinjens riktning följer värdena', async ({ page }) => {
  await open(page)
  const line = await page.locator('tr[data-row="petrol"] .p .ln').getAttribute('d')
  const [, from, to] = line.match(/^M50 ([\d.]+)L100 ([\d.]+)$/).map(Number)
  expect(to).toBeLessThan(from) // uppåt på skärmen
  await expect(page.locator('tr[data-row="season"] .tr')).toHaveCount(0)
})

test('äldre värden märks', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-29T20:00:00+01:00') })
  await page.goto('')
  await expect(page.locator('.status')).toHaveText('Äldre data, hämtad 29 dec 12:00')
  await expect(page.locator('tr[data-row="temp"]')).toHaveClass(/old/)
  await expect(page.locator('tr[data-row="temp"] .n .s')).toHaveText('från 12:00')
  await expect(page.locator('tr[data-row="sunrise"]')).not.toHaveClass(/old/)
})

test('utan kontakt och utan sparad data sägs det tydligt', async ({ page }) => {
  await page.route('**/data/**', (route) => route.abort())
  await page.goto('')
  await expect(page.locator('.status')).toHaveText('Data kunde inte hämtas. Nytt försök görs automatiskt.')
})

test('tangentbord räcker för sökning och rader', async ({ page }) => {
  await open(page)
  await page.keyboard.press('Tab')
  await expect(placeButton(page)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByLabel('Sök ort')).toBeFocused()
  await page.keyboard.type('Luleå')
  await page.keyboard.press('Enter')
  await expect(placeButton(page)).toHaveText('Ort: Luleå')
  await expect(page.locator('#choose')).toBeHidden()
  await expect(placeButton(page)).toBeFocused()
  await placeButton(page).press('Enter')
  await page.keyboard.press('Escape')
  await expect(page.getByLabel('Sök ort')).toBeHidden()
  await expect(placeButton(page)).toBeFocused()
  await page.locator('tr[data-row="temp"] button').press('Enter')
  await expect(page.locator('[data-group=weather] .det')).toBeVisible()
})

for (const width of [320, 360, 768, 1280]) {
  test(`ingen sidledsrullning vid ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await open(page)
    for (const panel of [null, placeButton(page), page.getByRole('button', { name: 'Inställningar' })]) {
      await panel?.click()
      const wide = await page.evaluate(() => ({ page: document.documentElement.scrollWidth - innerWidth,
        cut: [...document.querySelectorAll('.app button, .app td, .app h2, .app p, .app label')].filter((e) => e.offsetParent && (e.getBoundingClientRect().right > innerWidth + 1 || e.scrollWidth > e.clientWidth + 2)).map((e) => e.textContent.slice(0, 40)) }))
      expect(wide.page).toBeLessThanOrEqual(0)
      expect(wide.cut).toEqual([])
    }
    const small = await page.locator('button:visible').evaluateAll((all) => all.filter((b) => b.getBoundingClientRect().height < 44).map((b) => b.textContent))
    expect(small).toEqual([])
  })
}

for (const palette of ['', 'varsel', 'block', 'mansken']) for (const mode of ['dark', 'light']) {
  test(`kontrast ${palette || 'blå timmen'} ${mode}`, async ({ page }) => {
    await open(page, { storage: { 'swe-lite-theme': `${mode} ${palette}`.trim() } })
    await expect(page.locator('html')).toHaveClass(`${mode} ${palette}`.trim())
    await page.locator('tr[data-row="temp"] button').click()
    const check = () => page.evaluate(() => {
      const rgb = (c) => (c.match(/[\d.]+/g) ?? [0, 0, 0, 0]).map(Number)
      const lum = (c) => { const [r, g, b] = rgb(c).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
      const back = (e) => { for (; e; e = e.parentElement) { const c = getComputedStyle(e).backgroundColor, p = rgb(c); if (p.length < 4 || p[3] > 0) return c } return getComputedStyle(document.body).backgroundColor }
      const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
      const low = []
      for (const e of document.querySelectorAll('.app *')) {
        if (!e.getClientRects().length || e.closest('h1')) continue
        const style = getComputedStyle(e), own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
        if (own && ratio(style.color, back(e)) < 4.5) low.push([e.className, e.textContent.slice(0, 20), +ratio(style.color, back(e)).toFixed(2)])
        if (e.matches('svg.ic, svg.gi, .stop svg') && ratio(style.color, back(e.parentElement)) < 3) low.push(['ikon', e.getAttribute('class'), +ratio(style.color, back(e.parentElement)).toFixed(2)])
        if (e.matches('.tr .ln[d]:not([d=""])') && ratio(style.stroke, back(e.closest('td'))) < 3) low.push(['linje', e.closest('tr').dataset.row, +ratio(style.stroke, back(e.closest('td'))).toFixed(2)])
      }
      return low
    })
    expect(await check()).toEqual([])
    for (const name of ['Inställningar', 'Ort:']) {
      await page.getByRole('button', { name }).first().click()
      expect(await check()).toEqual([])
    }
    for (const target of ['.place', '.ctrl .b:not(.place)', '.top', '.hits .b', '.navin button', 'h2 button', '.rowbtn']) {
      await page.locator(target).first().hover()
      expect(await check(), 'hovring ' + target).toEqual([])
    }
  })
}

test('integritetssidan går att läsa och följer temat', async ({ page }) => {
  await open(page, { storage: { 'swe-lite-theme': 'light mansken' } })
  await page.getByRole('link', { name: 'Integritet' }).click()
  await expect(page.locator('h1')).toHaveText('Integritet')
  await expect(page.locator('html')).toHaveClass('light mansken')
  await expect(page.locator('main')).toContainText('IP-adress')
})

test.describe('offline', () => {
  test.use({ serviceWorkers: 'allow' })
  test('visar senaste värden med ålder', async ({ page, context }) => {
    await page.goto('')
    await page.evaluate(() => navigator.serviceWorker.ready)
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
    await page.reload()
    await expect(cell(page, 'petrol')).toHaveText('18,34')
    await expect.poll(() => page.evaluate(async () => (await (await caches.open('swe-lite-data')).keys()).some((r) => r.url.endsWith('data/place/0180.json')))).toBe(true)
    await context.setOffline(true)
    await page.reload()
    await expect(cell(page, 'petrol')).toHaveText('18,34')
    await expect(page.locator('.status')).toContainText('hämtad 29 dec 12:00')
    expect(await page.evaluate(() => document.fonts.ready.then(() => document.fonts.check('16px Archivo')))).toBe(true)
    // En ort som aldrig har hämtats ska inte låna värden från en annan
    await choose(page, 'Malmö')
    await expect(cell(page, 'temp')).toHaveText('–')
  })

  test('sparade värden används när servern ger fel eller aldrig svarar', async ({ page, context }) => {
    await page.goto('')
    await page.evaluate(() => navigator.serviceWorker.ready)
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
    await page.reload()
    await expect(cell(page, 'petrol')).toHaveText('18,34')
    await context.route('**/data/common.json', (route) => route.fulfill({ status: 503, body: 'x' }))
    await page.reload()
    await expect(cell(page, 'petrol')).toHaveText('18,34')
    await context.unrouteAll()
    await context.route('**/data/common.json', () => { /* svarar aldrig */ })
    await page.reload()
    await expect(cell(page, 'petrol')).toHaveText('18,34', { timeout: 9000 })
  })

  test('ett enda besök räcker för att ha värden offline', async ({ page, context }) => {
    await page.goto('')
    await expect(cell(page, 'petrol')).toHaveText('18,34')
    await expect.poll(() => page.evaluate(async () => (await (await caches.open('swe-lite-data')).keys()).filter((r) => r.url.includes('/data/')).length)).toBe(2)
    await context.setOffline(true)
    await page.reload()
    await expect(cell(page, 'petrol')).toHaveText('18,34')
    await expect(cell(page, 'temp')).not.toHaveText('–')
  })

  test('sparad reserv ger nytt försök efter en minut, och skräp ersätter inte sparade värden', async ({ page, context }) => {
    await page.goto('')
    await page.evaluate(() => navigator.serviceWorker.ready)
    await expect.poll(() => page.evaluate(async () => (await (await caches.open('swe-lite-data')).keys()).length)).toBe(2)
    let asked = 0
    await context.route('**/data/**', (route) => { asked++; return route.fulfill({ status: 200, body: '<html>', contentType: 'text/html' }) })
    await page.clock.install({ time: new Date(NOW) })
    await page.reload()
    await expect(cell(page, 'petrol')).toHaveText('18,34')
    const before = asked
    await page.clock.runFor(65e3)
    await expect.poll(() => asked).toBeGreaterThan(before)
    await expect(cell(page, 'petrol')).toHaveText('18,34')
  })

  test('sidans filer kommer från samma version även när en fil är nyare', async ({ page, context }) => {
    await page.goto('')
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true)
    await context.route('**/app.js', (route) => route.fulfill({ body: "import { nyhet } from './select.js'; nyhet()", contentType: 'text/javascript' }))
    await page.reload()
    await expect(cell(page, 'petrol')).toHaveText('18,34')
  })

  test('rör inte andra appars cache på samma adress', async ({ page }) => {
    await page.goto('')
    await page.evaluate(() => navigator.serviceWorker.ready)
    await page.evaluate(async () => { await caches.open('ais-v9'); await caches.open('swe-lite-v0'); await (await navigator.serviceWorker.getRegistration()).unregister() })
    await page.reload()
    await expect.poll(() => page.evaluate(async () => (await caches.keys()).sort())).toEqual(['ais-v9', 'swe-lite-data', 'swe-lite-v1'])
  })
})
