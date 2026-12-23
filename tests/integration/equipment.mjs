import assert from 'node:assert/strict'
import { launch } from './launch.mjs'
const { browser, url, close } = await launch()
const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
p.on('pageerror', (e) => {
  errors.push(e.message)
  console.error(e.message)
})
p.setDefaultTimeout(6000)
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
  await p.click('#editor .sensor-select[data-sensor=body]')
  await p.click('#signals-body .wire[data-index="54"]')
  await p.fill('#editor .pop input', '4')
  await p.locator('#editor .node.pin').filter({ hasText: 'Точка' }).first().click()
  await p.click('#signals-point .signal-all')
  const gear = p.locator('#equipment')
  await gear.locator('summary').filter({ hasText: 'Ближний круг' }).click()
  await gear.locator('[data-parameter=ring]').evaluate((el) => {
    el.value = '136'
    el.dispatchEvent(new Event('input'))
  })
  await gear.locator('[data-parameter=scan-ring]').selectOption('5')
  await gear.locator('[data-parameter=hz]').selectOption('4')
  if (await p.isHidden('#pointSource'))
    await gear.locator('summary').filter({ hasText: 'Точка' }).click()
  await p.selectOption('#pointSource', 'scout')
  await p.selectOption('#pointSource', 'home')
  await p.screenshot({ path: '.tools/gear.png' })
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => window.snap?.species[3]?.body.kit?.ring === 136)
  await p.keyboard.press('Escape')
  await p.click('#swarm')
  await p.click('#placeHome')
  await p.mouse.click(740, 450)
  await p.waitForFunction(() => window.snap.home)
  await p.click('#leaveLab')
  await p.evaluate(() => window.arena.followTank(window.snap.tanks.find((t) => t.species === 3).id))
  await p.waitForSelector('#sense-inputs canvas[data-gauge=point]')
  await p.waitForFunction(
    () =>
      window.snap.telemetry.hz === 4 &&
      window.snap.telemetry.inputs.find((x) => x.index === 93)?.value === 1,
  )
  assert.equal(await p.evaluate(() => window.snap.species[3].body.kit.scans.ring), 5)
  await p.screenshot({ path: '.tools/point.png' })
  await p.click('#senseExit')
  await p.click('[data-view=edit]')
  await p.selectOption('#editor #designFamily', 'courier')
  assert.equal(await p.locator('.weight-opt input').isChecked(), true)
  await gear.locator('summary').filter({ hasText: 'Броня' }).click()
  await p.getByLabel('Комплект брони').selectOption('front')
  assert.equal(await gear.getByText(/Броня защищает только сверху карты/).count(), 1)
  const command = (name) => p.locator('.schema .commands').getByRole('button', { name, exact: true })
  assert.equal(await command('Мощность пилы').isDisabled(), true)
  await command('Пила').click()
  await command('Мощность пилы').click()
  await p.click('.sensor-select[data-sensor=field]')
  await p.click('#signals-field .signal-all')
  await p.click('.sensor-select[data-sensor=operator]')
  await p.click('#signals-operator .signal-all')
  assert.equal(await p.locator('.weight-opt input').isChecked(), true)
  await p.screenshot({ path: '.tools/gear-extension.png' })
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => window.snap.species[4]?.name === 'Курьер')
  const extended = await p.evaluate(() => window.snap.species[4].body)
  assert.equal(extended.kit.armor, 'front')
  assert.ok(extended.wires.includes(123))
  assert.ok(extended.wires.includes(124))
  assert.deepEqual(extended.wires.filter(i => i >= 125), [125, 126, 127, 128, 129, 130])
  assert.ok(extended.outputs.includes('drillPower'))
  await p.keyboard.press('Escape')
  await p.evaluate(() => window.arena.followTank(window.snap.tanks.find((t) => t.species === 4).id))
  await p.waitForSelector('#sense-inputs canvas[data-gauge=field]', { state: 'attached' })
  await p.click('#tankEyes')
  const field = p.locator('#eyes article:has(canvas[data-sensor=field])')
  await field.locator('button').click()
  await field.locator('.signal-table').waitFor()
  assert.equal(await field.locator('[data-input]').count(), 18)
  await p.click('#eyeTeach')
  await p.waitForFunction(() => window.snap.teacher === window.snap.telemetry.id)
  if (await p.evaluate(() => window.snap.paused)) await p.keyboard.press('Space')
  await p.keyboard.down('Shift')
  await p.keyboard.down('b')
  await p.waitForFunction(() => {
    const actions = window.snap.telemetry.actions
    return (
      actions.find((a) => a.key === 'drill')?.value === 1 &&
      actions.find((a) => a.key === 'drillPower')?.value === 0 &&
      window.snap.tanks.find((t) => t.id === window.snap.teacher)?.sawPower === 0.5
    )
  })
  await p.keyboard.up('Shift')
  await p.waitForFunction(
    () =>
      window.snap.telemetry.actions.find((a) => a.key === 'drillPower')?.value === 1 &&
      window.snap.tanks.find((t) => t.id === window.snap.teacher)?.sawPower === 1,
  )
  await p.keyboard.up('b')
  await p.waitForFunction(
    () => window.snap.tanks.find((t) => t.id === window.snap.teacher)?.sawPower === 0,
  )
  assert.deepEqual(errors, [])
  console.log('Equipment, scan rates, point and home OK')
} catch (e) {
  await p.screenshot({ path: '.tools/gearFail.png' })
  throw e
} finally {
  await close()
}
