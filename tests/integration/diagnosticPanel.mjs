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
  p.setDefaultTimeout(10000)
  await p.goto(url)
  await p.waitForSelector('#toggle:enabled')
  await p.click('[data-view=edit]')
  await p.selectOption('#editor #designFamily', 'courier')
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => document.querySelector('#model').options.length === 4)
  await p.keyboard.press('Escape')
  await p.evaluate(() => window.studio.openNet('species', 3))
  await p.click('.decision-launch')
  await p.click('.dl-diagnose')
  const d = p.locator('dialog.dx-modal')
  await d.locator('.dx-card').first().waitFor()
  assert.equal(await d.locator('.dx-table button').count(), 3)
  await p.screenshot({ path: '.tools/dx-first.png' })
  await d.locator('.dx-target summary').click()
  await d.getByText('Доставка 8 ◆', { exact: true }).click()
  await d.locator('nav button').nth(1).click()
  await d.locator('nav button').nth(2).click()
  await d.locator('.dx-trials .chosen').click()
  await d.getByText('7 / 7 пар', { exact: true }).waitFor({ timeout: 30000 })
  const text = await d.locator('.dx-card').first().innerText()
  console.log(text)
  assert.match(text, /7 из 7/)
  await p.screenshot({ path: '.tools/dx-pairs.png' })
  await d.locator('.dx-study').click()
  await p.waitForSelector('.scene-lab[open] canvas')
  await p.click('#scene-close')
  await p.setViewportSize({ width: 390, height: 844 })
  await p.screenshot({ path: '.tools/dx-phone.png' })
  assert.ok(
    await d.evaluate(
      (x) =>
        x.scrollWidth <= x.clientWidth + 1 &&
        x.querySelector('.dx-body').scrollWidth <= x.clientWidth + 1,
    ),
  )
  await d.locator('.dx-table button').first().click()
  await d.waitFor({ state: 'detached' })
  assert.ok(await p.isVisible('dialog.decision-lab'))
  await p.click('.dl-diagnose')
  await p.waitForSelector('.dx-card')
  await p.keyboard.press('Escape')
  await d.waitFor({ state: 'detached' })
  assert.ok(await p.isVisible('dialog.decision-lab'))
  assert.deepEqual(errors, [])
  console.log('diagnosticPanel OK')
} finally {
  await close()
}
