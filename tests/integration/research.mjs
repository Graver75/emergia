import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { once } from 'node:events'
const path = await mkdtemp(join(tmpdir(), 'colony-')),
  port = '4198',
  url = 'http://127.0.0.1:' + port
const analysisNodes = process.env.VITE_NEURO_ANALYSIS === 'off' ? 0 : 3
let server, browser
async function start() {
  server = spawn(process.execPath, [process.env.TEST_SERVER || '.tools/server.mjs'], {
    windowsHide: true,
    env: {
      ...process.env,
      PORT: port,
      PGDATA_BETA: path,
      HOST: '127.0.0.1',
      INVITE: '',
      DATABASE_URL: '',
      PUBLIC_ORIGIN: '',
    },
  })
  server.stderr.pipe(process.stderr)
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('server quit')
    }),
  ])
}
async function stop() {
  if (server?.exitCode === null) {
    server.kill()
    await once(server, 'exit')
  }
}
const errors = []
try {
  await start()
  browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || undefined})
  const pages = []
  for (let i = 0; i < 1; i++) {
    const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
    pages.push(p)
    p.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e)
    })
    p.setDefaultTimeout(12000)
    await p.goto(url)
    await p.fill('#name', 'Test ' + i)
    await p.click('#enter button')
    await p.click('#continue')
    await p.click('#deploy')
    await p.waitForFunction(() => document.querySelector('#clock').textContent.includes('На карте'))
  }
  const p = pages[0]

  await p.click('#openTech')
  await p.waitForSelector('#unlock')
  for (const [width, height] of [
    [1366, 768],
    [1920, 1080],
    [2560, 1440],
  ]) {
    await p.setViewportSize({ width, height })
    await p.waitForTimeout(300)
    // Both hubs are folded and the colony has not delivered its first spore.
    assert.equal(await p.locator('[data-tech]').count(), 67)
    assert.equal(await p.locator('#toMentor,.sporeLabel,.sporeMark,.assistant-node').count(), 0)
    assert.equal(await p.locator('#treeCount').innerText(), '0 / 79')
    await p.screenshot({ path: '.tools/tree' + width + '.png' })
    await p.fill('#techSearch', 'Память GRU')
    await p.click('#treeResults button')
    await p.waitForSelector('[data-tech=gru].selected')
    await p.click('#fitTech')
    await p.click('[data-tech=r1]')
  }
  const svg = p.locator('#netTech')
  const tip = p.locator('#researchTip')
  const reveal = async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), migoDiscovered: true } })
  }
  await p.route('**/api/me', reveal)
  await p.waitForSelector('#toMentor')
  assert.equal(await p.locator('[data-tech]').count(), 85 + analysisNodes)
  assert.equal(await p.locator('[data-tech^="neuro"]').count(), analysisNodes)
  await p.hover('[data-tech=diagnose] circle.halo')
  await tip.waitFor({ state: 'visible' })
  assert.equal(await tip.locator('.tipTitle').innerText(), 'Ассистент')
  assert.match(await tip.locator('.tipPrice').innerText(), /1 спора Ми-Го/)
  const needs = tip.locator('.tipNodes > span')
  assert.equal(await needs.count(), 2)
  assert.match(await needs.first().innerText(), /Обучение$/)
  assert.match(await needs.last().innerText(), /Ориентация$/)
  assert.equal(await tip.locator('.tipBalance').innerText(), 'Нужно ещё 1')
  await p.hover('[data-tech=r1]')
  await p.waitForSelector('.nodeTip:visible')
  assert.equal(await tip.locator('.tipTitle').innerText(), 'Круг I')
  assert.equal(await tip.locator('.tipNeeds').isVisible(), false)
  assert.match(await tip.locator('.tipPrice').innerText(), /60 ед. материала/)
  const before = await svg.getAttribute('viewBox')
  await p.mouse.wheel(0, -200)
  await p.waitForTimeout(200)
  const after = await svg.getAttribute('viewBox')
  assert.notEqual(before, after)
  await p.mouse.move(350, 380)
  await p.mouse.down()
  await p.mouse.move(400, 430, { steps: 5 })
  await p.mouse.up()
  assert.notEqual(after, await svg.getAttribute('viewBox'))
  await p.click('#readyOnly')
  await p.click('#fitTech')
  let bank = 60
  const intercept = async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), bank, migoDiscovered: true } })
  }
  await p.route('**/api/me', intercept)
  await p.waitForSelector('[data-tech=r1].can')
  assert.equal(await p.locator('.syn.can').count(), 4)
  bank = 450
  await p.waitForSelector('[data-tech=r2].funded.locked')
  await p.click('[data-tech=r2]')
  assert.equal(await p.isDisabled('#unlock'), true)
  await p.click('#readyOnly')
  assert.equal(
    await p.locator('#treeResults button').count(),
    Number((await p.locator('#readyOnly').textContent()).split(' · ')[1]),
  )
  await p.click('#fitTech')
  await p.unroute('**/api/me', intercept)
  await p.unroute('**/api/me', reveal)
  await p.click('[data-tech=r1]')
  await p.click('#pinTech')
  await p.waitForFunction(() => document.querySelector('#pinTech').innerText.includes('Снять'))
  await p.keyboard.press('Escape')
  await p.waitForSelector('#deploy')

  const proof = await p.evaluate(async () => {
    const post = async (path, body) => {
      const r = await fetch('/api/' + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      return r.json()
    }
    const model = await (await fetch('/api/model/0')).json()
    model.weights['policy_mean.bias'][0] += 0.01
    await post('model', model)
    if ((await post('trial', { version: 1 })).proofs?.length) throw Error('trivial edit')
    model.weights['policy_mean.bias'][0] += 0.09
    await post('model', model)
    return post('trial', { version: 2 })
  })
  console.log(proof.proofs || proof.error)
  assert.ok(proof.proofs?.length)
  await p.goto(url + '/index.html?sandbox')
  await p.waitForSelector('#toggle:enabled')
  await p.click('[data-view=edit]')
  await p.click('#tuneNetwork')
  await p.waitForSelector('#tDecision:not(:empty)')
  await p.fill('#gain input[type=number]', '1.75')
  await p.click('#tCopy')
  await p.waitForSelector('#tuning [role=status]:not(:empty)')
  console.log(await p.innerText('#tuning [role=status]'))
  assert.deepEqual(errors, [])
} finally {
  await browser?.close()
  await stop()
}
