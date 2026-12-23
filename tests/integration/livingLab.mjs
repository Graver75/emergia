import assert from 'node:assert/strict'
import { launch } from './launch.mjs'

const { browser, url, close } = await launch()
const page = await browser.newPage({ viewport: { width: 1600, height: 950 } })
page.setDefaultTimeout(12000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const screen = async (name) => {
  if (process.env.PREVIEW) await page.screenshot({ path: '.tools/living-lab-' + name + '.png' })
}
try {
  await page.goto(url)
  await page.waitForSelector('#toggle:enabled')
  await page.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.labFrame = s
      ingest(s)
    }
    const { drawLiving, drawVein } = window.livingView
    window.livingView.drawLiving = (...args) => {
      drawLiving(...args)
      window.lastLivingTick = args[2]
    }
    window.livingView.drawVein = (...args) => {
      drawVein(...args)
      window.lastVein = args[1].length
    }
  })
  await page.evaluate(() => {
    for (const x of [784, 800, 816]) window.arena.send({ op: 'place', kind: 'ore', x, y: 640 })
  })
  await page.waitForFunction(() => window.lastVein >= 3 && window.labFrame && !window.labFrame.living)
  await screen('free-ore')
  const burst = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 120
    const ctx = canvas.getContext('2d')
    const cut = { x: 60, y: 60, tick: 20 }
    const draw = (tick) => {
      ctx.clearRect(0, 0, 120, 120)
      window.livingView.drawOreBreak(ctx, cut, tick, 1)
      return canvas.toDataURL()
    }
    const blank = draw(19), first = draw(20), middle = draw(32)
    return [first !== blank, middle !== first, middle !== blank, draw(32) === middle, draw(52) === blank]
  })
  assert.ok(burst.every(Boolean))
  // Repeated snapshots, a mined tunnel, and a same-length edit in the lab.
  const cachedOre = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 80
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    const images = new Set()
    const draw = ctx.drawImage.bind(ctx)
    ctx.drawImage = (image, ...args) => {
      images.add(image)
      draw(image, ...args)
    }
    const points = [16, 32, 48, 64, 80, 96, 112].map((x) => ({ x, y: 30 }))
    const sample = (chunks, zoom = 1) => {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      window.livingView.drawVein(ctx, chunks, zoom)
      return [images.size, ctx.getImageData(64, 30, 1, 1).data[3] > 0]
    }
    const results = [sample(points), sample(structuredClone(points))]
    points.splice(3, 1)
    results.push(sample(points))
    points[2].x = 64
    results.push(sample(points), sample(points, 0.2), sample(points))
    return results
  })
  assert.deepEqual(cachedOre, [
    [1, true],
    [1, true],
    [2, false],
    [3, true],
    [4, true],
    [4, true],
  ])
  for (const [index, id] of ['cradle', 'belt', 'frontier', 'chase'].entries()) {
    await page.click('#options')
    const section = page.locator('#livingPractice')
    if (!(await section.evaluate((x) => x.open))) await section.locator('summary').click()
    await page.selectOption('#livingScenario', id)
    if (!index) await screen('settings')
    await page.evaluate(() => {
      delete window.lastLivingTick
      delete window.lastVein
    })
    await page.click('#openLiving')
    await page.waitForFunction(
      (i) =>
        window.labFrame?.env.id === 'living-' + i &&
        window.lastLivingTick === 0 &&
        (i === 1 ? window.lastVein > 100 : window.lastVein === 11),
      index + 1,
    )
    const start = await page.evaluate(() => window.labFrame)
    assert.equal(start.paused, true)
    assert.equal(start.tanks.length, 1)
    assert.equal(start.living.nests.length, id === 'frontier' ? 1 : 0)
    assert.equal(start.living.meteors.length, id === 'frontier' || id === 'chase' ? 0 : 1)
    if (id === 'chase') {
      assert.equal(start.loot.filter((m) => m.spores).length, 3)
      assert.equal(start.living.mobs.length, 0)
    }
    await screen(id)
    await page.click('#toggle')
    if (id === 'chase') {
      await page.waitForFunction(() =>
        window.labFrame.loot.some((m) => m.spores && m.vx < 0 && m.x < 728),
      )
    }
    await page.waitForFunction(() => window.lastLivingTick >= 190)
    await page.click('#toggle')
    await page.waitForFunction(() => window.labFrame.paused)
    const result = await page.evaluate(() => ({
      tick: window.lastLivingTick,
      pending: window.labFrame.living.meteors.length,
      veins: window.labFrame.ores.length,
      mobs: window.labFrame.living.mobs.length,
    }))
    assert.equal(result.pending, 0)
    if (id === 'cradle') assert.equal(result.veins, 3)
    if (id === 'frontier') assert.equal(result.mobs, 2)
    await screen(id + '-running')
    console.log(id, result)
  }
  assert.deepEqual(errors, [])
} catch (error) {
  console.error(errors)
  await screen('failure')
  throw error
} finally {
  await close()
}
