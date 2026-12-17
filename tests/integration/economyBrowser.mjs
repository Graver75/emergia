import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
// Seed only the isolated test bundle with a damaged expedition and a funded operator.
await build({
  entryPoints: ['server/public.mjs'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  packages: 'external',
  outfile: '.tools/economy-test.mjs',
  plugins: [
    {
      name: 'fixture',
      setup(b) {
        b.onLoad({ filter: /server[\\/](public|simulation)\.mjs$/ }, async ({ path }) => ({
          contents: (await readFile(path, 'utf8'))
            .replace(
              'db.save(guest(uid, name))',
              "db.save({...guest(uid,name),bank:50,tech:['operator']})",
            )
            .replace(
              'deploy(a, p, data.version, data.count)',
              'deploy(a,p,data.version,data.count);a.w.tanks.find(t=>t.species===p.slots[0].id).hp=0',
            ),
        }))
      },
    },
  ],
})
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { WebSocket } from 'ws'
const dir = await mkdtemp(join(tmpdir(), 'emergia-')),
  url = 'http://127.0.0.1:4296'
let child
async function start() {
  child = spawn(process.execPath, ['.tools/economy-test.mjs'], {
    windowsHide: true,
    env: {
      ...process.env,
      PORT: '4296',
      DATABASE_URL: '',
      PUBLIC_ORIGIN: '',
      EMERGIA_TEST_DB: dir,
      INVITE: 'test',
      MAX_ARENAS: '2',
      ADMIN_TOKEN: 'test-only',
      BETA_DIST: '.tools/publicdist',
    },
  })
  child.stderr.pipe(process.stderr)
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('server quit')
    }),
  ])
}
async function stop() {
  if (child.exitCode === null) {
    child.kill()
    await once(child, 'exit')
  }
}
import { chromium } from 'playwright'
const browser = await chromium.launch()
try {
  await start()
  const errors = []
  for (const width of [1366, 390]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 390 ? 844 : 768 },
      hasTouch: width === 390,
    })
    p.on('pageerror', (e) => {
      errors.push(e.message)
      console.log(e.message)
    })
    p.setDefaultTimeout(15000)
    await p.goto(url + '/#invite=test')
    await p.waitForSelector('body.public #intro')

    await p.fill('#name', 'Guest ' + width)
    await p.click('#enter button')
    await p.click('#deploy')
    await p.waitForFunction(() => document.querySelector('#clock').textContent.includes('На карте'))

    if (width === 390) await p.click('#mobileDock button:has-text("Рой")')
    await p.waitForSelector('#population button.paid')
    await p.locator('#population button.paid').scrollIntoViewIfNeeded()
    await p.screenshot({ path: '.tools/repair' + width + '.png' })
    // The first slot is under repair. Both remaining tank ids must stream live frames.
    if (width === 390) await p.click('#mobileDock button:has-text("Сенсоры")')
    else await p.click('#liveMonitor')
    await p.click('#showNet')
    const lab = p.frameLocator('#liveNet iframe')
    await lab.locator('.live-text').filter({ hasText: 'LIVE' }).waitFor({ timeout: 4000 })
    const firstTank = await lab.locator('.mon-name').textContent()
    await lab.locator('.mon-step').last().click()
    await lab.locator('.mon-name').filter({ hasNotText: firstTank }).waitFor()
    const status = lab.locator('.decision-status')
    const sequence = (await status.textContent()).match(/Решение №\d+/)?.[0]
    assert(sequence)
    await status.filter({ hasNotText: sequence }).waitFor()
    await p.screenshot({ path: '.tools/repair-monitor' + width + '.png' })
    if (width === 1366) {
      await p.route('**/api/observe/*', (route) => route.abort())
      await lab.locator('.live-text').filter({ hasText: 'НЕТ ДАННЫХ' }).waitFor()
      await p.unroute('**/api/observe/*')
      await lab.locator('.live-text').filter({ hasText: 'LIVE' }).waitFor()
    }
    await lab.locator('.mon-x').click()
    if (width === 390) await p.click('#mobileDock button:has-text("Рой")')
    else await p.click('#expedition')
    const state = () => p.evaluate(async () => await (await fetch('/api/me')).json())
    const pre = await state()
    const repair = pre.slots[0].repair
    assert.equal(repair.price, 3)
    if (width === 1366) {
      await stop()
      await start()
      await p.reload()
      await p.waitForSelector('#population button.paid')
      assert.equal((await state()).slots[0].repair.token, repair.token)
    }
    const posted = p.waitForRequest((r) => r.url().endsWith('/api/tank-repair'))
    await p.click('#population button.paid')
    const first = await posted
    await p.waitForSelector('#population button.paid', { state: 'detached' })
    const repeat = await p.request.post(url + '/api/tank-repair', {
      headers: { origin: url, 'Idempotency-Key': first.headers()['idempotency-key'] },
      data: first.postDataJSON(),
    })
    assert.equal(repeat.status(), 200)
    const after = await state()
    assert(Math.abs(after.total - after.bank + 47) < 0.00001)
    if (width === 390) await p.click('#mobileDock button:has-text("Карта")')
    await p.click('#operator')
    await p.waitForSelector('#operator:has-text("Выйти")')
    await p.click('#operator')
    await p.waitForSelector('#operator.paid')
    await p.screenshot({ path: '.tools/paid' + width + '.png' })
    await p.click('#operator')
    await p.waitForSelector('#route')
    const end = await state()
    assert(Math.abs(end.total - end.bank + 42) < 0.00001)
    console.log('OK repair, operator, debit', width)
    await p.close()
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await stop()
}
