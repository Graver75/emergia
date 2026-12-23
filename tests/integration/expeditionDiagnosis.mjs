// Run after npm run build, or set BETA_DIST to a separate Vite output directory.
// Only a disposable local colony is created. Recorder, worker and game code are unmodified.
import { chromium } from 'playwright'
import { build } from 'esbuild'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { unlink } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { checkCamera } from './monitorCamera.mjs'

const bundle = '.tools/expedition-diagnosis-' + crypto.randomUUID() + '.mjs'
await build({
  entryPoints: ['server/public.mjs'],
  bundle: true,
  outfile: bundle,
  platform: 'node',
  format: 'esm',
  packages: 'external',
})
const listener = createServer().listen(0, '127.0.0.1')
await once(listener, 'listening')
const port = listener.address().port
listener.close()
await once(listener, 'close')
const url = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, [bundle], {
  windowsHide: true,
  env: {
    ...process.env,
    PORT: String(port),
    DATABASE_URL: '',
    PUBLIC_ORIGIN: '',
    EMERGIA_TEST_DB: 'memory://',
    ARION_API_KEY: '',
    ADMIN_TOKEN: 'test-only',
    INVITE: 'test',
    EMERGIA_ONBOARDING: '',
  },
})
server.stderr.pipe(process.stderr)
let browser, page
const errors = [],
  samples = new Map(),
  saved = []
try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Server quit')
    }),
  ])
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
  page = await browser.newPage({ viewport: { width: 1600, height: 950 } })
  page.setDefaultTimeout(15000)
  page.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  const post = (op, data) => page.request.post(url + '/api/' + op, { data, headers: { Origin: url } })
  assert.ok((await post('join', { name: 'Trail', invite: 'test' })).ok())
  assert.ok((await post('deploy', { count: 1, version: 0 })).ok())
  const archive = async () => (await page.request.get(url + '/api/episodes')).json()
  assert.deepEqual(await archive(), [])
  page.on('request', (req) => {
    if (
      req.url() === url + '/api/episodes' &&
      req.method() === 'POST' &&
      req.postDataJSON().action === 'save'
    )
      saved.push(req.postDataJSON())
  })
  await page.goto(url)
  await page.locator('#clock:has-text("На карте")').waitFor({ state: 'attached' })
  await page.click('#liveMonitor')
  page.on('response', async (response) => {
    if (!response.url().includes('/api/observe/') || !response.url().includes('trace=')) return
    const data = await response.json().catch(() => ({}))
    for (const sample of data.trace?.history ?? []) samples.set(sample.decision, sample)
  })
  const recording = page.waitForResponse(async (response) => {
    if (!response.url().includes('/api/observe/') || !response.url().includes('trace=')) return false
    return samples.size >= 9
  })
  await page.click('#showNet')
  const monitor = page.frameLocator('#liveNet iframe')
  await recording
  await monitor.locator('#mon-net .neuron[data-kind=hid]').first().click()
  await monitor.locator('.mon-contribution[data-side=in]').first().waitFor()
  for (const [side, kind] of [
    ['in', 'in'],
    ['out', 'out'],
  ]) {
    assert.equal(
      await monitor.locator('.mon-contribution[data-side=' + side + '] text').count(),
      await monitor.locator('#mon-net .neuron[data-kind=' + kind + ']').count(),
    )
  }
  if (process.env.PREVIEW)
    await monitor.locator('#mon-net').screenshot({ path: '.tools/lines-live.png' })
  await checkCamera(monitor, 'expedition')
  await monitor.locator('.decision-launch').click()
  const lab = monitor.locator('dialog.decision-lab[open]')
  const number = Number((await lab.locator('.dl-context span').textContent()).match(/№(\d+)/)?.[1])
  assert.ok(number)
  await lab.getByText('Найти причину', { exact: false }).click()
  const panel = monitor.locator('dialog.dx-modal[open]')
  assert.match(await panel.locator('h2').textContent(), new RegExp('№' + number + '$'))
  await panel.locator('nav').getByText('История', { exact: false }).click()
  const summary = await panel.locator('.dx-info').textContent()
  const count = Number(summary.match(/(\d+) решений/)?.[1])
  assert.ok(count >= 2 && count <= number, summary)
  await panel.locator('nav').getByText('Заезды', { exact: false }).click()
  const trials = panel.locator('.dx-trials')
  assert.equal(await trials.locator('select').first().inputValue(), 'clip')
  assert.deepEqual(saved, [])
  // Give the recorder future frames after the frozen decision, without waiting
  // for the full thirty-second archive to fill.
  const later = await page.waitForResponse(async (response) => {
    if (!response.url().includes('/api/observe/')) return false
    const data = await response.json()
    return data.decision >= number + 15
  })
  assert.ok(later.ok())
  const picker = panel.locator('.dx-moment select')
  const selected = number - Math.min(5, count - 1)
  const moment = samples.get(selected)
  assert.ok(moment)
  await picker.selectOption(String(moment.tick))
  assert.match(await panel.locator('h2').textContent(), new RegExp('№' + selected + '$'))
  await trials.getByText('Сохранить эпизод и проверить').click()
  await trials.getByText(/1\s*(?:\/|из)\s*1/).waitFor()
  assert.equal(saved.length, 1)
  assert.equal(saved[0].decisionTick, moment.tick)
  const result = await panel.locator('.dx-list article').first().innerText()
  if (process.env.PREVIEW) await page.screenshot({ path: '.tools/expedition-diagnosis.png' })
  assert.match(
    result,
    /Запись экспедиции · 1 из 1/,
    result + ' · ' + (await panel.locator('footer').innerText()),
  )
  assert.match(result, /Доставлено/)
  // Reopen the historic moment and switch probes. Reuse its saved clip.
  await picker.selectOption({ index: 0 })
  await picker.selectOption(String(moment.tick))
  await trials.locator('select').nth(1).selectOption({ index: 1 })
  await trials.getByText('Сохранить эпизод и проверить').click()
  await trials.getByText(/1\s*(?:\/|из)\s*1/).waitFor()
  assert.match(await panel.locator('.dx-list article').first().innerText(), /Запись экспедиции · 1 из 1/)
  assert.equal(saved.length, 1)
  const stored = await archive()
  assert.equal(stored.length, 1)
  assert.equal(stored[0].id, saved[0].id)
  const { data } = await (await post('episodes', { action: 'read', id: stored[0].id })).json()
  const clip = JSON.parse(gunzipSync(Buffer.from(data, 'base64')))
  assert.ok(clip.start <= moment.tick && clip.end >= moment.tick + 60)
  const row = clip.frames.find((f) => f.k === moment.tick).commands.find((c) => c[0] === clip.tank)
  assert.deepEqual(
    clip.models[saved[0].version].spec.wires.map((i) => row[2][i]),
    moment.inputs,
  )
  assert.deepEqual(row[1], moment.action)
  assert.deepEqual(errors, [])
  console.log('OK expedition diagnosis', {
    number,
    selected,
    count,
    tick: moment.tick,
    clip: [clip.start, clip.end],
    result,
  })
} catch (error) {
  if (page) {
    await page.screenshot({ path: '.tools/expedition-diagnosis-failure.png' }).catch(() => {})
    const panel = page.frameLocator('#liveNet iframe').locator('.dx-modal')
    if (await panel.count()) console.error((await panel.innerText()).slice(0, 1200))
  }
  throw error
} finally {
  await browser?.close()
  if (server.exitCode === null) {
    server.kill()
    await once(server, 'exit')
  }
  await unlink(bundle)
}
