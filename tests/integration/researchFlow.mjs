// Isolate all API calls. Exercise the built UI against a disposable in-memory account.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { newArena, join, account, unlock } from '../../src/beta/arena.ts'
import { research, ready, visibleResearch } from '../../src/beta/tree.ts'
const a = newArena(),
  player = join(a, 'fixture', 'Preview')
const total = (spores) =>
  research.reduce((n, t) => n + ((t.currency === 'spores') === spores ? t.cost : 0), 0)
const balance = total(false)
player.pin = 'diagnose'
const passed = ['cargo', 'lean']
player.bank = balance
player.proofs = [{ version: 1, scenario: 1, passed, summary: 'Fixture' }]
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(9000)
  await p.route('**/api/**', async (route) => {
    const req = route.request()
    switch (new URL(req.url()).pathname) {
      case '/api/model/0':
        return route.fulfill({ json: player.models[0] })
      case '/api/me':
        break
      case '/api/unlock': {
        const { id, revision } = req.postDataJSON()
        unlock(player, id, revision)
        break
      }
      default:
        return route.abort()
    }
    return route.fulfill({ json: account(a, player) })
  })
  await p.addInitScript(() => {
    const prefix = location.origin === 'http://localhost:4181' ? 'terrain-v2-' : ''
    sessionStorage.setItem(prefix + 'focusTech', 'diagnose')
    sessionStorage.setItem(prefix + 'tech-v3:0:Preview', JSON.stringify({
      chosen: 'r4', section: 'toMentor', x: 1120, y: 422, zoom: 2,
    }))
  })
  await p.goto((process.env.TEST_ORIGIN || 'http://localhost:4181') + '/index.html?colony=0#research')
  await p.waitForSelector('.syn.can')
  assert.equal(await p.locator('.syn.selected').getAttribute('data-tech'), 'r1')
  assert.equal(await p.locator('#treeCount').innerText(), '0 / ' + visibleResearch().length)
  assert.equal(await p.locator('#toMentor,.sporeLabel,.sporeMark,.assistant-node').count(), 0)
  assert.doesNotMatch(await p.locator('#labTech').innerHTML(), /спор|ми-го|ассистент|ретрансляц|✺/i)
  await p.evaluate(() => window.dispatchEvent(new CustomEvent('science-tech', { detail: 'diagnose' })))
  assert.equal(await p.locator('.syn.selected').getAttribute('data-tech'), 'r1')
  for (const id of ['drill', 'heal', 'orient', 'learning', 'r3', 'scan', 'mass2']) {
    await p.locator('[data-tech=' + id + '] circle.halo').click()
    assert.doesNotMatch(await p.locator('#labTech article').innerText(), /спор|ми-го|ассистент|✺/i)
  }
  for (const q of ['Ассистент', 'Ми-Го', 'спор', 'Ретрансляция']) {
    await p.fill('#techSearch', q)
    assert.equal(await p.locator('#treeResults button').count(), 0)
  }
  // First delivery can change only the discovery flag and balance, with no research revision.
  delete player.pin
  player.migoDiscovered = true
  player.spores = total(true)
  await p.waitForSelector('#toMentor')
  assert.equal(await p.locator('#treeCount').innerText(), '0 / ' + research.length)
  assert.match(await p.locator('#treeResults button').innerText(), /Ретрансляция.*48 ✺/)
  await p.click('#fitTech')
  for (let i = 0; i < research.length; i++) {
    const options = research.filter((t) => !player.tech.includes(t.id) && ready(t, player.tech, passed))
    const target = options[0]

    const ids = await p.locator('.syn.can').evaluateAll((nodes) => nodes.map((n) => n.dataset.tech))
    assert.deepEqual(
      ids,
      options.map((t) => t.id),
    )
    await p
      .locator('[data-tech=' + target.id + '] circle:not(.halo)')
      .first()
      .click()
    if (target.id === 'drill') {
      // The old curve cut across both unrelated laboratory nodes.
      const clearance = await p.locator('#netTech [data-to=drill] .axon').evaluate((edge) => {
        const nodes = [...document.querySelectorAll('#netTech .syn:not([data-tech=drill])')].map(
          (node) => node.transform.baseVal.getItem(0).matrix,
        )
        let closest = Infinity
        for (let i = 0; i <= edge.getTotalLength(); i += 4) {
          const point = edge.getPointAtLength(i)
          for (const { e, f } of nodes)
            closest = Math.min(closest, Math.hypot(point.x - e, point.y - f))
        }
        return closest
      })
      assert.ok(clearance > 35)
      assert.equal(await p.locator('#netTech [data-from=drill][data-to=drillPower]').count(), 1)
    }
    if (target.currency === 'spores') {
      assert.match(await p.locator('#unlock').innerText(), /✺/)
      assert.match(await p.locator('#costLabel').innerText(), /✺/)
      assert.equal(await p.locator('.selected .sporeMark').count(), 1)
    }
    await p.click('#unlock')
    await p.waitForSelector('[data-tech=' + target.id + '].done')
    if (target.id === 'operator') {
      await p.waitForSelector('.hub.done')
      await p.click('[data-tech=relay] circle:not(.halo)')
      await p.mouse.move(0, 0)
      await p.waitForTimeout(950)
      await p.screenshot({ path: '.tools/atlas.png' })
      assert.equal(await p.locator('article [data-need] em').count(), 2)
      await p.setViewportSize({ width: 390, height: 844 })
      await p.click('#toPilot')
      await p.waitForTimeout(200)
      await p.screenshot({ path: '.tools/pilotFocus.png' })
      await p.setViewportSize({ width: 1366, height: 768 })
      await p.click('#fitTech')
      await p.click('[data-tech=relay] circle:not(.halo)')
      await p.hover('article [data-need=slot2]')
      await p.waitForSelector('#netTech.tracing [data-from=slot2].trace')
      assert.equal(await p.locator('#netTech .axon.shared').count(), 2)
      await p.click('article [data-need=slot2]')
      await p.waitForSelector('[data-tech=slot2].selected')
      await p.click('#techBack')
      await p.waitForSelector('[data-tech=relay].selected')
    }
    assert.equal(await p.locator('.syn.done').count(), i + 1)
  }
  assert.equal(player.bank, 0)
  assert.equal(player.spores, 0)
  assert.equal(await p.locator('.syn.can').count(), 0)
  assert.deepEqual(errors, [])
  console.log(
    research.length + ' technologies, total cost',
    balance,
    'material +',
    total(true),
    'spores',
  )
} finally {
  await browser.close()
}
