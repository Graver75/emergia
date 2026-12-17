import assert from 'node:assert/strict'
import { launch } from './launch.mjs'
const { browser, url, close } = await launch()
try {
  for (const goal of ['delivery', 'wall', 'ore']) {
    const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    p.setDefaultTimeout(7000)
    await p.goto(url)
    await p.waitForSelector('#toggle:enabled')
    await p.evaluate(() => {
      const ingest = window.arena.ingest
      window.arena.ingest = (s) => {
        window.snap = s
        ingest(s)
      }
    })
    await p.click('#options')
    await p.click('#assistant summary')
    await p.selectOption('#lessonGoal', goal)
    await p.click('#previewLesson')
    await p.waitForSelector('#confirmLesson:visible')
    assert.match(await p.innerText('#lessonReport'), /Гц/)
    await p.click('#confirmLesson')
    await p.waitForFunction(() => window.snap?.teacher != null && window.snap.paused)
    await p.keyboard.press('Space')
    await p.waitForFunction(() => window.snap.time > 0)
    assert.deepEqual(errors, [])
    console.log(goal, 'OK')
    await p.close()
  }
} finally {
  await close()
}
