import { launch } from './launch.mjs'
import assert from 'node:assert/strict'
const { browser, url, close } = await launch()
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  p.setDefaultTimeout(6000)
  const errors = []
  p.on('pageerror', (err) => errors.push(err.message))
  await p.goto(url)
  await p.waitForSelector('#toggle:enabled')
  await p.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.snap = s
      ingest(s)
    }
  })
  await p.click('[data-view=world]')
  await p.selectOption('.env-make select', '4096')
  await p.fill('.env-make input', 'Большая карта')
  await p.click('.env-make button')
  await p.waitForFunction(() => window.snap?.arena === 4096 && window.snap.env.name === 'Большая карта')
  await p.evaluate(() => window.arena.send({ op: 'home', place: { x: 4000, y: 3000 } }))
  await p.waitForFunction(() => window.snap.home?.x === 4000)
  await p.evaluate(() => window.arena.send({ op: 'restart' }))
  await p.waitForFunction(() => window.snap.arena === 4096 && window.snap.home?.y === 3000)
  await p.evaluate(() => window.arena.send({ op: 'env', key: window.snap.envs[0].id }))
  await p.waitForFunction(() => window.snap.arena === 1600)
  const send = (...messages) => p.evaluate(list => list.forEach(m => window.arena.send(m)), messages)
  await send({ op: 'pause', paused: true })
  await p.waitForFunction(() => window.snap.paused)
  const [first, second] = await p.evaluate(() => window.snap.envs.map(e => e.id))
  const checkOther = async (parallel) => {
    const before = await p.evaluate(() => window.snap.ticks)
    await send({ op: 'env', key: second })
    await p.waitForFunction(id => window.snap.env.id === id, second)
    assert.equal(await p.evaluate(() => window.snap.envs[0].on), false)
    if (parallel) await send({ op: 'env', key: first, enabled: true })
    const start = await p.evaluate(() => window.snap.ticks)
    await send({ op: 'start' })
    await p.waitForFunction(t => window.snap.ticks >= t + 15, start)
    await send({ op: 'pause', paused: true }, { op: 'env', key: first })
    await p.waitForFunction(id => window.snap.env.id === id && window.snap.paused, first)
    const elapsed = await p.evaluate(() => window.snap.ticks) - before
    if (parallel) assert.ok(elapsed >= 15)
    else assert.equal(elapsed, 0)
  }
  await checkOther(false)
  await checkOther(true)
  await checkOther(false)
  assert.deepEqual(errors, [])
  console.log('World creation, far home, restart and switching OK')
} finally {
  await close()
}
