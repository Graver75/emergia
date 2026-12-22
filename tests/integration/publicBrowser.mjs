import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { WebSocket } from 'ws'
const dir = await mkdtemp(join(tmpdir(), 'emergia-')),
  url = 'http://127.0.0.1:4293'
let child
async function start() {
  child = spawn(process.execPath, ['.tools/emergia.mjs'], {
    windowsHide: true,
    env: {
      ...process.env,
      PORT: '4293',
      DATABASE_URL: '',
      PUBLIC_ORIGIN: '',
      EMERGIA_TEST_DB: dir,
      INVITE: 'test',
      MAX_ARENAS: '2',
      ADMIN_TOKEN: 'test-only',
      BETA_DIST: process.env.BETA_DIST || '.tools/publicdist',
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
// Drop inbound frames without a close event, as happens on a sleeping laptop.
async function interruptStream(page) {
  let streams = 0,
    frames = 0,
    blocked = 0
  await page.routeWebSocket('**/stream', (socket) => {
    const id = ++streams
    const server = socket.connectToServer()
    server.onMessage((data) => {
      if (id === blocked) return
      if (id === streams && JSON.parse(data).tanks) frames++
      socket.send(data)
    })
  })
  return async () => {
    const canvas = await page.locator('#sky').elementHandle()
    for (const delay of [600, 5300]) {
      const first = streams
      const before = frames
      blocked = first
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true })
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await page.waitForTimeout(delay)
      await page.evaluate(() => {
        Reflect.deleteProperty(document, 'hidden')
        document.dispatchEvent(new Event('visibilitychange'))
      })
      for (let i = 0; i < 100 && (streams === first || frames < before + 3); i++)
        await page.waitForTimeout(100)
      assert.equal(streams, first + 1)
      assert(frames >= before + 3)
      assert(await page.isVisible('#deploy'))
      assert(await canvas.evaluate((node) => node.isConnected))
      await page.waitForSelector('#network:has-text("На связи")')
    }
  }
}
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
try {
  await start()
  const errors = []
  for (const width of [1366, 390]) {
    const context = await browser.newContext({
      viewport: { width, height: width === 390 ? 844 : 768 },
      hasTouch: width === 390,
    })
    const p = await context.newPage()
    await p.addInitScript(() => {
      const fill = CanvasRenderingContext2D.prototype.fillRect
      window.mapPaints = 0
      CanvasRenderingContext2D.prototype.fillRect = function (...args) {
        if (this.canvas.id === 'sky' && args[2] === innerWidth && args[3] === innerHeight)
          window.mapPaints++
        return fill.apply(this, args)
      }
    })
    const checkCoveredMap = async () => {
      const before = await p.evaluate(() => window.mapPaints)
      assert(before > 0)
      await p.waitForTimeout(220)
      assert.equal(await p.evaluate(() => window.mapPaints), before)
      return before
    }
    p.on('pageerror', (e) => {
      errors.push(e.message)
      console.log(e.message)
    })
    p.setDefaultTimeout(7500)
    await p.goto(url + '/#invite=test')
    await p.waitForSelector('body.public #intro')
    assert.match(await p.innerText('#intro'), /Покажи юнитам/)
    assert.equal(await p.textContent('#serverEyes'), 'Глазами юнита')
    await p.screenshot({ path: '.tools/title' + width + '.png' })
    await p.fill('#name', 'Guest ' + width)
    await p.click('#enter button')
    await p.click('#deploy')
    await p.waitForFunction(() => document.querySelector('#clock').textContent.includes('На карте'))
    assert(!(await p.isVisible('#marker')))
    await p.click('#operator')
    await p.waitForSelector('#labTech[open] article:has-text("Оператор")')
    assert.equal(await p.locator('[data-tech=relay]').count(),0)
    await p.waitForSelector('[data-tech=operator].selected')
    const covered = await checkCoveredMap()
    await p.click('#fitTech')
    await p.waitForSelector('#netTech .core')
    await p.waitForSelector('[data-tech=marker]')
    await p.click('#leaveTech')
    await p.waitForFunction((before) => window.mapPaints > before, covered)
    await p.screenshot({ path: '.tools/play' + width + '.png' })
    if (width === 390) await p.getByText('Меню', { exact: true }).click()
    const lab = p.frameLocator('#liveNet iframe')
    if (width === 390) {
      await p.getByText('Сенсоры', { exact: true }).click()
      await p.click('#showNet')
      await lab.locator('#mon-net .neuron').first().waitFor({ state: 'visible' })
      await checkCoveredMap()
      await lab.locator('#mon-net .neuron').first().click()
      await p.screenshot({ path: '.tools/monitor' + width + '.png' })
      await lab.locator('.mon-x').click()
      await p.getByText('Меню', { exact: true }).click()
    }
    if (width > 800) {
      await p.click('#liveMonitor')
      await p.route(
        '**/monitor.html?*',
        (route) => route.fulfill({ status: 503, contentType: 'text/html', body: 'Unavailable' }),
        { times: 1 },
      )
      await p.click('#showNet')
      await p.waitForSelector('#liveNet .net-loading p:text("Не удалось")')
      await p.click('#liveNet .net-loading button')
      await p.click('#showNet')
      await lab.locator('#mon-net .neuron').first().waitFor({ state: 'visible' })
      await lab.locator('#mon-net .neuron').first().click()
      await p.screenshot({ path: '.tools/monitor' + width + '.png' })
      await lab.getByText('Все связи', { exact: true }).click()
      await lab.getByText('Развернуть', { exact: true }).click()
      await lab.getByText('История', { exact: true }).click()
      await lab.locator('.mon-history').waitFor({ state: 'visible' })
      const title = await lab.locator('.mon-name').textContent()
      await lab.locator('.mon-step').last().click()
      await lab.locator('.mon-name').filter({ hasNotText: title }).waitFor({ state: 'visible' })
      await p.keyboard.press('Escape')
      await p.click('#serverEyes')
      await p.click('#eyes nav button:last-child')
      await lab.locator('#mon-net .neuron').first().waitFor({ state: 'visible' })
      await p.keyboard.press('Escape')
      await p.waitForSelector('#eyes[open]')
      await p.keyboard.press('Escape')
      await p.click('#expedition')
    }
    await p.click('#quick')
    await p.locator('#inside canvas').click({ position: { x: 225, y: 150 } })
    await p.waitForSelector('#meter:text("Примеров")')
    await p.click('.dismiss')
    await p.click('#share')
    await p.waitForSelector('#gift')
    await p.click('.dismiss')
    await p.click('#identity')
    await p.fill('#username', 'login' + width)
    await p.fill('#pass', 'test-password-only')
    await p.click('#bindBtn')
    await p.waitForSelector('#backupCode')
    await p.click('.dismiss')
    await p.route(
      '**/api/me',
      async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 700))
        await route.continue().catch((e) => {
          if (!e.message.includes('already handled')) throw e
        })
      },
      { times: 1 },
    )
    await p.reload()
    await p.waitForSelector('#emBoot')
    assert.equal(await p.isVisible('#intro'), false)
    if (width === 1366) {
      await p.waitForTimeout(480)
      await p.screenshot({ path: '.tools/loading.png' })
    }
    await p.waitForSelector('#emBoot', { state: 'detached' })
    const map = await p.locator('#sky').elementHandle()
    await p.waitForSelector('#game:not([hidden])', { state: 'attached' })
    if (width === 390) await p.getByText('Наука', { exact: true }).click()
    else await p.click('#openTech')
    await p.waitForSelector('#netTech')
    await p.screenshot({ path: '.tools/science' + width + '.png' })
    await p.click('#openMap')
    await p.waitForSelector('#labTech', { state: 'hidden' })
    assert(await map.evaluate((node) => node.isConnected))
    assert.equal(await p.isVisible('#intro'), false)
    if (width === 390) await p.getByText('Наука', { exact: true }).click()
    else await p.click('#openTech')
    await p.waitForSelector('#labTech[open]')
    await p.click('#leaveTech')
    assert(await map.evaluate((node) => node.isConnected))
    if (width === 1366) {
      await p.route(
        '**/api/me',
        (route) => route.fulfill({ status: 503, json: { error: 'Временно недоступно' } }),
        { times: 1 },
      )
      await p.reload()
      await p.waitForSelector('#emBoot[data-error]')
      assert.equal(await p.isVisible('#intro'), false)
      await p.click('#emBoot button')
      await p.waitForSelector('#emBoot', { state: 'detached' })
      assert(await p.isVisible('#deploy'))
      // Enter a cold lab, then open its research tree with the refresh still pending.
      await p.click('#openLab')
      await p.waitForSelector('#dock [data-species]')
      const waiting = await context.newPage()
      waiting.setDefaultTimeout(7500)
      await waiting.goto(p.url())
      await waiting.getByText(/Лаборатория открыта в другой вкладке/).waitFor()
      await waiting.getByRole('link', { name: 'На карту', exact: true }).click()
      await waiting.waitForSelector('#clock:has-text("На карте")')
      await waiting.close()
      assert(await p.isVisible('#dock [data-species]'))
      await p.route(
        '**/api/me',
        async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 950))
          await route.continue().catch(() => {})
        },
        { times: 1 },
      )
      await p.click('#openTech')
      await p.waitForSelector('#netTech .syn', { timeout: 750 })
      await p.click('#openLab')
      await p.waitForSelector('#labTech', { state: 'hidden' })
      await p.click('#openTech')
      await p.waitForSelector('#labTech[open]')
      await p.route(
        '**/api/status',
        async (route) => {
          await new Promise((resolve) => setTimeout(resolve, 1100))
          await route.continue().catch((e) => {
            // A navigation may have disposed this delayed request.
            if (!e.message.includes('already handled')) throw e
          })
        },
        { times: 1 },
      )
      await p.click('#openMap')
      await p.waitForSelector('#emBoot')
      await p.waitForTimeout(800)
      assert.equal(await p.isVisible('#intro'), false)
      await p.waitForSelector('#emBoot', { state: 'detached' })
      await p.waitForSelector('#openLab')
      await p.click('#openLab')
      await p.waitForSelector('#dock [data-species]')
      await p.click('#openMap')
      await p.waitForSelector('#openLab')
    }
    if (width === 1366) {
      await p.waitForSelector('#clock:has-text("На карте")')
      const checkResume = await interruptStream(p)
      await p.reload()
      await p.waitForSelector('#clock:has-text("На карте")')
      await checkResume()
    }
    await context.close()
  }
  assert.deepEqual(errors, [])
  console.log('OK desktop and touch')
} finally {
  await browser.close()
  await stop()
}
