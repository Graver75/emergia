import { launch } from './launch.mjs'
import assert from 'node:assert/strict'
const { browser, url, close } = await launch()
const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
const errors = []
p.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e.message)
})
p.setDefaultTimeout(12000)
const ui = p.locator('.na-dialog')
const action = (name) => ui.getByRole('button', { name }).first().click()
const widthCheck = async () =>
  assert.ok(
    await ui.evaluate((e) => e.clientWidth >= e.querySelector('.na-content').scrollWidth - 2),
    'overflow',
  )
try {
  await p.goto(url)
  await p.waitForSelector('#toggle:enabled')
  await p.click('[data-view=edit]')
  await p.getByRole('button', { name: 'Курьер', exact: true }).click()
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => document.querySelector('#model').options.length === 4)
  await p.keyboard.press('Escape')
  await p.evaluate(() => {
    window.arena.send({ op: 'save' })
    window.studio.openNet('species', 3)
  })
  await p.waitForSelector('#monitor .neuron')
  const change = p.getByRole('button', { name: 'Функции', exact: true })
  await change.click()
  await p.waitForSelector('.neuron[data-effect]')
  const quick = p.locator('.na-quick')
  const units = p.locator('.neuron[data-effect]')
  const full = quick.getByRole('button', { name: /Весь анализ/ })
  const check = quick.getByRole('button', { name: 'Проверить в заездах' })
  assert.equal(await units.count(), 6)
  const widths = await units.evaluateAll((items) =>
    items.map((item) => parseFloat(item.parentElement.style.getPropertyValue('--influence'))),
  )
  assert.equal(Math.max(...widths), 100)
  assert.ok(Math.min(...widths) < 100)
  await p.locator('.io-ball[data-kind="hid"] .io-val').first().click()
  assert.match(await quick.innerText(), /Нейрон №1/)
  await units.nth(2).click()
  assert.match(await quick.innerText(), /Нейрон №3/)
  assert.match(await quick.innerText(), /тяга к базе/)
  assert.equal(await quick.locator('.na-example b').count(), 2)
  await p.screenshot({ path: '.tools/na-monitor.png' })
  for (const [width, height] of [
    [1920, 1080],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height })
    await check.scrollIntoViewIfNeeded()
    assert.ok(await quick.evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await p.screenshot({ path: '.tools/na-quick-' + width + '.png' })
  }
  await p.setViewportSize({ width: 1366, height: 768 })
  await full.click()
  await ui.getByText('Анализ завершён').waitFor()
  await ui.locator('.na-unit[data-unit="n0.2"][aria-pressed=true]').waitFor()
  await widthCheck()
  await p.screenshot({ path: '.tools/na-panel.png' })
  await action(/Закрыть анализ/)
  await check.click()
  await ui.getByText(/Сравним заезды с нейроном/).waitFor()
  assert.equal(await ui.getByLabel('Режим анализа').inputValue(), 'standard')
  await ui.locator('.na-unit[data-unit="n0.2"][aria-pressed=true]').waitFor()
  await action(/Закрыть анализ/)
  assert.match(await quick.innerText(), /Нейрон №3/)
  await check.click()
  await action(/Запустить/)
  await ui.getByText('Анализ завершён').waitFor({ timeout: 60000 })
  await action(/Закрыть анализ/)
  await quick.getByText(/Успехи в испытаниях/).waitFor()
  assert.match(await quick.innerText(), /Нейрон №3/)
  assert.match(await units.nth(2).getAttribute('data-effect'), /^[+−=±]$/)
  assert.equal(await check.isVisible(), false)
  await p.screenshot({ path: '.tools/na-monitor-result.png' })
  await full.click()
  await ui.locator('.na-skill[open] .na-entry').first().click()
  await ui.getByLabel('Общая перемотка').waitFor()
  assert.equal(await ui.locator('canvas').count(), 2)
  await action(/Смотреть/)
  await p.waitForTimeout(300)
  await p.screenshot({ path: '.tools/na-compare.png' })
  await p.keyboard.press('Escape')
  await ui.locator('.na-inspect').waitFor()
  for (const [width, height] of [
    [1920, 1080],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height })
    await widthCheck()
    await p.screenshot({ path: '.tools/na-' + width + '.png' })
    if (width === 390) {
      await ui.locator('.na-unit').first().click()
      await ui.locator('.na-sheet-close').waitFor()
      await p.screenshot({ path: '.tools/na-sheet.png' })
      await ui.locator('.na-skill[open] .na-entry').first().click()
      await ui.getByLabel('Общая перемотка').waitFor()
      await widthCheck()
      await p.keyboard.press('Escape')
      await ui.locator('.na-sheet-close').click()
      await ui.locator('.na-sheet-toggle').click()
      await p.keyboard.press('Escape')
      assert.equal(await ui.locator('.na-inspect').isVisible(), false)
    }
  }
  await p.setViewportSize({ width: 1366, height: 768 })
  await ui.getByLabel('Режим анализа').selectOption('deep')
  await action(/Запустить/)
  await p.waitForTimeout(400)
  const start = Date.now()
  await action(/Пауза/)
  await ui
    .getByText(/Пауза ·/)
    .first()
    .waitFor()
  console.log('pause ms', Date.now() - start)
  await action(/Продолжить/)
  await ui.getByRole('button', { name: 'Пауза' }).waitFor()
  await action(/Пауза/)
  await ui
    .getByText(/Пауза ·/)
    .first()
    .waitFor()
  await action(/Закрыть анализ/)
  await p.evaluate(() => window.studio.openNet('species', 1))
  await p.waitForFunction(() => document.querySelector('.na-quick').hidden)
  assert.equal(await p.locator('.neuron[data-effect]').count(), 0)
  await p.reload()
  await p.waitForSelector('#toggle:enabled', { state: 'attached' })
  await p.waitForSelector('#monitor .neuron')
  await p.evaluate(() => window.studio.openNet('species', 3))
  await change.click()
  await p.locator('.neuron[data-effect]').first().waitFor()
  await full.click()
  const history = ui.getByLabel('Сохранённые расчёты')
  await p.waitForFunction(
    () => document.querySelector('[aria-label="Сохранённые расчёты"]')?.options.length >= 4,
  )
  await history.selectOption({ index: 1 })
  await ui
    .getByText(/Пауза ·/)
    .first()
    .waitFor()
  await action(/Отменить расчёт/)
  await ui.getByText('Серия на копии сети').waitFor()
  assert.deepEqual(errors, [])
  console.log('Functional analysis UI passed')
} catch (e) {
  console.log(
    await p.evaluate(async () => {
      const db = await new Promise(
        (r) => (indexedDB.open('emergia-neuron-analysis').onsuccess = (e) => r(e.target.result)),
      )
      return new Promise(
        (r) =>
          (db.transaction('jobs').objectStore('jobs').getAll().onsuccess = (e) =>
            r(e.target.result.map((x) => [x.header.hash.slice(0, 8), x.header.mode, x.status, x.done]))),
      )
    }),
  )
  console.error((await p.locator('.na-dialog, .na-quick').allTextContents()).join(' ').slice(0, 600))
  await p.screenshot({ path: '.tools/na-error.png' })
  throw e
} finally {
  await close()
}
