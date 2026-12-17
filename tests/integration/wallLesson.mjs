import { launch } from './launch.mjs'
import assert from 'node:assert/strict'
const { browser, url, close } = await launch()
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  p.setDefaultTimeout(9000)
  p.on('pageerror', console.error)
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
  await p.getByRole('button', { name: 'Последователь', exact: true }).click()
  await p.click('.sensor-select[data-sensor=lidar]')
  await p.locator('[data-sensor=lidar] .signal-all').click()
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => window.snap?.species[3]?.body.wires.includes(105))
  await p.keyboard.press('Escape')
  await p.evaluate(() => window.arena.followTank(window.snap.tanks.find((t) => t.species === 3).id))
  await p.click('#wallTrials summary')
  await p.click('#wallLab')
  await p.waitForFunction(() => window.snap.walls.length === 5 && window.snap.teacher != null)
  await p.click('#lessonSettings summary')
  assert.equal(await p.isChecked('#mirror'), true)
  await p.uncheck('#mirror')
  await p.waitForFunction(() => !window.snap.species[0].demo.practice.mirror)
  await p.click('#toggle')
  await p.keyboard.down('w')
  await p.waitForFunction(() => window.snap.ticks >= 30)
  await p.keyboard.up('w')
  await p.click('#toggle')
  await p.click('#demonstrate')
  await p.waitForFunction(() => window.snap.teacher == null)
  await p.evaluate(() => window.arena.followTank(window.snap.tanks[0].id))
  await p.locator('#wallTrials').evaluate((el) => (el.open = true))
  await p.click('#wallCompare')
  await p.waitForFunction(() => document.querySelector('#wallScore').textContent.includes('из 100'), null, {
    timeout: 30000,
  })
  console.log(await p.textContent('#wallScore'))
} finally {
  await close()
}
