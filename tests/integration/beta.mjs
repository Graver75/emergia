import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { once } from 'node:events'
const path = await mkdtemp(join(tmpdir(), 'colony-')),
  port = '4197',
  url = 'http://127.0.0.1:' + port
let server, browser
async function start() {
  server = spawn(process.execPath, ['.tools/server.mjs'], {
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
  browser = await chromium.launch({channel: process.env.BROWSER_CHANNEL || undefined})
  const pages = []
  for (let i = 0; i < 4; i++) {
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
  await p.waitForFunction(() => document.querySelectorAll('#list .row').length === 4)
  await p.click('#liveMonitor')
  await p.waitForSelector('#telemetry .neurons')
  await p.click('#serverEyes')
  await p.waitForSelector('#eyes canvas[data-sensor=ring]')
  await p.waitForSelector('#eyes .eye-chat .eye-log span')
  await p.click('#eyes .eye-requests button:has-text("База")')
  assert.match(await p.locator('#eyes .eye-radio-log').innerText(), /На складе/)
  assert.match(await p.locator('#eyes .eye-stats').innerText(), /\/ 100/)
  if(process.env.PREVIEW) await p.screenshot({path:'.tools/eyesOnline.png'})
  assert.equal(await p.locator('#eyeTeach').isVisible(),false)
  assert.equal(await p.locator('#eyePause').isVisible(),false)
  await p.click('#diagnose')
  await p.waitForSelector('#eyes .eye-info b')
  await p.keyboard.press('Escape')
  await p.click('#deepView')
  await p.waitForSelector('#monitor:not([hidden])')
  await p.click('#openLab')
  await p.waitForSelector('#toggle:enabled')
  await p.click('#toggle')
  await p.waitForFunction(() => document.querySelector('#metrics').title.match(/^([1-9]\d{1,}) /))
  const ticks = await p.locator('#metrics').getAttribute('title')
  await p.click('#openMap')
  await p.waitForSelector('#telemetry .neurons')
  await p.click('#openLab')
  await p.waitForSelector('#toggle:enabled')
  assert.equal(await p.locator('#toggle').textContent(), 'Старт')
  assert.ok(parseInt(await p.locator('#metrics').getAttribute('title')) >= parseInt(ticks))
  await p.click('[data-view=edit]')
  await p.waitForSelector('.editor-main')
  await p.click('#openTech')
  await p.waitForSelector('#labTech[open]')
  await p.goBack()
  await p.waitForSelector('#labTech', { state: 'hidden' })
  await p.waitForSelector('.editor-main')
  await p.click('#openMap')
  await p.waitForSelector('#liveMonitor:visible')
  await p.click('#openTech')
  await p.waitForSelector('#labTech[open]')
  await p.waitForSelector('#unlock')
  await p.waitForFunction(() => !document.querySelector('#unlock').disabled, null, { timeout: 600000 })
  await p.click('#unlock')
  await p.waitForFunction(() => document.querySelector('#labTech #useTech') !== null)
  await p.goto(url)
  await p.waitForSelector('#deploy')
  assert.equal(await p.isVisible('#marker'),false)
  await p.screenshot({ path: '.tools/colony-test.png' })
  const api = async (path, body) =>
    p.evaluate(
      async ([path, body]) => {
        const r = await fetch(
          '/api/' + path,
          body
            ? {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
              }
            : {},
        )
        return [r.status, await r.json()]
      },
      [path, body],
    )
  const [, me] = await api('me')
  console.log('4 clients, delivered', me.total, 'level', me.tech.length)
  assert.equal(me.tech.length, 1)
  assert.equal((await api('deploy', { count: 8, version: 0 }))[0], 400)
  const [, invalid] = await api('model/0')
  invalid.spec.kit.core = 100000
  assert.equal((await api('model', invalid))[0], 400)
  await p.click('#expedition')
  await p.click('#lab')
  await p.waitForSelector('#toggle:enabled')
  await p.click('[data-view=edit]')
  await p.waitForSelector('[aria-label="Функция слоя 1"]')
  assert.equal(await p.locator('[aria-label="Функция слоя 1"] option[value="gru"]').count(), 0)
  await p.keyboard.press('Escape')
  await p.click('#options')
  await p.click('#publishModel')
  await p.waitForFunction(() => document.querySelector('#status').textContent.includes('Опубликована'))
  await p.click('#generator summary')
  await p.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.snap = s
      ingest(s)
    }
  })
  await p.click('#makeMap')
  await p.waitForFunction(() => window.snap?.env.id.startsWith('generated-') && window.snap.tanks.length === 1)
  await p.waitForFunction(
    () => document.querySelector('#toggle') && !document.querySelector('#toggle').disabled,
  )
  assert.equal((await api('me'))[1].versions.length, 2)
  await stop()
  await start()
  await p.goto(url)
  await p.waitForSelector('#deploy')
  assert.equal(await p.isVisible('#marker'),false)
  const [, again] = await api('me')
  assert.equal(again.versions.length, 2)
  assert.equal(again.tech.length, 1)
  assert.ok(again.total >= me.total)
  assert.deepEqual(errors, [])
  console.log('Persisted after restart', again.total)
} finally {
  await browser?.close()
  await stop()
}
