import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const dir = await mkdtemp(join(tmpdir(), 'emergia-history-'))
const url = 'http://127.0.0.1:4298'
const child = spawn(process.execPath, [process.env.REPORT_SERVER || '.tools/emergia.mjs'], {
  windowsHide: true,
  env: {
    ...process.env,
    PORT: '4298',
    DATABASE_URL: '',
    PUBLIC_ORIGIN: '',
    EMERGIA_TEST_DB: dir,
    INVITE: 'test',
    MAX_ARENAS: '1',
    BETA_DIST: process.env.BETA_DIST || '.tools/publicdist',
  },
})
child.stderr.pipe(process.stderr)
let browser
try {
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('Server quit')
    }),
  ])
  browser = await chromium.launch()
  const errors = []
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  p.setDefaultTimeout(7500)
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  const shot = async (name, selector = '#missionHistory') => {
    if (process.env.PREVIEW)
      await p.locator(selector).screenshot({ path: '.tools/history-' + name + '.png' })
  }
  const report = async () => await (await p.request.get(url + '/api/history/report')).json()
  const open = async () => {
    await p.click('#report')
    await p.waitForSelector('.rh-status:text("Данные на")')
  }
  const tab = async (key) => p.click('#missionHistory [data-view="' + key + '"]')
  const close = async () => {
    await p.keyboard.press('Escape')
    await p.waitForSelector('#missionHistory', { state: 'detached' })
  }
  await p.goto(url + '/#invite=test')
  assert.equal((await p.request.get(url + '/api/history/report')).status(), 401)
  await p.waitForSelector('body.public #intro')
  await p.fill('#name', 'Test 9')
  await p.click('#enter button')
  await p.waitForSelector('#deploy:enabled')
  await open()
  await p.waitForSelector('.rh-empty')
  await close()
  await p.click('#deploy')
  await p.waitForSelector('#clock:has-text("На карте")')
  await p.waitForTimeout(1200)
  const r = await report()
  assert.equal(r.active, 1)
  assert.ok(r.lives.length > 0 && r.lives.every((t) => t.expedition === 1 && t.startedAt > 0))
  assert.ok(!JSON.stringify(r).includes('weights'))
  assert.ok(!JSON.stringify(r).includes('"key":'))
  await open()
  await p.click('.rh-crew-row:first-of-type summary')
  await p.waitForSelector('.rh-facts')
  await tab('versions')
  await p.waitForSelector('.rh-activity')
  await tab('events')
  await p.waitForSelector('.rh-event:has-text("Выпуск роя")')
  await close()
  await p.click('#recall')
  await p.waitForSelector('#recall', { state: 'hidden' })
  assert.equal((await report()).active, null)
  await p.click('#deploy')
  await p.waitForSelector('#clock:has-text("На карте")')
  await p.waitForTimeout(400)
  const next = await report()
  assert.equal(next.active, 2)
  assert.equal(new Set(next.lives.map((t) => t.expedition)).size, 2)
  const other = await browser.newPage()
  await other.goto(url + '/#invite=test')
  await other.waitForSelector('body.public #intro')
  await other.fill('#name', 'Test 2')
  await other.click('#enter button')
  await other.waitForSelector('#deploy:enabled')
  assert.deepEqual((await (await other.request.get(url + '/api/history/report')).json()).lives, [])
  await other.close()

  // Representative data, including an expedition recorded before dates were stored.
  const look = r.versions[0].look
  const stat = (income, trips, seconds, stuck) => ({
    income,
    trips,
    seconds,
    stuck,
    full: Math.floor(seconds * 0.48),
    contacts: Math.floor(seconds * 0.37),
    idle: 3635,
    max: 1539,
    sum: 358 * seconds,
  })
  const demo = {
    total: 10416.92,
    versions: {},
    stats: {
      0: stat(634.73, 468, 7500, 5),
      1: stat(41.7, 19, 631, 170),
      2: stat(124.2, 39, 1319, 293),
      4: stat(2145.8, 294, 25293, 6337),
      5: stat(4839.7, 718, 98100, 50258),
      6: stat(0, 0, 616, 616),
    },
    active: 3,
    activeMaps: {
      2: {name: 'Оникс', worldId:'belt', currentTanks:[12,13], coverage:{explored:1,cells:4}},
      3: {name: 'Лазурь', worldId:'cradle', currentTanks:[17,18,19,20,21], coverage:{explored:5,cells:6}},
    },
    currentTanks: [17, 18, 19, 20, 21],
    lives: [],
    events: [],
  }
  for (const v of Object.keys(demo.stats))
    demo.versions[v] = {
      name: v === '0' ? 'Курьер' : +v < 4 ? 'currier' : 'следак',
      look: {
        ...look,
        color: ['#ffc461', '#8ed8ac', '#8ed8ac', '', '#8bbaff', '#8bbaff', '#8bbaff'][v],
      },
    }
  const t0 = new Date('2026-12-16T13:40:00').getTime()
  for (const expedition of [1, 2, 3]) {
    for (let i = 0; i < 5; i++) {
      const delivered = [138.6, 107.3, 96, 79.7, 12][i] * [0, 2, 0.6, 1][expedition]
      demo.lives.push({
        expedition,
        tank: expedition * 5 + 2 + i,
        version: expedition === 1 ? 4 : 5,
        startedAt: expedition > 1 ? t0 + expedition * 86400000 : undefined,
        delivered,
        trips: Math.round(delivered / 12),
        seconds: 1825 + expedition * 35,
        full: 568 + i * 100,
        distance: 15782 - i * 1400,
        idle: 239 + i * 160,
        contacts: 12 + i,
        collected: delivered + 12,
      })
    }
  }
  for (const [i, [kind, data]] of [
    ['deploy', { version: 5, count: 3 }],
    ['marker', null],
    ['tank_recovery', { version: 5, price: 5 }],
    ['tank_death', { version: 5, cargo: 7.6 }],
    ['marker', { x: 1371, y: 1103 }],
    ['recall', {}],
    ['unlock', { id: 'pop2' }],
    ['model', {}],
  ].entries())
    demo.events.push({ kind, data, at: t0 + (i < 5 ? 2 : 1) * 86400000 - i * 70000 })
  await p.route('**/api/history/report', (route) => route.fulfill({ json: demo }))
  await open()
  await tab('overview')
  assert.match(await p.innerText('.rh-overview'), /60%/)
  assert.match(await p.innerText('.rh-overview .rh-metric:first-child strong'), /693,76/)
  assert.match(await p.innerText('.rh-overview .rh-metric:last-child strong'), /2,18/)
  await shot('overview')
  await p.click('.rh-map-row:first-child')
  await p.click('.rh-crew-row:first-of-type summary')
  assert.match(await p.innerText('.rh-metric:first-child strong'), /433,6/)
  await shot('runs')
  await p.locator('.rh-option').last().click()
  assert.match(await p.innerText('.rh-detail h3'), /№1/)
  await tab('versions')
  await p.selectOption('[aria-label="Сортировка"]', 'rate')
  await p.locator('.rh-option').filter({ hasText: 'v5' }).click()
  await shot('versions')
  await tab('events')
  await shot('events')
  assert.equal(await p.locator('.rh-event').count(), 8)
  await tab('runs')
  const refresh = p.locator('#missionHistory [aria-label="Обновить отчёт"]')
  let calls = 0
  await p.route('**/api/history/report', (route) => {
    calls++
    if (calls === 1) return route.fulfill({ status: 400, json: { error: 'Слишком много запросов. Повтори через минуту.' } })
    if (calls === 2) return route.abort()
    return route.fulfill({ json: demo })
  })
  await refresh.click()
  await p.waitForSelector('.rh-status:text("Лимит обновлений")')
  await refresh.evaluate(b => { for (let i = 0; i < 40; i++) b.click() })
  await close()
  await p.click('#report')
  await p.waitForSelector('.rh-status:text("Лимит обновлений")')
  assert.ok(await p.locator('.rh-overview').isVisible())
  await tab('runs')
  assert.ok(await p.locator('.rh-crew').isVisible())
  assert.equal(calls, 1)
  await p.evaluate(() => { const now = Date.now; Date.now = () => now() + 61000 })
  await p.click('.rh-status button:text("Повторить")')
  await p.waitForSelector('.rh-status:text("Можно обновить")')
  assert.equal(calls, 3)
  await close()
  await p.setViewportSize({ width: 390, height: 844 })
  await p.getByText('Меню', { exact: true }).click()
  await open()
  await tab('runs')
  await p.click('.rh-crew-row:first-of-type summary')
  await shot('phone')
  await p.selectOption('.rh-picker', '1')
  assert.match(await p.innerText('.rh-detail h3'), /№1/)
  await tab('versions')
  await p.selectOption('.rh-picker', '5')
  await shot('phone-versions')
  for (const w of [390, 320, 768, 820, 1366]) {
    await p.setViewportSize({ width: w, height: w === 320 ? 640 : 844 })
    for (const view of ['versions', 'events', 'runs','overview']) {
      await tab(view)
      const overflow = await p
        .locator('#missionHistory, .rh-content, .rh-right, .rh-timeline, .rh-choices, .rh-detail')
        .evaluateAll((nodes) =>
          nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className),
        )
      assert.deepEqual(overflow, [], w + ' ' + view + ' ' + overflow.join(' '))
    }
  }
  await close()
  await p.goto(url + '/index.html?sandbox')
  await p.waitForSelector('#toggle:enabled')
  await p.click('[data-view=edit]')
  await p.waitForSelector('#tuneNetwork.ghost .cos-icon')
  await shot('constructor', '#editor .topbar')
  await p.click('#tuneNetwork')
  await p.waitForSelector('#tDecision:not(:empty)')
  assert.deepEqual(errors, [])
  console.log('History OK: owner, live, recalled, redeployed, tabs, responsive layout and tuning button')
} finally {
  await browser?.close()
  if (child.exitCode === null) {
    child.kill()
    await once(child, 'exit')
  }
}
