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
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => window.snap?.species[3]?.body?.routes?.length === 2)
  const saved = await p.evaluate(() => window.snap.species[3].body.routes)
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
  assert.match(await experiment.locator('.dl-detail').innerText(),/К базе по X/)
  assert.doesNotMatch(await experiment.innerText(),/NaN|undefined/)
  assert.deepEqual(errors, [])
  console.log('Routes: edit, condition, cancel, release OK')
} finally {
  await close()
}
