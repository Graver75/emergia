import assert from 'node:assert/strict'
import { launch } from './launch.mjs'
const { browser, url, close } = await launch()
const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
p.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e.message)
})
p.setDefaultTimeout(5000)
try {
  await p.goto(url)
  await p.waitForSelector('#toggle:enabled')
  await p.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.snap = s
      ingest(s)
    }
  })
  await p.click('[data-view=edit]')
  await p.click('#editor .layer-add')
  await p.click('#editor .sensor-select[data-sensor=body]')
  await p.click('#signals-body .wire[data-index="147"]')
  await p.click('#editor .sensor-select[data-sensor=point]')
  await p.click('#signals-point .signal-all')
  const routes = p.locator('.wire-routes')
  await p.click('.wr-open')
  await routes.locator('[data-wire="95"]').click()
  await routes.locator('[data-to="1"]').click()
  await routes.locator('[data-to="0"]').click()
  await routes.locator('[data-to="-1"]').click()
  await routes.locator('.wr-gate').selectOption('147')
  await routes.locator('[data-wire="147"]').click()
  await routes.locator('[data-to="1"]').click()
  await routes.locator('[data-wire="95"]').click()
  await routes.screenshot({ path: '.tools/routes.png' })
  await routes.locator('.wr-save').click()
  await p.waitForSelector('#editor path[data-skip="1"]', { state: 'attached' })
  await p.click('.wr-open')
  await routes.locator('[data-wire="95"]').click()
  assert.equal(await routes.locator('.wr-gate').inputValue(), '147')
  await routes.locator('.wr-reset').click()
  await p.keyboard.press('Escape')
  await p.waitForSelector('.wire-routes', { state: 'detached' })
  await p.waitForSelector('#editor .wr-open')
  await p.locator('#editor .schema-card').screenshot({ path: '.tools/routesGraph.png' })
  await p.click('#editor .net-expand')
  const sheet = p.locator('.network-sheet')
  const pin = (id) => sheet.locator('[data-node="' + id + '"]')
  const chip = (id) => sheet.locator('.ns-chips [data-target="' + id + '"]')
  const center = async (id) => {
    const { x, y, width, height } = await pin(id).boundingBox()
    return { x: x + width / 2, y: y + height / 2 }
  }
  await p.waitForSelector('.ns-pin')
  await p.mouse.move(0, 0)
  await sheet.screenshot({ path: '.tools/sheet.png' })
  const neurons = await sheet.locator('.ns-neuron').count()
  assert.equal(
    await sheet.locator('.ns-pin').count(),
    neurons + (await sheet.locator('.ns-input').count()) + 2,
  )
  const left = await center('h0-0')
  const right = await center('h1-0')
  const base = await center('i95')
  assert.ok(base.x > left.x && base.x < right.x)
  assert.ok((await center('i147')).x < left.x)
  await pin('i95').click()
  const toggle = chip('h1-1')
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true')
  await toggle.click()
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
  await p.keyboard.press('Control+z')
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true')
  await p.keyboard.press('Control+Shift+z')
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
  await pin('i95').locator('.ns-out').dragTo(pin('h1-1'))
  assert.equal(await toggle.getAttribute('aria-pressed'), 'true')
  await pin('i96').dragTo(sheet.locator('.ns-layer[data-layer="1"]'))
  await sheet.screenshot({ path: '.tools/sheetPair.png' })
  const top = await center('i95'),
    bottom = await center('i96')
  const y = await center('ofx'),
    z = await center('ofy')
  assert.ok(Math.abs(top.x - bottom.x) < 1 && Math.abs(top.y + bottom.y - y.y - z.y) < 1)
  await pin('i96').dragTo(sheet.locator('.ns-layer[data-layer="-1"]'))
  await p.waitForFunction(
    () =>
      document.querySelector('[data-node="i96"]').getBoundingClientRect().x >
      document.querySelector('[data-node="h1-0"]').getBoundingClientRect().x,
  )
  await p.keyboard.press('Control+z')
  await p.keyboard.press('Control+z')
  await pin('h0-1').dragTo(pin('h1-1'))
  assert.ok(await sheet.locator('.ns-warn').isVisible())
  await p.keyboard.press('Control+z')
  assert.ok(await sheet.locator('.ns-warn').isHidden())
  await pin('i95').click()
  await toggle.click()
  await sheet.locator('.ns-apply').click()
  await p.click('#editor .net-expand')
  await pin('i95').click()
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
  await p.keyboard.press('Escape')
  await p.waitForSelector('.network-sheet', { state: 'detached' })
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => window.snap?.species[3]?.body?.routes?.length === 2)
  const saved = await p.evaluate(() => window.snap.species[3].body.routes)
  assert.deepEqual(await p.evaluate(() => window.snap.species[3].body.cuts), [[1, ~95, [1]]])
  assert.deepEqual(saved, [
    { wire: 95, to: [1, -1], gate: 147 },
    { wire: 147, to: [0, 1] },
  ])
  await p.keyboard.press('Escape')
  await p.evaluate(() => window.studio.openNet('species', 3))
  await p.waitForSelector('#monitor .neuron')
  await p.click('.decision-launch')
  const experiment = p.locator('.decision-lab')
  await experiment.locator('[data-wire="147"] input').check({ force: true })
  assert.match(await experiment.locator('.dl-detail').innerText(), /К базе по X/)
  assert.doesNotMatch(await experiment.innerText(), /NaN|undefined/)
  assert.deepEqual(errors, [])
  console.log('Routes: edit, condition, cancel, release OK')
} finally {
  await close()
}
