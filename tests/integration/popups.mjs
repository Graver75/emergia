import { launch } from './launch.mjs'
import assert from 'node:assert/strict'
const { browser, url, close } = await launch()
try {
  const p = await browser.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await p.waitForSelector('#toggle:enabled')
  await p.evaluate(() => {
    const original = CanvasRenderingContext2D.prototype.fillText
    window.labels = {}
    CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
      if (this.canvas.id === 'view' && /[+−]2$/.test(text)) window.labels[text] = this.fillStyle
      return original.call(this, text, ...args)
    }
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      const [a, b] = s.tanks
      s.popups = [
        { id: a.id, amount: 2, reason: 'материал', time: s.time },
        { id: a.id, amount: -2, reason: 'урон', time: s.time },
        { id: b.id, amount: 2, reason: 'markerToward', time: s.time },
      ]
      ingest(s)
    }
    window.arena.send({ op: 'budget', speed: 65 })
  })
  for (const focus of [false, true]) {
    if (focus)
      await p.evaluate(() => {
        window.labels = {}
        document.body.classList.add('focus')
      })
    await p.waitForFunction(
      () => window.labels['материал +2'] && window.labels['урон −2'] && window.labels['к маркеру +2'],
      null,
      { timeout: 4000 },
    )
    const labels = await p.evaluate(() => window.labels)
    assert.equal(labels['материал +2'], '#65f397')
    assert.equal(labels['урон −2'], '#ff7777')
  }
  assert.deepEqual(errors, [])
  console.log('Both signs and two tanks in overview and focus OK')
} finally {
  await close()
}
