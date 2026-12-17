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
  await p.getByRole('button', { name: 'добытчик', exact: true }).click()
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
  await p.getByRole('button', { name: 'Курьер', exact: true }).click()
  assert.equal(await p.locator('.weight-opt input').isChecked(), true)
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => window.snap.species[4]?.name === 'Курьер')
  assert.deepEqual(errors, [])
  console.log('Equipment, scan rates, point and home OK')
} catch (e) {
  await p.screenshot({ path: '.tools/gearFail.png' })
  throw e
} finally {
  await close()
}
