import assert from 'node:assert/strict'
import { launch } from './launch.mjs'
const { browser, url, close } = await launch()
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  const attach = () =>
    p.evaluate(() => {
      const ingest = window.arena.ingest
      window.arena.ingest = (s) => {
        window.snap = s
        ingest(s)
      }
      window.arena.send({ op: 'budget', speed: 65 })
    })
  p.on('pageerror', console.error)
  await p.goto(url)
  await p.waitForSelector('#toggle:enabled')
  await attach()
  await p.click('[data-view=edit]')
  await p.getByRole('button', { name: 'Последователь', exact: true }).click()
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => window.snap?.species[3]?.overrides?.markerToward === 1)
  await p.keyboard.press('Escape')
  await p.evaluate(() => window.arena.followTank(window.snap.tanks.find((t) => t.species === 3).id))
  await p.click('#demonstrate')
  await p.check('#protect')
  await p.waitForFunction(() => window.snap.telemetry?.hz === 10)
  await p.waitForFunction(() => window.snap.lessonSettings.immortal)
  await p.click('#toggle')
  await p.evaluate(() => {
    const wrap = (d) => (d > 800 ? d - 1600 : d < -800 ? d + 1600 : d)
    window.lessonTimer = setInterval(() => {
      const s = window.snap,
        t = s.tanks.find((t) => t.id === s.teacher)
      if (!t) return
      const a = (s.ticks / 60) * 0.21,
        x = 800 + 390 * Math.cos(a),
        y = 800 + 390 * Math.sin(a)
      const dx = wrap(x - t.x),
        dy = wrap(y - t.y)
      const key = (v) => (Math.abs(v) < 0.36 * Math.hypot(dx, dy) ? 0 : Math.sign(v))
      window.arena.send({ op: 'marker', x, y })
      window.arena.send({ op: 'control', control: { fx: key(dx), fy: key(dy) } })
    }, 100)
  })
  await p.waitForFunction(() => window.snap.ticks >= 7200, null, { timeout: 165000 })
  await p.evaluate(() => clearInterval(window.lessonTimer))
  await p.click('#toggle')
  await p.waitForFunction(() => window.snap.paused)
  const read = () =>
    p.evaluate(() => {
      const s = window.snap,
        d = s.species[3].demo
      return {
        ticks: s.ticks,
        updates: s.updates,
        examples: d.count,
        lessons: d.version,
        received: d.sent,
        teacher: s.teacher,
        marker: s.marker.active,
      }
    })
  const before = await read()
  assert.ok(
    before.examples > 1150 && before.lessons >= 55 && before.received > 0 && before.teacher != null,
  )
  await p.click('#options')
  await p.click('#save')
  await p.waitForFunction(() => document.getElementById('status').textContent.includes('Сохранено'))
  await p.reload()
  await p.waitForSelector('#toggle:enabled', { timeout: 10000 }).catch(async (e) => {
    console.error(await p.locator('#status').textContent())
    throw e
  })
  await attach()
  await p.waitForFunction(() => window.snap?.species[3])
  const after = await read()
  assert.deepEqual(after, { ...before, teacher: null })
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ before, after, errors }))
} finally {
  await close()
}
