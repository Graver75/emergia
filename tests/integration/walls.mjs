import assert from 'node:assert/strict'
import { launch } from './launch.mjs'
const { browser, url, close } = await launch()
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message)
  })
  p.setDefaultTimeout(5000)
  await p.addInitScript(() => {
    const original = CanvasRenderingContext2D.prototype.fillText
    CanvasRenderingContext2D.prototype.fillText = function (text, x, y, ...args) {
      if (text === 'Стена') window.brushPos = [x, y]
      return original.call(this, text, x, y, ...args)
    }
  })
  await p.goto(url)
  await p.waitForSelector('#toggle:enabled')
  await p.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.snap = s
      ingest(s)
    }
    window.arena.send({ op: 'env', add: 'empty', side: 2048 })
  })
  await p.waitForFunction(() => window.snap?.arena === 2048)
  await p.click('#brush')
  await p.waitForFunction(() => window.brushPos)
  const [x, y] = await p.evaluate(() => window.brushPos)
  await p.mouse.click(x, y)
  await p.mouse.move(660, 320)
  await p.mouse.down()
  await p.mouse.move(730, 320, { steps: 2 })
  await p.mouse.up()
  await p.waitForFunction(() => window.snap.walls.length >= 5)
  await p.click('#brush')
  await p.click('[data-view=edit]')
  await p.click('.sensor-select[data-sensor=lidar]')
  await p.locator('[data-sensor=lidar] .signal-all').click()
  await p.waitForSelector('[data-parameter=lidar]', { state: 'attached' })
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => window.snap.species.some((g) => g.body.wires.includes(105)))
  assert.deepEqual(errors, [])
  console.log('Wall brush, lidar editor and release OK')
} finally {
  await close()
}
