import { chromium } from 'playwright'
import { build } from 'esbuild'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import { readFile, unlink } from 'node:fs/promises'
import assert from 'node:assert/strict'

// Only this disposable game has a loaded Courier with a resource beside it.
// The real server recorder, physics, browser workers and storage run unchanged.
const bundle = '.tools/analysis-colony-' + randomUUID() + '.mjs'
await build({
  entryPoints: ['server/public.mjs'],
  bundle: true,
  outfile: bundle,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  plugins: [
    {
      name: 'colony',
      setup(b) {
        b.onLoad({ filter: /server[\\/](public|simulation)\.mjs$/ }, async ({ path }) => {
          const text = await readFile(path, 'utf8')
          if (path.endsWith('public.mjs'))
            return {
              contents: text.replace(
                'db.save(guest(uid, name))',
                "db.save({...guest(uid,name),migoDiscovered:true,tech:['skills','learning','intervention']})",
              ),
            }
          return {
            contents:
              "import {mote} from '../src/engine/physics.ts'\n" +
              text.replace(
                'deploy(a, p, data.version, data.count)',
                'deploy(a,p,data.version,data.count);const t=a.w.tanks[0],home=a.w.bases[t.species];t.x=home.x+170;t.y=home.y;t.material=12;mote(a.w,{x:t.x,y:t.y+36},true)',
              ),
          }
        })
      },
    },
  ],
})
const free = createServer().listen(0, '127.0.0.1')
await once(free, 'listening')
const port = String(free.address().port)
free.close()
await once(free, 'close')
const url = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, [bundle], {
  windowsHide: true,
  env: {
    ...process.env,
    PORT: port,
    DATABASE_URL: '',
    PUBLIC_ORIGIN: '',
    EMERGIA_TEST_DB: 'memory://',
    ARION_API_KEY: '',
    ADMIN_TOKEN: 'test-only',
    INVITE: 'test',
    NEURO_ANALYSIS: '',
    VITE_NEURO_ANALYSIS: '',
  },
})
server.stderr.pipe(process.stderr)
let browser, p
const errors = []
async function device(storageState) {
  const context = await browser.newContext({ storageState, viewport: { width: 1366, height: 768 } })
  const page = await context.newPage()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  page.on('response', async (r) => {
    if (r.url().endsWith('/api/analysis') && !r.ok())
      console.log('report API', r.status(), await r.text().catch(() => ''))
  })
  return page
}
try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Server failed')
    }),
  ])
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
  p = await device()
  const post = (page, path, data, admin = false) =>
    page.request.post(url + '/api/' + path, {
      headers: { Origin: url, ...(admin && { Authorization: 'Bearer test-only' }) },
      data,
    })
  const profile = async (page) => (await page.request.get(url + '/api/me')).json()
  const grant = { action: 'grantAnalysis', colony: 'crocs' }
  const second = await device()
  assert.ok((await post(second, 'join', { name: 'Other', invite: 'test' })).ok())
  assert.ok((await post(p, 'join', { name: grant.colony, invite: 'test' })).ok())
  assert.equal((await post(p, 'admin', grant, true)).status(), 400)
  assert.ok((await post(p, 'bind', { login: 'owner', password: 'test-password-only' })).ok())
  assert.ok((await post(p, 'deploy', { count: 1, version: 0 })).ok())
  const before = await profile(p)
  assert.equal(before.slots.length, 1)
  assert.equal((await post(p, 'admin', grant)).status(), 403)
  assert.equal((await post(p, 'grantAnalysis', grant)).status(), 404)
  assert.equal((await post(p, 'admin', { ...grant, colony: 'Other' }, true)).status(), 400)
  assert.equal((await post(p, 'admin', { ...grant, uid: before.uid }, true)).status(), 400)
  assert.equal((await post(p, 'analysis', { action: 'list' })).status(), 403)
  const owner = await device()
  await owner.goto(url + '/admin.html')
  await owner.fill('#token', 'test-only')
  await owner.click('form button')
  owner.once('dialog', (d) => d.accept())
  await owner.getByRole('button', { name: 'Открыть анализ для crocs' }).click()
  await owner.getByRole('button', { name: 'Все три открыты', disabled: true }).waitFor()
  const repeat = await post(owner, 'admin', grant, true)
  assert.ok(repeat.ok())
  const after = await profile(p)
  assert.deepEqual(after.tech, [...before.tech, 'neuroMap', 'neuroTrial', 'neuroDeep'])
  assert.equal(after.revision, before.revision + 3)
  assert.equal(after.bank - before.bank, after.total - before.total)
  assert.equal(after.arena, before.arena)
  assert.equal(after.slots.length, before.slots.length)
  const events = await (await p.request.get(url + '/api/history')).json()
  assert.equal(events.filter((e) => e.kind === 'grantAnalysis').length, 1)
  assert.deepEqual((await profile(second)).tech, before.tech)
  assert.equal((await post(second, 'analysis', { action: 'list' })).status(), 403)
  await owner.context().close()
  await second.context().close()
  console.log('Admin granted only crocs once during a live expedition, no debit')
  await p.goto(url + '/')
  await p.waitForFunction(() => document.querySelector('#clock').textContent.includes('На карте'))
  const state = await p.context().storageState()
  const initial = await (await p.request.get(url + '/api/model/0')).json()
  assert.ok(initial.weights)
  await p.waitForTimeout(3300)
  await p.locator('#population button').first().click()
  const archive = p.locator('dialog[aria-label="Эпизоды"][open]')
  await archive.locator('.primary').click()
  const functions = archive.getByRole('button', { name: 'Функции сети' })
  await functions.waitFor()
  const episodes = await (await p.request.get(url + '/api/episodes')).json()
  assert.equal(episodes.length, 1)
  const { id, meta } = episodes[0]
  const clipResponse = await p.request.post(url + '/api/episodes', {
    data: { action: 'read', id },
    headers: { Origin: url },
  })
  const { gunzipSync } = await import('node:zlib')
  const tape = JSON.parse(gunzipSync(Buffer.from((await clipResponse.json()).data, 'base64')))
  assert.ok(tape.frames.some((f) => f.poses.some((t) => t[0] === meta.tank && t[4] === 12)))
  console.log('Recorded full cargo', meta.seconds, 's')
  await functions.click()
  const ui = p.locator('.na-dialog')
  await ui.getByLabel('Режим анализа').selectOption('standard')
  await ui.getByLabel('Цель проверки').selectOption('home')
  await ui.getByRole('button', { name: /Запустить/ }).click()
  await ui.getByText(/Сохранено в колонии/).waitFor({ timeout: 60000 })
  await ui.getByLabel('Источник').selectOption('episodes')
  const openReplay = async (panel) => {
    const row = panel.locator('.na-skill .na-entry').filter({ hasText: 'Эпизод' }).first()
    await row.click()
    const slider = panel.getByLabel('Общая перемотка')
    await slider.waitFor()
    const fields = panel.locator('.na-field canvas')
    const [left, right] = await Promise.all([fields.first().boundingBox(), fields.last().boundingBox()])
    assert.ok(left.width > 0 && left.x + left.width <= right.x, 'Separate replay fields')
    const onset = panel.getByRole('button', { name: /Первое расхождение|Пути совпали/ })
    if (await onset.isEnabled()) await onset.click()
    await slider.press('End')
    const prior = await slider.inputValue()
    await slider.press('Home')
    assert.notEqual(await slider.inputValue(), prior)
  }
  await openReplay(ui)
  await p.keyboard.press('Escape')
  await ui.locator('.na-mapbox').waitFor()
  await p.keyboard.press('Escape')
  await functions.waitFor()
  await archive.locator('#close').click()
  await p.click('#liveMonitor')
  // An existing profile can still have an unversioned frame with the old stylesheet.
  await p.route('**/monitor.html', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<p>Previous client</p>' }),
  )
  await p.click('#showNet')
  assert.match(await p.locator('#liveNet iframe').getAttribute('src'), /monitor\.html\?v=.+/)
  const monitor = p.frameLocator('#liveNet iframe')
  const status = monitor.locator('.decision-status')
  await status.filter({ hasText: /Решение №\d+/ }).waitFor()
  await status.evaluate((el) => {
    const log = (window.sampledDecisions = [performance.now()])
    let last = el.textContent
    const observer = new MutationObserver(() => {
      if (last === el.textContent) return
      last = el.textContent
      log.push(performance.now())
    })
    observer.observe(el, { childList: true, characterData: true, subtree: true })
    window.stopSampling = () => observer.disconnect()
  })
  await monitor.getByRole('button', { name: 'Функции', exact: true }).click()
  await monitor.locator('.neuron[data-effect]').first().waitFor()
  const decision = (await status.textContent()).match(/Решение №\d+/)?.[0]
  assert.ok(decision)
  await status.filter({ hasNotText: decision }).waitFor()
  const intervals = await status.evaluate(() => {
    window.stopSampling()
    return window.sampledDecisions.slice(1).map((t, i) => t - window.sampledDecisions[i])
  })
  assert.ok(intervals.length)
  console.log(
    'Monitor updates:',
    intervals.length,
    'largest gap (ms):',
    Math.round(Math.max(...intervals)),
  )
  await monitor.locator('.neuron[data-effect]').nth(2).click()
  await monitor.locator('.na-reading').filter({ hasText: 'Нейрон №3' }).waitFor()
  const measured = monitor.locator('.neuron[data-effect]')
  assert.ok(
    await measured.evaluateAll((items) =>
      items.every((item) => {
        const value = item.parentElement.querySelector('.io-val')
        return (
          item.dataset.effect === '' &&
          !getComputedStyle(item, '::after').content.includes('command') &&
          getComputedStyle(value, '::after').backgroundImage.includes('linear-gradient')
        )
      }),
    ),
  )
  const quick = monitor.locator('.na-quick')
  for (const [width, height] of [
    [1920, 1150],
    [390, 844],
    [1366, 768],
  ]) {
    await p.setViewportSize({ width, height })
    assert.ok(
      await quick.evaluate((el) => {
        const layout = (q) => getComputedStyle(el.querySelector(q))
        return (
          layout('.na-unit-name').display === 'flex' &&
          parseFloat(layout('.na-actions').gap) > 0 &&
          layout('.na-example').display === 'grid' &&
          el.scrollWidth <= el.clientWidth + 1
        )
      }),
    )
    await quick.screenshot({ path: '.tools/na-expedition-' + width + '.png' })
  }
  await p.screenshot({ path: '.tools/na-live-effects.png' })
  await monitor.getByRole('button', { name: /Весь анализ/ }).click()
  await ui.locator('.na-unit[data-unit="n0.2"][aria-pressed=true]').waitFor()
  await ui.getByText(/Сохранено в колонии/).waitFor()
  await p.route('**/api/analysis', (route) => {
    const cmd = route.request().postDataJSON()
    return ['part', 'save', 'commit'].includes(cmd.action) ? route.abort() : route.continue()
  })
  await ui.getByLabel('Цель проверки').selectOption('collect')
  await ui.getByRole('button', { name: /Запустить/ }).click()
  await ui.getByText(/Ожидает синхронизации/).waitFor()
  await p.unroute('**/api/analysis')
  const synced = p.waitForResponse(
    (response) =>
      response.url().endsWith('/api/analysis') &&
      response.ok() &&
      ['save', 'commit'].includes(response.request().postDataJSON().action),
  )
  await p.goto(url + '/index.html?colony=0&tree=pub:0')
  await p.locator('#tree').getByRole('button', { name: 'Функции сети' }).click()
  await synced
  console.log('Report survived interrupted upload and a page change')
  await ui.locator('.na-close').click()
  assert.deepEqual(await (await p.request.get(url + '/api/model/0')).json(), initial)
  console.log('Monitor advanced during analysis, expedition model intact')
  const other = await device(state)
  p = other
  await other.goto(url + '/index.html?colony=0&tree=pub:0')
  await other.locator('#tree').getByRole('button', { name: 'Функции сети' }).click()
  const remote = other.locator('.na-dialog')
  const history = remote.getByLabel('Сохранённые расчёты')
  await history
    .locator('option')
    .filter({ hasText: 'Стандартный' })
    .first()
    .waitFor({ state: 'attached' })
  await history.selectOption(
    await history.locator('option').filter({ hasText: 'Стандартный' }).first().getAttribute('value'),
  )
  await remote.getByLabel('Источник').selectOption('episodes')
  await openReplay(remote)
  assert.deepEqual(errors, [])
  console.log('Second browser restored the saved experiment and both trajectories')
} catch (error) {
  if (p && !p.isClosed()) {
    console.log(
      (await p.locator('.na-dialog,dialog[open],.na-quick').allTextContents()).join(' ').slice(-950),
    )
    await p.screenshot({ path: '.tools/na-colony-error.png' })
  }
  throw error
} finally {
  await browser?.close()
  if (server.exitCode === null) {
    server.kill()
    await once(server, 'exit')
  }
  await unlink(bundle)
}
