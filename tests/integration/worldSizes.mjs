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
  assert.deepEqual(errors, [])
  console.log('World creation, far home, restart and switching OK')
} finally {
  await close()
}
