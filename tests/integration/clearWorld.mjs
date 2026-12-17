import { launch } from './launch.mjs'
import assert from 'node:assert/strict'

const { browser, url, close } = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('dialog', (dialog) => dialog.accept())
  await page.goto(url)
  await page.waitForSelector('#toggle:enabled')
  await page.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.testSnapshot = s
      ingest(s)
    }
  })
  await page.click('[data-view=world]')
  await page.getByRole('button', { name: 'Полностью очистить мир' }).click()
  await page.waitForFunction(() => window.testSnapshot?.species.length === 0)
  const state = await page.evaluate(() => window.testSnapshot)
  assert.equal(state.paused, true)
  assert.equal(state.walls.length, 0)
  assert.equal(state.tanks.length, 0)
  assert.equal(state.home, null)
  assert.deepEqual(errors, [])
  console.log('World clear button OK')
} finally {
  await close()
}
