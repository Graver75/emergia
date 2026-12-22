import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
try {
  const page = await browser.newPage()
  await page.setContent(
    '<body data-expedition><div id="monitor"></div><canvas width="512" height="512"></canvas>',
  )
  await page.addScriptTag({ path: 'web/studio.js' })
  const samples = await page.evaluate(() => {
    const ctx = document.querySelector('canvas').getContext('2d', { willReadFrequently: true })
    const explored = new Uint8Array(64 * 64)
    const fog = { explored, sources: [{ x: 8, y: 8, r: 64 }], revision: 1 }
    const snap = { arena: 1024, fog, tanks: [], colors: ['#ff0000'], walls: [7 * 32 + 3] }
    const paint = () => window.monitor.paintRadar(ctx, snap, [], 0.5, 0, 0)
    const color = (x, y) => Array.from(ctx.getImageData(x / 2, y / 2, 1, 1).data)
    const wall = () => color(104, 232)
    paint()
    const hidden = wall()
    const corners = [
      [8, 8],
      [1016, 8],
      [8, 1016],
      [1016, 1016],
    ].map((p) => color(...p))
    explored[(232 >> 4) * 64 + (104 >> 4)] = 1
    fog.revision++
    paint()
    const dim = wall()
    snap.tanks.push({ x: 104, y: 232, selectable: false, species: 0 })
    snap.loot = [{ x: 104, y: 232, kind: 'spore' }]
    snap.bullets = [{ x: 104, y: 232 }]
    snap.living = { mobs: [{ x: 104, y: 232, hp: 1, r: 5 }] }
    paint()
    const hiddenObjects = wall()
    fog.sources.push({ x: 104, y: 232, r: 64 })
    paint()
    const visibleObjects = wall()
    snap.tanks = snap.bullets = snap.loot = []
    snap.living = null
    paint()
    const lit = wall()
    fog.sources.length = 0
    paint()
    const moved = wall()
    delete snap.fog
    paint()
    return { hidden, corners, dim, hiddenObjects, visibleObjects, lit, moved, lab: wall() }
  })
  assert(samples.corners.every((c) => c[2] > samples.hidden[2]))
  assert(samples.hidden[2] < samples.dim[2] && samples.dim[2] < samples.lit[2])
  assert.deepEqual(samples.dim, samples.hiddenObjects)
  assert.notDeepEqual(samples.dim, samples.visibleObjects)
  assert.deepEqual(samples.dim, samples.moved)
  assert.deepEqual(samples.lit, samples.lab)

  const bundle = await build({
    entryPoints: ['src/episodes/field.js'],
    format: 'iife',
    globalName: 'episode',
    bundle: true,
    write: false,
  })
  await page.addScriptTag({ content: bundle.outputFiles[0].text })
  const replay = await page.evaluate(() => {
    const canvas = document.querySelector('canvas')
    canvas.style.width = canvas.style.height = '620px'
    const ctx = canvas.getContext('2d')
    const rendered = []
    window.tankArt = { paint: (_ctx, p) => rendered.push(p.x) }
    const spec = { inputs: ['ring'], outputs: [], kit: { ring: 64 }, color: [0, 0, 0] }
    const frames = [8, 152, 8].map((x, k) => ({
      k,
      pilots: [],
      poses: [[1, x, 8, 0], [2, 2040, 8, 0], [3, 208, 8, 0]],
      loot: [],
    }))
    const clip = {
      tank: 1,
      models: [{ spec }],
      actors: { 1: { owner: 0, version: 0 }, 2: { owner: 1, spec }, 3: { owner: 1, spec } },
      bases: [{ x: 900, y: 900 }],
      world: { side: 2048, walls: [5], ores: [] },
      frames,
    }
    const paint = (c, i) => {
      rendered.length = 0
      window.episode.field(canvas, c, frames[i], [], 'white', [8, 8])
      return { blue: ctx.getImageData(478, 310, 1, 1).data[2], units: rendered.slice() }
    }
    const unknown = paint(clip, 0)
    const lit = paint(clip, 1)
    const remembered = paint(clip, 2)
    const rewind = paint(clip, 0)
    const lab = paint({ ...clip, frames: undefined }, 0)
    return { unknown, lit, remembered, rewind, lab }
  })
  assert(replay.unknown.blue < replay.remembered.blue && replay.remembered.blue < replay.lit.blue)
  assert.deepEqual(replay.unknown, replay.rewind)
  assert.deepEqual(replay.unknown.units, [0, -16])
  assert.deepEqual(replay.lit.units, [144, 200])
  assert.equal(replay.lab.units.length, 3)
} finally {
  await browser.close()
}
