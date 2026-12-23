// Isolate all API calls. Exercise the built UI against a disposable in-memory account.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { newArena, join, account, unlock } from '../../src/beta/arena.ts'
import { research, ready, visibleResearch } from '../../src/beta/tree.ts'
import { stats } from '../../src/engine/design.ts'
const a = newArena(),
  player = join(a, 'fixture', 'Preview')
const total = (spores) =>
  research.reduce((n, t) => n + ((t.currency === 'spores') === spores ? t.cost : 0), 0)
const balance = total(false)
// Measure the actual SVG in map units so zoom and the viewport don't affect the result.
async function checkConnections(page, selector = '.axon') {
  const collisions = await page.locator('#netTech').evaluate((svg, selector) => {
    const nodes = [...svg.querySelectorAll('.syn')].map((node) => {
      const { e: x, f: y } = node.transform.baseVal.getItem(0).matrix
      return { id: node.dataset.tech, x, y, radius: node.querySelector('.halo').r.baseVal.value }
    })
    nodes.push({ id: '', x: 0, y: 0, radius: 50 })
    const hits = new Set()
    for (const edge of svg.querySelectorAll(selector)) {
      const { from, to } = edge.parentElement.dataset
      const obstacles = nodes.filter((n) => n.id !== from && n.id !== to)
      const length = edge.getTotalLength()
      for (let i = 0; i <= length; i += 4) {
        const { x, y } = edge.getPointAtLength(i)
        for (const n of obstacles)
          if ((x - n.x) ** 2 + (y - n.y) ** 2 < (n.radius + 8) ** 2)
            hits.add((from || 'core') + ' → ' + to + ' crosses ' + (n.id || 'core'))
      }
    }
    return [...hits]
  }, selector)
  assert.deepEqual(collisions, [])
}
player.pin = 'diagnose'
const passed = ['cargo', 'lean']
player.bank = balance
player.proofs = [{ version: 1, scenario: 1, passed, summary: 'Fixture' }]
player.models.push(player.models[0], player.models[0])
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors = []
  const first = structuredClone(player.models[0].spec)
  first.kit.thrust = 375
  first.name = 'Искра'
  const second = structuredClone(first)
  second.kit.hull = 8
  const library = {
    families: [{ id: 'base', name: 'Курьер' }, { id: 'custom', name: 'Искра' }],
    nodes: [
      { id: 'starter', family: 'base', num: 1, pub: 0, spec: player.models[0].spec },
      { id: 'older', family: 'custom', num: 1, spec: first },
      { id: 'latest', family: 'custom', num: 2, spec: second },
    ],
  }
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(9000)
  await p.route('**/api/**', async (route) => {
    const req = route.request()
    switch (new URL(req.url()).pathname) {
      case '/api/library':
        assert.equal(req.method(), 'GET')
        return route.fulfill({ json: library })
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
  await checkConnections(p)
  await p.selectOption('#impactFamily', 'custom')
  assert.equal(await p.inputValue('#impactVersion'), 'latest')
  const speed = p.locator('.tech-impact tbody tr:first-child td')
  assert.equal(await speed.first().innerText(), stats(second).speed.toFixed(1))
  await p.selectOption('#impactVersion', 'older')
  await p.locator('[data-tech=size1] circle.halo').click()
  assert.match(await p.locator('.impact-fleet b').innerText(), /\d+ → \d+ из 50/)
  assert.equal(await p.locator('[data-tech=size3],[data-tech=size4]').count(), 2)
  assert.equal(await p.locator('[data-tech=size5],[data-tech=size6]').count(), 0)
  const smaller = structuredClone(first)
  smaller.kit.radius = 14
  const before = stats(first).speed
  const after = stats(smaller).speed
  assert.deepEqual(await speed.allInnerTexts(), [
    before.toFixed(1), after.toFixed(1), '+' + (((after - before) / before) * 100).toFixed(1).replace('.', ',') + '%',
  ])
  const toggle = p.locator('.impact-toggle')
  const visible = p.locator('.tech-impact tbody tr:visible')
  assert.equal(await visible.count(), 4)
  await toggle.click()
  assert.equal(await visible.count(), 7)
  const percentages = await p.locator('.tech-impact tbody td:last-child').allInnerTexts()
  assert.equal(percentages.at(-1), '−12,5%')
  assert.ok(percentages.includes('0%'))
  await toggle.click()
  assert.equal(await visible.count(), 4)
  assert.ok(await p.locator('.impact-preview').evaluate(el => el.scrollWidth <= el.clientWidth))
  if (process.env.PREVIEW) await p.locator('#labTech aside').screenshot({path: '.tools/example.png'})
  await p.reload()
  await p.waitForSelector('#impactVersion:enabled')
  assert.equal(await p.inputValue('#impactFamily'), 'custom')
  assert.equal(await p.inputValue('#impactVersion'), 'older')
  for (const id of ['drill', 'heal', 'orient', 'learning', 'r3', 'scan', 'mass2', 'gun']) {
    await p.locator('[data-tech=' + id + '] circle.halo').click()
    if (id === 'r3') {
      assert.equal(await p.inputValue('#impactVersion'), 'older')
      // The colony earned credit on v1, while the latest version is untested.
      assert.equal(await p.locator('.tech-trials.cleared li.cleared').count(), 1)
      assert.equal(await p.locator('.tech-trials [data-goal=lean] b').innerText(), 'v1')
      assert.equal(await p.inputValue('#trialVersion'), '2')
      assert.ok(await p.isEnabled('#trial'))
      await p.selectOption('#trialVersion', '1')
      assert.ok(await p.isDisabled('#trial'))
      await p.click('#score summary')
      assert.match(await p.innerText('#score'), /Fixture/)
    }
    assert.doesNotMatch(await p.locator('#labTech article').innerText(), /спор|ми-го|ассистент|✺/i)
  }
  assert.equal(await p.locator('#netTech [data-from=turn][data-to=gun] .axon.active').count(), 1)
  assert.ok(await p.locator('#netTech [data-tech=turn] .caption').isVisible())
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
  assert.equal(await p.locator('#netTech [data-from=diagnose][data-to=mentorPlan] .axon').count(), 1)
  assert.equal(await p.locator('#netTech [data-tech=mentorPlan] .cos-icon path').count(), 1)
  await checkConnections(p)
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
    // Inter-branch links only appear while one of their endpoints is selected.
    await checkConnections(p, '.axon.shared')
    if (target.id === 'drill')
      assert.equal(await p.locator('#netTech [data-from=drill][data-to=drillPower]').count(), 1)
    if (target.id === 'size6') {
      assert.equal(await p.locator('#netTech .selected .icon').textContent(), '4')
      for (const [i, cap] of [4,5,8,12,20,32,50].entries())
        assert.equal(await p.locator('#netTech [data-tech=pop' + (i+1) + '] .icon').textContent(), String(cap))
      assert.ok(!(await p.locator('#netTech').textContent()).includes('undefined'))
      assert.equal(await p.locator('.tech-impact tr', { hasText: 'Радиус' }).locator('td').nth(1).innerText(), '4.0')
      if (process.env.PREVIEW) await p.screenshot({path: '.tools/size6.png'})
    }
    if (target.currency === 'spores') {
      assert.match(await p.locator('#unlock').innerText(), /✺/)
      assert.match(await p.locator('#costLabel').innerText(), /✺/)
      assert.equal(await p.locator('.selected .sporeMark').count(), 1)
    }
    await p.click('#unlock')
    await p.waitForSelector('[data-tech=' + target.id + '].done')
    if (target.id === 'learning' || target.id === 'operator') await checkConnections(p)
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
