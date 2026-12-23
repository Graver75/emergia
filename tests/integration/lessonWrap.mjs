import assert from 'node:assert/strict'
import { launch } from './launch.mjs'

const { browser, url, close } = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url)
  await page.waitForSelector('#toggle:enabled')
  await page.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      if (window.fixture) return
      window.snap = s
      ingest(s)
    }
    window.pushFrame = ingest
  })
  await page.click('[data-view=edit]')
  await page.getByText('Выпустить на арену', { exact: true }).click()
  await page.waitForFunction(() => window.snap?.tanks.length)
  await page.keyboard.press('Escape')
  const id = await page.evaluate(() => {
    const tank = window.snap.tanks.at(-1)
    window.arena.followTank(tank.id)
    return tank.id
  })
  await page.click('#demonstrate')
  await page.waitForFunction((id) => window.snap.teacher === id, id)
  // Place material on all four sides of a single corner in the real lab renderer.
  const side = await page.evaluate((id) => {
    const s = (window.fixture = structuredClone(window.snap))
    const tank = s.tanks.find((t) => t.id === id)
    Object.assign(tank, { x: 0, y: 0 })
    s.tanks = [tank]
    s.paused = true
    s.time = -1
    s.loot = []
    for (const x of [100, s.arena - 100])
      for (const y of [100, s.arena - 100]) s.loot.push({ id: s.loot.length, x, y })
    window.pushFrame(s)
    window.arena.camera({ id, x: 0, y: 0, zoom: 1920 / innerWidth })
    return s.arena
  }, id)
  await page.waitForTimeout(200)
  const sample = () =>
    page.evaluate(() => {
      const ctx = document.querySelector('#view').getContext('2d')
      const samples = []
      for (const dx of [-100, 100])
        for (const dy of [-100, 100]) {
          const x = innerWidth / 2 + dx,
            y = innerHeight / 2 + dy
          samples.push({
            rgb: [...ctx.getImageData(x, y, 1, 1).data],
            point: window.arena.cssToWorld(x, y),
          })
        }
      return samples
    })
  for (const { rgb, point } of await sample()) {
    assert.ok(rgb[0] > 170 && rgb[1] > 100 && rgb[2] < 130, JSON.stringify({ rgb, point }))
    assert.ok(point.every((v) => Math.min(Math.abs(v - 100), Math.abs(v - side + 100)) < 1))
  }
  for (const [x, y] of [
    [side - 4, 0],
    [side - 4, side - 4],
    [4, 4],
  ]) {
    await page.evaluate(
      ([x, y]) => {
        const s = structuredClone(window.fixture)
        Object.assign(s.tanks[0], { x, y })
        window.pushFrame(s)
      },
      [x, y],
    )
    await page.waitForTimeout(180)
    const center = await page.evaluate(() => window.arena.cssToWorld(innerWidth / 2, innerHeight / 2))
    assert.ok(
      center.every((v) => Math.min(v, side - v) < 8),
      JSON.stringify(center),
    )
  }
  await page.evaluate(() => {
    const s = structuredClone(window.fixture)
    s.teacher = null
    s.mode = 'manual'
    window.pushFrame(s)
  })
  await page.waitForTimeout(200)
  assert.ok((await sample()).every(({ point }) => point.every((v) => v >= 0 && v < side)))
  await page.evaluate(() => window.arena.showWholeWorld())
  await page.waitForTimeout(900)
  assert.ok(await page.evaluate(() => window.arena.cssToWorld(0, 0)[0] < 0))
  assert.deepEqual(errors, [])
  console.log('Demonstration: four tiles, aiming, edge crossings, overview OK')
} finally {
  await close()
}
