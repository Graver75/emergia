import assert from 'node:assert/strict'
import { launch } from './launch.mjs'

const { browser, url, close } = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(5000)
  await page.goto(url)
  await page.waitForSelector('#toggle:enabled')
  await page.click('[data-view=edit]')
  const select = key => page.click('.sensor-select[data-sensor="' + key + '"]')
  const active = () => page.locator('.wire[aria-pressed=true]').evaluateAll(
    nodes => nodes.map(n => Number(n.dataset.index)).sort((a,b) => a-b)
  )
  const original = [63,66,67,68]
  await page.waitForSelector('#signals-ring')
  assert.deepEqual(await active(), original)
  assert.equal(await page.locator('.wire').count(),97)
  for (const key of ['dome','memory','body','touch','marker','point','ring']) {
    await select(key)
    assert.deepEqual(await active(),original)
    const pane = page.locator('#signals-' + key)
    assert.ok(await pane.isVisible())
    assert.ok(await pane.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight))
    await pane.locator('.signal-all').click()
    assert.equal(await pane.locator('.wire[aria-pressed=false]').count(),0)
    await pane.locator('.signal-clear').click()
    assert.equal(await pane.locator('.wire[aria-pressed=true]').count(),0)
  }
  await page.click('.wire[data-index="78"]')
  await select('point')
  await select('ring')
  assert.deepEqual(await active(), [78])
  for(let i=1;i<6;i++) await page.click('.layer-add')
  assert.deepEqual(await active(), [78])
  assert.ok(await page.locator('.schema').evaluate(el=>el.scrollWidth <= el.clientWidth))
  console.log('Sensor matrix OK')
} finally {
  await close()
}
