import { launch } from './launch.mjs'
import assert from 'node:assert/strict'
const { browser, url, close } = await launch()
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors = []
  p.on('pageerror', (err) => {
    errors.push(err.message)
    console.error(err.message)
  })
  p.setDefaultTimeout(5000)
  await p.goto(url)
  await p.waitForSelector('#toggle:enabled')
  await p.click('[data-view=edit]')
  await p.getByRole('button', { name: 'Курьер', exact: true }).click()
  assert.match(await p.innerText('.net-advisor'), /обученными весами/)
  await p.click('#editor .sensor-select[data-sensor=ring]')
  const side = p.locator('#signals-ring .signal-name').filter({ hasText: 'Слева / справа' })
  const right = p.locator('#signals-ring .wire[data-index="67"]')
  assert.equal(await right.getAttribute('aria-pressed'), 'true')
  await side.click()
  assert.match(await p.innerText('#signals-ring .wire-tip'), /−1 строго слева, \+1 строго справа/)
  assert.equal(await right.getAttribute('aria-pressed'), 'true')
  await p.screenshot({ path: '.tools/input-help.png' })
  await side.click()
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => document.querySelector('#model').options.length === 4)
  await p.keyboard.press('Escape')
  await p.evaluate(() => window.studio.openNet('species', 3))
  await p.waitForSelector('#monitor .neuron')
  assert.equal(await p.locator('#mon-net .neuron[data-kind=in]').count(), 6)
  assert.match(await p.innerText('#mon-net'), /К базе по X/)
  const scope = p.locator('#mon-net .mon-link-mode')
  const paths = p.locator('.mon-layers svg path')
  const all = p.getByRole('button', { name: 'Все связи', exact: true })
  await scope.filter({ hasText: /Активные · \d+ из 40/ }).waitFor()
  const active = await paths.count()
  assert(active > 0 && active < 40)
  assert.equal(await scope.innerText(), 'Активные · ' + active + ' из 40')
  await p.screenshot({ path: '.tools/monitor.png' })
  await p.locator('#mon-net .neuron[data-kind=out]').first().hover()
  assert.equal(await p.locator('#monitor [role=tooltip]').count(), 0)
  await p.locator('#mon-net .neuron[data-kind=in][data-index="4"]').click()
  await scope.filter({ hasText: 'Выбран узел · 5 из 40' }).waitFor()
  const inputs = await paths.evaluateAll((items) =>
    items.map((path) => ['stroke-width', 'stroke-opacity'].map((k) => Number(path.getAttribute(k)))),
  )
  assert.equal(inputs.length, 5)
  assert(inputs[0][0] < inputs[4][0] && inputs[0][1] < inputs[4][1])
  await all.click()
  await scope.filter({ hasText: 'Все · 40 из 40' }).waitFor()
  assert.equal(await paths.count(), 40)
  assert.equal(
    await paths.evaluateAll(
      (items) => items.filter((path) => path.getAttribute('stroke') === '#5487ac').length,
    ),
    40 - active,
  )
  await all.click()
  await scope.filter({ hasText: /Активные/ }).waitFor()
  await p.click('#mon-inputs [data-sensor=point]')
  await p.waitForSelector('#mon-inputs canvas[data-gauge=point]')
  await p.locator('#mon-net .neuron[data-kind=hid]').first().click()
  await p.click('.timeline-toggle')
  await p.screenshot({ path: '.tools/trace.png' })
  assert.deepEqual(errors, [])
} finally {
  await close()
}
