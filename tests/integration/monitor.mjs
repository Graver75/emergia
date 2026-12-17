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
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => document.querySelector('#model').options.length === 4)
  await p.keyboard.press('Escape')
  await p.evaluate(() => window.studio.openNet('species', 3))
  await p.waitForSelector('#monitor .neuron')
  await p.waitForTimeout(300)
  await p.screenshot({ path: '.tools/monitor.png' })
  await p.click('#mon-inputs [data-sensor=point]')
  await p.waitForSelector('#mon-inputs canvas[data-gauge=point]')
  await p.locator('#mon-net .neuron[data-kind=hid]').first().click()
  await p.click('.timeline-toggle')
  await p.screenshot({ path: '.tools/trace.png' })
  assert.deepEqual(errors, [])
} finally {
  await close()
}
