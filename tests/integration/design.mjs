import assert from 'node:assert/strict'
import { launch } from './launch.mjs'
const { browser, url, close } = await launch()
const errors = []
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  p.setDefaultTimeout(5000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(url)
  await p.waitForSelector('#toggle:enabled')
  const click = async (selector) => {
    await p.click(selector)
    await p.waitForTimeout(100)
  }
  const capture = async (name) => {
    if (process.env.PREVIEW) await p.screenshot({ path: '.tools/' + name + '.png' })
  }
  await click('#theme')
  await p.reload()
  await p.waitForSelector('#toggle:enabled')
  assert.equal(await p.locator('html').getAttribute('data-field'), 'light')
  await capture('light')
  await click('#theme')
  await click('#brush')
  assert.equal(await p.isVisible('#scores'), false)
  await capture('brush')
  await p.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.snap = s
      ingest(s)
    }
  })
  await p.click('#labBrushes [data-add=empty]')
  await p.waitForFunction(() => window.snap?.env.id.startsWith('empty-'))
  await p.dragAndDrop('#brushGrid [data-tool=material]', '#view', { targetPosition: { x: 690, y: 400 } })
  await p.waitForFunction(() => window.snap.loot.length === 1)
  await p.click('#brushGrid [data-tool=look]')
  await p.selectOption('#brushWorld', { index: 0 })
  await p.waitForFunction(() => !window.snap.env.id.startsWith('empty-'))
  await click('#brush')
  await click('.tabs button:last-child')
  await capture('compare')
  await click('.tabs button:first-child')
  await click('#focus')
  assert.equal(await p.isVisible('#dock'), false)
  await click('#focus')
  await click('[data-view=catalog]')
  await p.waitForSelector('#tree:not([hidden])')
  assert.equal(await p.isVisible('#dock'), false)
  await click('[data-view=catalog]')
  await p.waitForSelector('#dock.catalog')
  await click('[data-view=world]')
  await p.waitForSelector('#dock.wide')
  await capture('world')
  await click('[data-view=catalog]')
  await p.waitForSelector('#tree:not([hidden])')
  await click('[data-view=catalog]')
  await p.waitForSelector('#tree', { state: 'hidden' })
  await click('#toggle')
  await click('#presets button:nth-child(2)')
  await p.waitForSelector('#presets button:nth-child(2)[aria-pressed=true]')
  await p.waitForTimeout(3000)
  await capture('running')
  await click('[data-view=monitor]')
  await p.waitForSelector('#monitor:not([hidden])')
  await capture('monitor')
  assert.deepEqual(errors, [])
  console.log('Theme, brushes, compare, focus, catalog, world, speed, monitor OK')
} finally {
  await close()
}
