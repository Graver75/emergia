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
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })

  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  p.setDefaultTimeout(18000)
  p.on('pageerror', (err) => {
    errors.push(err.message)
    console.error(err.message)
  })
  const posts = []
  p.on('request', (r) => {
    if (/\/api\/(model|join)$/.test(r.url())) posts.push(r)
  })
  p.on('dialog', async (d) => {
    console.error(d.message())
    await d.dismiss()
  })
  const shot = async (label) => {
    if (process.env.PREVIEW) await p.screenshot({ path: '.tools/trial' + label + '.png' })
  }
  await p.goto(url)
  await p.waitForSelector('#trySpark')
  await shot('Intro')
  await p.click('#trySpark')
  await p.waitForSelector('#trialNext')
  await shot('Desk')
  await p.click('#trialNext')
  await p.click('#trialAgain')
  await p.click('#trialClose')
  await p.setViewportSize({ width: 375, height: 720 })
  await p.click('#trySpark')
  await p.waitForSelector('#trialNext')
  await shot('Mobile')
  const canvas = p.locator('#sparkTrial canvas')
  for (const [x, y] of [
    [413, 187],
    [287, 241],
    [125, 187],
  ]) {
    const bounds = await canvas.boundingBox()
    await canvas.click({ position: { x: (x * bounds.width) / 600, y: (y * bounds.height) / 350 } })
    await p.waitForFunction(() => !document.querySelector('#trialNext').disabled)
  }
  await shot('Result')
  assert.match(await p.innerText('#trialNext'), /Сохранить/)
  await p.click('#trialNext')
  await p.waitForSelector('#sparkPending')
  await shot('Save')
  assert.equal(posts.length, 0)
  await p.fill('#name', 'Искры')
  await p.click('#enter .primary')
  await p.waitForSelector('#continue')
  assert.ok(await p.inputValue('#recovery'))
  await p.click('#continue')
  assert.equal(posts.length, 2)
  const i = await p.locator('#version').evaluate((s) => s.selectedIndex)
  assert.ok(i > 0)
  const model = await (await p.request.get(url + '/api/model/' + i)).json()
  assert.equal(model.spec.name, 'Искра')
  assert.deepEqual(model.weights, posts[1].postDataJSON().weights)
  await p.reload()
  await p.waitForFunction(() => document.querySelector('#version').options.length > 1)
  assert.deepEqual(errors, [])
  console.log('Guest training and saved network verified')
} finally {
  await browser?.close()
  await stop()
}
