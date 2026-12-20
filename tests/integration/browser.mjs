import { launch } from './launch.mjs'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
const { browser, url, close } = await launch()
const errors = []
async function open(context) {
  const page = await (
    context ??
    (await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true }))
  ).newPage()
  page.setDefaultTimeout(7500)
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e)
  })
  page.on('websocket', () => errors.push('WebSocket'))
  page.on('response', (m) => {
    if (m.status() >= 400) errors.push(m.url())
  })
  await page.goto(url)
  if (!context) await page.locator('#toggle:enabled').waitFor()
  return page
}
async function download(page, id) {
  const [d] = await Promise.all([page.waitForEvent('download'), page.click('#' + id)])
  return JSON.parse(await readFile(await d.path(), 'utf8'))
}
let page = await open()
const waitSnap = (fn) => page.waitForFunction(fn)
try {
  await page.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.snap = s
      ingest(s)
    }
  })
  await page.click('#toggle')
  await waitSnap(() => window.snap?.ticks >= 20)
  await page.click('#options')
  await page.check('#headless')
  await page.waitForFunction(() => document.querySelector('#view').hidden)
  await page.fill('#speed', '40')
  await page.waitForFunction(() => !document.querySelector('#metrics').textContent.endsWith('PPO 0'))
  await page.uncheck('#headless')
  await waitSnap(() => window.snap.updates >= 12)
  await page.click('#stop')
  await waitSnap(
    () => window.snap.paused && document.querySelector('#status').textContent.includes('Сохранено'),
  )
  const file = await download(page, 'checkpoint'),
    net = await download(page, 'export')
  assert.equal(net.kind, 'model')
  assert.ok(file.state.runs[0].updates >= 12)
  const ticks = file.state.runs[0].ticks
  console.log('PPO / save', ticks)
  const tab = await open(page.context())
  await tab.getByText(/другой вкладке/).waitFor()
  assert.equal(await tab.isVisible('#emBoot button'), false)
  // A background waiter must not take the world away from the visible tab.
  await tab.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  const next = await open(page.context())
  await next.getByText(/другой вкладке/).waitFor()
  await page.close()
  page = next
  await page.locator('#emBoot').waitFor({ state: 'detached' })
  assert.equal(parseInt(await page.locator('#metrics').getAttribute('title')), ticks)
  assert(await tab.isVisible('#emBoot'))
  await tab.evaluate(() => {
    Reflect.deleteProperty(document, 'hidden')
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.close()
  page = tab
  await page.locator('#emBoot').waitFor({ state: 'detached' })
  assert.equal(parseInt(await page.locator('#metrics').getAttribute('title')), ticks)
  console.log('automatic lock handoff / saved training / background waiter OK')
  const other = await open()
  assert.match(await other.locator('#metrics').innerText(), /PPO 0$/)
  // Exercise the visibility handler and backup using only a disposable browser profile.
  await other.click('#toggle')
  await other.waitForFunction(() => parseInt(document.querySelector('#metrics').title) > 5)
  await other.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    delete document.hidden
  })
  await other.waitForFunction(
    () =>
      document.querySelector('#toggle').textContent === 'Старт' &&
      document.querySelector('#status').textContent.includes('Сохранено'),
  )
  await other.click('#options')
  const previous = (await download(other, 'checkpoint')).state.runs[0].ticks
  await other.click('#toggle')
  await other.waitForFunction(
    (t) => parseInt(document.querySelector('#metrics').title) > t + 10,
    previous,
  )
  await other.click('#stop')
  await other.waitForTimeout(500)
  await other.evaluate(async () => {
    const req = indexedDB.open('diep-local')
    const db = await new Promise((ok, fail) => {
      req.onsuccess = () => ok(req.result)
      req.onerror = fail
    })
    const tx = db.transaction('training', 'readwrite')
    tx.objectStore('training').put({ version: 1, state: {} }, 'current')
    await new Promise((ok, fail) => {
      tx.oncomplete = ok
      tx.onerror = fail
    })
    db.close()
  })
  await other.reload()
  await other.locator('#toggle:enabled').waitFor()
  assert.equal(parseInt(await other.locator('#metrics').getAttribute('title')), previous)
  console.log('visibility pause and IndexedDB backup OK')
  await other.close()
  await page.reload()
  await page.locator('#toggle:enabled').waitFor()
  await page.click('#options')
  assert.equal((await download(page, 'checkpoint')).state.runs[0].ticks, ticks)
  await page.setInputFiles('#file', {
    name: 'model.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(net)),
  })
  await page.waitForFunction(() => document.querySelector('#model').options.length === 4)
  await page.selectOption('#mode', 'random')
  await page.click('#toggle')
  await page.waitForTimeout(500)
  await page.click('#stop')
  await page.selectOption('#mode', 'manual')
  await page.click('#toggle')
  await page.keyboard.down('d')
  await page.waitForTimeout(400)
  await page.keyboard.up('d')
  await page.click('#stop')
  const manual = (await download(page, 'checkpoint')).state.runs[0]
  assert.equal(manual.mode, 'manual')
  assert.ok(manual.ticks > ticks)
  page.on('dialog', (d) => d.accept())
  await page.setInputFiles('#file', {
    name: 'restore.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(file)),
  })
  await page.waitForFunction(() => document.querySelector('#model').options.length === 3)
  await page.click('#options')
  console.log('restore / locks / independent contexts / modes OK')
  await page.getByText('+ Новый вид', { exact: true }).click()
  await page.locator('#editor .editor-main input').first().fill('Браузер')
  await page.getByText('Выпустить на арену', { exact: true }).click()
  await page.waitForFunction(() => document.querySelector('#model').options.length === 4)
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.studio.openNet('species', 0))
  await page.waitForFunction(
    () => !!document.querySelector('#monitor .mon-x') && !document.querySelector('#monitor').hidden,
  )
  await page.waitForFunction(
    () => document.querySelectorAll('#monitor .net-ball, #monitor [data-layer]').length > 0,
  )
  await page.locator('#monitor .mon-x').click()
  await page.evaluate(() => window.studio.open('world'))
  await page.getByLabel('Имя среды').fill('Лаборатория')
  await page.getByText('+ пустая', { exact: true }).click()
  await page.waitForTimeout(300)
  await page.keyboard.press('Escape')
  await page.click('#options')
  const state = (await download(page, 'checkpoint')).state
  assert.equal(state.runs[1].name, 'Лаборатория')
  assert.equal(state.runs[1].tanks.length, 0)
  console.log('editor / monitor / empty world OK')
  assert.deepEqual(errors, [])
} catch (e) {
  console.error((await page.locator('body').innerText()).slice(0, 600))
  await page.screenshot({ path: '.tools/test-failure.png' })
  throw e
} finally {
  await close()
}
