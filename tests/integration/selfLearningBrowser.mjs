import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { launch } from './launch.mjs'

const { browser, url, close } = await launch()
const errors = []
try {
  const p = await browser.newPage({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  })
  p.setDefaultTimeout(10000)
  p.on('pageerror', (error) => errors.push(error.message))
  await p.goto(url)
  await p.waitForSelector('#toggle:enabled')
  await p.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.snap = s
      if (s.teacher != null || s.piloting) window.tookControl = true
      ingest(s)
    }
  })
  const choose = p.getByLabel('Правила обучения', { exact: true })
  const panel = p.locator('.self-learning')
  const status = panel.getByRole('status')
  const control = (key) => panel.locator('[data-self="' + key + '"]')
  const toggle = async (key, on) => {
    await control(key).tap()
    await p.waitForFunction(([key, on]) => window.snap?.species[0].selfLearning[key] === on, [key, on])
    assert.equal(await control(key).isChecked(), on)
  }
  await p.tap('[data-view=world]')
  assert.match(await p.innerText('#world-rules'), /ускоренное самообучение/)
  assert.equal(await panel.count(), 0)
  await choose.selectOption('0')
  assert.equal(await control('enabled').isChecked(), false)
  await toggle('enabled', true)
  assert.match(await status.innerText(), /Старт/)
  const methods = ['rotate', 'mirror', 'successes', 'mistakes', 'rare', 'share']
  for (const key of methods) {
    assert.equal(await control(key).isChecked(), true)
    await toggle(key, false)
  }
  assert.match(await status.innerText(), /Выберите хотя бы один/)
  for (const key of methods.filter((key) => key !== 'rotate')) await toggle(key, true)
  await choose.selectOption('1')
  assert.equal(await control('enabled').isChecked(), false)
  assert.equal(await control('rotate').isChecked(), true)
  await choose.selectOption('0')
  assert.equal(await control('enabled').isChecked(), true)
  assert.equal(await control('rotate').isChecked(), false)
  const rewards = p.getByLabel('Награды и штрафы во всём мире')
  await rewards.tap()
  await p.waitForFunction(() => !window.snap.rewardsEnabled)
  assert.match(await status.innerText(), /Включите награды/)
  await rewards.tap()
  await p.waitForFunction(() => window.snap.rewardsEnabled)
  assert.ok(await p.locator('#dock').evaluate((dock) => dock.scrollWidth <= dock.clientWidth))
  if (process.env.PREVIEW) await panel.screenshot({ path: '.tools/self-mobile.png' })
  await p.tap('#presets button:last-child')
  await p.waitForFunction(() => window.snap.species[0].selfStats.updates > 0)
  await p.tap('#toggle')
  await p.waitForFunction(() => window.snap.paused)
  assert.equal(await p.evaluate(() => !!window.tookControl), false)
  assert.equal(await p.evaluate(() => window.snap.species[0].demo.count), 0)
  assert.equal(await p.evaluate(() => window.snap.species[1].selfStats.updates), 0)
  const counters = await p.evaluate(() => window.snap.species[0].selfStats)
  for (const [key, count] of Object.entries(counters))
    assert.equal(await panel.locator('[data-self-count="' + key + '"]').innerText(), String(count))

  // A fixed hull with a single side ray has neither rotation nor mirror symmetry.
  await p.tap('[data-view=world]')
  await p.evaluate(() =>
    window.arena.send({
      op: 'release',
      spec: { ...window.snap.courier, name: 'Лидар', inputs: ['lidar'], wires: [98] },
    }),
  )
  await p.waitForFunction(() => window.snap.species[3]?.name === 'Лидар')
  await p.tap('[data-view=world]')
  await choose.selectOption('3')
  await panel.locator('summary').tap()
  for (const key of ['rotate', 'mirror']) {
    assert.ok(await control(key).isDisabled())
    assert.equal(await control(key).isChecked(), false)
    assert.match(await panel.locator('#self-' + key + '-hint').innerText(), /лучи лидара/)
  }
  await choose.selectOption('0')
  await p.setViewportSize({ width: 1366, height: 768 })
  await p.click('#options')
  await p.selectOption('#mode', 'frozen')
  await p.waitForFunction(() => window.snap.mode === 'frozen')
  assert.match(await status.innerText(), /Обучение PPO/)
  await p.selectOption('#mode', 'train')
  await p.waitForFunction(() => window.snap.mode === 'train')
  await p.click('#save')
  await p.waitForFunction(() => document.getElementById('status').textContent.includes('Сохранено'))
  await p.reload()
  await p.waitForSelector('#toggle:enabled')
  await p.click('[data-view=world]')
  await choose.selectOption('0')
  assert.equal(await control('enabled').isChecked(), true)
  await panel.locator('summary').click()
  assert.equal(await control('rotate').isChecked(), false)
  assert.equal(await control('mirror').isChecked(), true)
  if (process.env.PREVIEW) await panel.screenshot({ path: '.tools/self-desktop.png' })

  // An unresearched colony keeps compatible transforms on automatic.
  const courier = JSON.parse(await readFile('src/protocol/courier.json', 'utf8'))
  await p
    .context()
    .route('**/api/me', (r) => r.fulfill({ json: { name: 'Solo', owner: 1, tech: [], bank: 0 } }))
  await p
    .context()
    .route('**/api/model/0', (r) => r.fulfill({ json: { ...courier, kind: 'model', version: 1 } }))
  await p.setViewportSize({ width: 320, height: 640 })
  await p.goto(url + 'index.html?colony=0')
  await p.waitForSelector('#toggle:enabled')
  await p.tap('[data-view=world]')
  await choose.selectOption('0')
  await panel.locator('.self-master').tap()
  await p.waitForFunction(() => document.getElementById('selfState').textContent.includes('Старт'))
  for (const key of ['rotate', 'mirror']) {
    assert.ok(await control(key).isDisabled())
    assert.ok(await control(key).isChecked())
    assert.match(await panel.locator('#self-' + key + '-hint').innerText(), /Авто/)
  }
  await control('share').tap()
  await p.tap('#toggle')
  await p.waitForSelector('#toggle[data-state=active]')
  assert.equal(await control('share').isChecked(), false)
  assert.ok(await p.locator('#dock').evaluate((dock) => dock.scrollWidth <= dock.clientWidth))
  assert.deepEqual(errors, [])
  console.log('Autonomous learning controls, per-species settings, counters and reload OK')
} finally {
  await close()
}
