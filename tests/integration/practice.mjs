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
  await p.click('.route-preset')
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => window.snap?.species[3])
  await p.keyboard.press('Escape')
  await p.evaluate(() => window.arena.followTank(window.snap.tanks.find((t) => t.species === 3).id))
  await p.click('#deliveryTrials > summary')
  await p.click('#deliveryTrials details summary')
  await p.click('#flashDrill')
  await p.waitForFunction(() => window.snap?.drill?.flash && window.snap.teacher !== null)
  await p.click('#toggle')
  await p.waitForFunction(() => window.snap.drill.wait === 1)
  await p.keyboard.down('d')
  await p.waitForFunction(() => window.snap.drill.attempts === 1)
  await p.keyboard.up('d')
  await p.waitForFunction(() => window.snap.drill.wait === 1)
  await p.click('#demonstrate')
  await p.waitForFunction(() => window.snap.species[0].demo.practice.steps > 0)
  await p.click('#toggle')
  if (!(await p.isVisible('#compare'))) await p.click('#deliveryTrials > summary')
  await p.click('#compare')
  await p.waitForFunction(
    () => document.querySelector('#comparison').textContent.includes('/4 карт'),
    null,
    { timeout: 20000 },
  )
  await p.keyboard.down('c')
  await p.waitForFunction(() => window.snap.teacher !== null)
  await p.keyboard.up('c')
  await p.waitForFunction(() => window.snap.teacher === null)
  await p.screenshot({ path: '.tools/practice.png' })
  await p.click('[data-view=edit]')
  await p.getByRole('button', { name: 'Курьер', exact: true }).click()
  await p.click('#newCourierLesson')
  await p.waitForFunction(
    () =>
      window.snap.drill?.flash &&
      window.snap.teacher !== null &&
      window.snap.species[0].demo.count === 0,
  )
  assert.ok(await p.isHidden('#editor'))
  await p.screenshot({ path: '.tools/flash.png' })
  assert.deepEqual(errors, [])
  console.log('Practice copy, WASD, replay OK')
} finally {
  await close()
}
