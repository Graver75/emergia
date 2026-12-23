import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { launch } from './launch.mjs'

const courier = JSON.parse(await readFile('src/protocol/courier.json', 'utf8'))
const profile = {
  owner: 0,
  name: 'Preview',
  tech: ['filters', 'pickup', 'learning', 'orient', 'drill'],
  proofs: [],
  versions: [courier.spec.name],
  slots: [],
  revision: 0,
  bank: 100,
  spores: 0,
  migoDiscovered: false,
}
const { browser, url, close } = await launch()
try {
  const p = await browser.newPage()
  const errors = []
  p.setDefaultTimeout(15000)
  p.on('pageerror', (e) => errors.push(e.message))
  await p.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/me') return route.fulfill({ json: profile })
    if (path === '/api/model/0')
      return route.fulfill({ json: { ...courier, version: 1, kind: 'model' } })
    return route.abort()
  })
  await p.goto(url + 'index.html?colony=0')
  await p.waitForFunction(() => document.getElementById('openLiving')?.disabled === false)
  const scenarios = p.locator('#livingScenario')
  await scenarios.evaluate((el) => {
    el.value = 'chase'
    el.dispatchEvent(new Event('change'))
  })
  assert.match(await p.locator('#livingTask').textContent(), /образца/)
  assert.doesNotMatch(await scenarios.textContent(), /ми-го|спор/i)
  assert.equal(await p.locator('#labScience,#editorScience,#sporeBalance').count(), 0)
  await p.locator('#openLiving').evaluate((el) => el.click())
  await p.waitForFunction(() => document.body.textContent.includes('Практика · Погоня за образцами'))
  assert.equal(await p.locator('#labScience,#editorScience,#sporeBalance').count(), 0)
  await p.evaluate(() => window.studio.openNet('species', 0))
  await p.waitForSelector('#monitor .neuron')
  const analysis = p.locator('#mon-net button:has-text("Функции")')
  assert.equal(await analysis.count(), 0)
  assert.doesNotMatch(await p.locator('#monitor').innerText(), /ми-го|спор|ассистент|✺/i)
  // The expedition has delivered while this tab was in practice. The balance
  // may already be zero, and no new technology has been purchased in this tab.
  profile.migoDiscovered = true
  await p.waitForSelector('#sporeBalance', { state: 'attached' })
  assert.equal(await p.locator('#sporeBalance').textContent(), '✺ 0')
  assert.equal(await p.locator('#labScience').count(), 0)
  profile.tech.push('diagnose')
  await p.waitForSelector('#labScience', { state: 'attached' })
  assert.match(await scenarios.textContent(), /Ми-Го/)
  await p.waitForFunction(() => document.body.textContent.includes('Практика · Погоня за спорами'))
  if (process.env.VITE_NEURO_ANALYSIS !== 'off') await analysis.waitFor()
  assert.deepEqual(errors, [])
  console.log('Colony lab discovery and live update passed')
} finally {
  await close()
}
