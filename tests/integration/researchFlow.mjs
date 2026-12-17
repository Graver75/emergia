// Isolate all API calls. Exercise the built UI against a disposable in-memory account.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { newArena, join, account, unlock } from '../../src/beta/arena.ts'
import { research, ready } from '../../src/beta/tree.ts'
const a = newArena(),
  player = join(a, 'fixture', 'Preview')
const balance = research.reduce((n, t) => n + t.cost, 0)
const passed = ['cargo', 'lean']
player.bank = balance
player.proofs = [{ version: 1, scenario: 1, passed, summary: 'Fixture' }]
const browser = await chromium.launch()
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
  await p.goto((process.env.TEST_ORIGIN || 'http://localhost:4181') + '/index.html?colony=0#research')
  await p.waitForSelector('.syn.can')
  for (let i = 0; i < research.length; i++) {
    const options = research.filter((t) => !player.tech.includes(t.id) && ready(t, player.tech, passed))
    const target = options[0]
    await p.click('[data-tree="' + target.branch + '"]')
    const ids = await p.locator('.syn.can').evaluateAll((nodes) => nodes.map((n) => n.dataset.tech))
    assert.deepEqual(
      ids,
      options.filter((n) => n.branch === target.branch).map((t) => t.id),
    )
    await p.locator('[data-tech=' + target.id + '] circle:not(.halo)').click()
    await p.click('#unlock')
    await p.waitForSelector('[data-tech=' + target.id + '].done')
    assert.equal(
      await p.locator('.syn.done').count(),
      research.filter((n) => n.branch === target.branch && player.tech.includes(n.id)).length,
    )
  }
  assert.equal(player.bank, 0)
  assert.equal(await p.locator('.syn.can').count(), 0)
  assert.deepEqual(errors, [])
  console.log(research.length + ' technologies, total cost', balance)
} finally {
  await browser.close()
}
