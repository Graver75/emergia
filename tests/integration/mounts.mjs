import { launch } from './launch.mjs'
import assert from 'node:assert/strict'
const { browser, url, close } = await launch()
try {
  const p = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const errors = []
  p.on('pageerror', (err) => errors.push(err.message))
  p.setDefaultTimeout(5000)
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
  await p.getByRole('button', { name: 'Курьер', exact: true }).click()
  await p.uncheck('.weight-opt input')
  await p.getByText('Модули корпуса', { exact: true }).click()
  await p.click('[data-module=collector]')
  await p.click('[data-switch=mount1]')
  await p.check('#equipment label:has-text("Аккумулятор модулей") input')
  await p.click('button[data-socket="1"]')
  await p.click('[data-module=drive]')
  await p.click('[data-switch=mount2]')
  await p.click('button[data-socket="2"]')
  await p.click('[data-module=compute]')
  await p.locator('#editor .stage').evaluate((x) => (x.scrollTop = 0))
  await p.waitForTimeout(300)
  await p.screenshot({ path: '.tools/mounts.png' })
  await p.click('.route-preset')
  await p.getByRole('button', { name: 'Путь', exact: true }).click()
  assert.equal(await p.locator('[data-rule=pointProgress] output').innerText(), '2')
  await p.screenshot({ path: '.tools/route.png' })
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => window.snap?.species[3]?.overrides.pointProgress === 2)
  assert.deepEqual(await p.evaluate(() => window.snap.species[3].body.kit.mounts), [
    'collector',
    'drive',
    'compute',
    null,
  ])
  assert.deepEqual(await p.evaluate(() => window.snap.species[3].body.outputs.slice(-2)), [
    'mount1',
    'mount2',
  ])
  assert.equal(await p.evaluate(() => window.snap.species[3].body.kit.battery), true)
  await p.keyboard.press('Escape')
  await p.evaluate(() => window.arena.followTank(window.snap.tanks.find((t) => t.species === 3).id))
  await p.click('#demonstrate')
  await p.waitForFunction(() => window.snap.teacher != null)
  if (await p.evaluate(() => window.snap.paused)) await p.click('#toggle')
  for (const key of [1, 2]) {
    await p.keyboard.down('Digit' + key)
    await p.waitForFunction(
      (key) => window.snap.tanks.find((t) => t.id === window.snap.teacher)?.activePods === key,
      key,
    )
    await p.keyboard.up('Digit' + key)
    await p.waitForFunction(
      () => window.snap.tanks.find((t) => t.id === window.snap.teacher)?.activePods === 0,
    )
  }
  assert.deepEqual(errors, [])
  console.log('Route preset, multiple mounts and release OK')
} finally {
  await close()
}
