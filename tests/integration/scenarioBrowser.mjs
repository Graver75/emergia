import { chromium } from 'playwright'
import { launch } from './launch.mjs'
import assert from 'node:assert/strict'
const server = process.env.SCENARIO_URL ? null : await launch()
const browser = server?.browser ?? (await chromium.launch())
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  page.setDefaultTimeout(20000)
  const errors = []
  page.on('dialog', (d) => d.accept())
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  await page.goto(process.env.SCENARIO_URL || server.url, {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  })
  await page.waitForSelector('#toggle:enabled')
  await page.click('#brush')
  await page.click('#brushScenario')
  const dialog = page.locator('.scene-lab')
  const hint = dialog.locator('.scene-hint')
  const cargo = dialog.getByLabel('Материал ◆')
  const click = async (name) => dialog.getByRole('button', { name, exact: true }).click()
  await cargo.fill('8')
  await cargo.press('Tab')
  await page.screenshot({ path: '.tools/scenario-editor.png' })
  assert.match(await dialog.innerText(), /Мешок · 8 \/ 12/)
  await click('Сохранить')
  await hint.filter({ hasText: 'Сохранено' }).waitFor()
  await cargo.fill('9')
  await cargo.press('Tab')
  assert.match(await dialog.innerText(), /Мешок · 9 \/ 12/)
  await click('↶')
  assert.match(await dialog.innerText(), /Мешок · 8 \/ 12/)
  await click('Показать маршрут')
  await page.keyboard.down('KeyD')
  await page.waitForTimeout(600)
  await page.keyboard.up('KeyD')
  await click('Завершить показ')
  assert.match(await hint.innerText(), /Записано примеров/)
  await click('Обучить и проверить')
  await hint.filter({ hasText: 'Готово' }).waitFor({ timeout: 30000 })
  assert.match(await dialog.innerText(), /Проверка копии/)
  await page.screenshot({ path: '.tools/scenario-checks.png' })
  await click('Сохранить дочернюю версию')
  await Promise.race([
    hint.filter({ hasText: 'Найди версию' }).waitFor(),
    dialog
      .locator('.scene-hint.warn')
      .waitFor()
      .then(async () => {
        throw Error(await hint.innerText())
      }),
  ])
  const tree = await page.evaluate(() => window.speciesTree.catalog())
  const child = tree.nodes.find((n) => n.training?.summary?.includes('проверено'))
  assert.ok(child?.parents.length === 1 && tree.nodes.some((n) => n.id === child.parents[0]))
  await click('Закрыть')
  await page.reload()
  await page.waitForSelector('#toggle:enabled')
  await page.evaluate(() => window.openDiagnosticScenario({ title: 'Контроль' }))
  await dialog.locator('#scene-library option').nth(3).waitFor({ state: 'attached' })
  await dialog.locator('#scene-library').selectOption({ index: 3 })
  await page.waitForFunction(() =>
    document.querySelector('.scene-lab .scene-side').innerText.includes('8 / 12'),
  )
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: '.tools/scenario-phone.png' })
  assert.equal(await dialog.evaluate((el) => el.scrollWidth === el.clientWidth), true)
  await click('Закрыть')
  assert.deepEqual(errors, [])
  console.log('Сценарии · старт 8/12, показ, обучение, независимые старты, сохранение, телефон OK')
} finally {
  if (server) await server.close()
  else await browser.close()
}
