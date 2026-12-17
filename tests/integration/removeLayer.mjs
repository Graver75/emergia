import { launch } from './launch.mjs'
import assert from 'node:assert/strict'

const { browser, url, close } = await launch()
try {
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.goto(url)
  await page.waitForSelector('#toggle:enabled')
  await page.click('[data-view=edit]')
  const layers = page.locator('#editor .layer-col')
  const initial = await layers.count()
  await page.locator('#editor .layer-add').click()
  assert.equal(await layers.count(), initial + 1)
  await page.locator('#editor .layer-remove').last().click()
  assert.equal(await layers.count(), initial)
  while (await layers.count() > 1) await page.locator('#editor .layer-remove').first().click()
  assert.equal(await page.locator('#editor .layer-remove').first().isDisabled(), true)
  assert.deepEqual(errors, [])
  console.log('Layer removal OK')
} finally {
  await close()
}
