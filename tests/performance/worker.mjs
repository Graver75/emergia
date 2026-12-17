import assert from 'node:assert/strict'
import { launch } from '../integration/launch.mjs'
import { writeFile } from 'node:fs/promises'
const { browser, url, close } = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(String(e)))
  page.on('websocket', () => errors.push('WebSocket'))
  await page.goto(url)
  await page.locator('#toggle:enabled').waitFor()
  const start = Date.now()
  await page.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.state = s
      if (s.ticks >= 108000 && !s.paused) window.worldSend({ op: 'stop' })
      ingest(s)
    }
    window.worldSend({ op: 'speed', speed: 40 })
  })
  const rows = []
  for (let i = 1; i <= 6; i++) {
    await page.waitForFunction((t) => window.state?.ticks >= t, i * 18000, { timeout: 150000 })
    const row = await page.evaluate(() => ({
      ticks: window.state.ticks,
      updates: window.state.updates,
      deaths: window.state.species.map((g) => g.deaths),
      mainHeap: performance.memory.usedJSHeapSize,
    }))
    rows.push({ ...row, elapsed: (Date.now() - start) / 1000 })
    console.log(JSON.stringify(rows.at(-1)))
  }
  await page.waitForFunction(
    () => window.state?.paused && document.querySelector('#status').textContent.includes('Сохранено'),
  )
  await page.reload()
  await page.locator('#toggle:enabled').waitFor()
  const saved = await page.locator('#metrics').getAttribute('title')
  assert.ok(parseInt(saved, 10) >= 108000)
  assert.deepEqual(errors, [])
  await writeFile(
    'tests/performance/worker.json',
    JSON.stringify({ browser: browser.version(), saved, rows }, null, 2),
  )
} finally {
  await close()
}
