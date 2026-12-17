import { launch } from './launch.mjs'
import assert from 'node:assert/strict'
const { browser, url, close } = await launch()
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  p.setDefaultTimeout(7500)
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e)
  })
  await p.goto(url)
  await p.waitForSelector('#toggle:enabled')
  await p.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.snap = s
      ingest(s)
    }
  })
  await p.click('[data-view=edit]')
  await p.getByRole('button', { name: 'Последователь', exact: true }).click()
  await p.locator('[aria-label="Функция слоя 1"]').selectOption('gru')
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => window.snap?.species[3]?.body.activations[0] === 'gru')
  await p.keyboard.press('Escape')
  await p.evaluate(() => window.arena.followTank(window.snap.tanks.find((t) => t.species === 3).id))
  await p.click('#memoryView summary')
  await p.click('#options')
  await p.selectOption('#mode', 'frozen')
  await p.click('#options')
  await p.click('#toggle')
  await p.waitForFunction(() => window.snap.telemetry?.memory?.history.length > 4)
  await p.click('#toggle')
  await p.waitForFunction(() => window.snap.paused)
  await p.click('#forget')
  await p.waitForFunction(() => window.snap.telemetry.memory.history.length === 0)
  await p.evaluate(() =>
    window.studio.openNet('tank', window.snap.tanks.find((t) => t.species === 3).id),
  )
  await p.waitForSelector('#monitor .neuron')
  assert.deepEqual(errors, [])
  console.log('GRU editor, live sensor panel, frozen mode, reset and monitor OK')
} finally {
  await close()
}
