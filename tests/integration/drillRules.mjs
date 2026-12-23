import assert from 'node:assert/strict'
import { launch } from './launch.mjs'

const { browser, url, close } = await launch()
const errors = []
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  p.setDefaultTimeout(7500)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await p.waitForSelector('#toggle:enabled')
  await p.click('[data-view=edit]')
  const draft = p.locator('#draft-rules')
  assert.equal(await draft.locator('[data-rule="drillProgress"]').count(), 0)
  const drill = p.locator('#editor .commands').getByRole('button', { name: 'Пила', exact: true })
  const bit = p.locator('.stage-frame .callout[data-part=drill]')
  const costume = p.locator('#costume')
  const pixels = (canvas) => canvas.toDataURL()
  await p.waitForFunction(
    () => document.querySelector('#costume').getContext('2d').getImageData(0, 0, 1, 1).data[3],
  )
  const base = await costume.evaluate(pixels)
  await drill.click()
  await bit.waitFor()
  await p.waitForFunction((base) => document.querySelector('#costume').toDataURL() !== base, base)
  if (process.env.PREVIEW)
    await p.locator('.stage-frame').screenshot({ path: '.tools/drill-costume.png' })
  await drill.click()
  assert.equal(await bit.count(), 0)
  await p.waitForFunction((base) => document.querySelector('#costume').toDataURL() === base, base)
  await drill.click()
  await draft.locator('[data-rule="ore"] input').waitFor()
  await draft.getByRole('button', { name: 'Применить «Распил»' }).click()
  for (const key of ['drillProgress', 'ore', 'drillIdle', 'drillOverheat', 'drillFull']) {
    assert.equal(await draft.locator('[data-rule="' + key + '"] select').inputValue(), 'own')
  }
  await draft.locator('[data-rule="drillFull"] select').selectOption('off')
  if (process.env.PREVIEW)
    await draft.locator('.drill-rules').screenshot({ path: '.tools/drill-rules.png' })
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.keyboard.press('Escape')
  await p.click('[data-view=world]')
  const rules = p.locator('#world-rules')
  await rules.getByLabel('Правила обучения', { exact: true }).selectOption('3')
  await rules.locator('.drill-rules summary').click()
  assert.equal(await rules.locator('[data-rule="drillFull"] select').inputValue(), 'off')
  assert.equal(await rules.locator('[data-rule="drillProgress"] output').textContent(), '0.3')
  await rules.locator('.drill-rules').getByRole('button', { name: 'Как в мире' }).click()
  assert.equal(await rules.locator('[data-rule="drillProgress"] select').inputValue(), 'inherit')
  assert.deepEqual(errors, [])
  console.log('Drill preset, per-species opt-out, release and inheritance OK')
} finally {
  await close()
}
