import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright'

const port = '4296'
const url = 'http://127.0.0.1:' + port
const server = spawn(process.execPath, [process.env.TEST_SERVER || '.tools/emergia.mjs'], {
  windowsHide: true,
  env: {
    ...process.env,
    PORT: port,
    DATABASE_URL: '',
    PUBLIC_ORIGIN: '',
    EMERGIA_TEST_DB: await mkdtemp(join(tmpdir(), 'emergia-constructor-')),
    EMERGIA_ONBOARDING: '',
    BETA_DIST: process.env.BETA_DIST || 'dist',
    ARION_API_KEY: '',
    INVITE: 'test',
  },
})
server.stderr.pipe(process.stderr)
let browser
try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => { throw Error('server quit') }),
  ])
  browser = await chromium.launch()
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  p.setDefaultTimeout(7500)
  const errors = []
  p.on('pageerror', e => errors.push(e.message))
  const api = async (path, data) => {
    const r = await p.request.fetch(url + '/api/' + path, {
      method: data ? 'POST' : 'GET', headers: { origin: url }, data,
    })
    const result = await r.json()
    assert.ok(r.ok(), result.error)
    return result
  }
  const library = (action, data) => api('library', action && { action, ...data, request: crypto.randomUUID() })
  const read = id => library('read', { id })
  await api('join', { name: 'Designer', invite: 'test' })
  const factory = (await library()).nodes.find(n => n.pub === 0)
  const model = await read(factory.id)
  model.spec.name = 'Орион'
  const first = (await library('save', { model, id: factory.id, newName: model.spec.name })).id
  model.spec.name = 'Орион II'
  model.weights['hidden.0.weight'][0] = 0.125
  const second = (await library('save', { model, id: first })).id
  const nodes = (await library()).nodes
  const id = nodes.find(n => n.id === first).family
  let reads = 0
  p.on('request', r => {
    if (r.url().endsWith('/api/library') && r.postDataJSON()?.action === 'read') reads++
  })
  const family = p.locator('#designFamily')
  const version = p.locator('#designVersion')
  const name = p.locator('#editor .species-settings .field input')
  const button = text => p.locator('#editor').getByRole('button', { name: text, exact: true })
  await p.goto(url + '/index.html?colony=0')
  await p.waitForSelector('#toggle:enabled')
  await p.click('[data-view=edit]')
  await family.selectOption(id)
  assert.equal(await version.inputValue(), second)
  assert.equal(await name.inputValue(), 'Орион II')
  assert.doesNotMatch(await p.locator('#editor').innerText(), /Эталон|Последователь/)
  for (const width of [1366, 390, 1920]) {
    await p.setViewportSize({ width, height: width === 1920 ? 1080 : 800 })
    await family.scrollIntoViewIfNeeded()
    for (const el of [family, version]) {
      const box = await el.boundingBox()
      assert.ok(box.width > 100 && box.x >= 0 && box.x + box.width <= width, JSON.stringify(box))
    }
    if (process.env.PREVIEW) await p.screenshot({path: '.tools/constructor-' + width + '.png'})
  }
  await version.selectOption(first)
  assert.equal(await name.inputValue(), 'Орион')
  assert.equal(reads, 0)
  assert.equal((await library()).nodes.length, nodes.length)
  await name.fill('Правки')
  p.once('dialog', d => d.dismiss())
  await family.selectOption(factory.family)
  assert.equal(await name.inputValue(), 'Правки')
  assert.equal(await family.inputValue(), id)
  assert.equal(await version.inputValue(), first)
  await button('Отменить').click()
  assert.equal(await name.inputValue(), 'Орион')
  await name.fill('Ответвление')
  await button('Сохранить версию').click()
  await p.waitForSelector('#tree .tree-node.selected')
  const saved = (await library()).nodes.find(n => n.spec.name === 'Ответвление')
  assert.deepEqual(saved.parents, [first])
  assert.equal(saved.family, id)
  assert.equal(saved.num, 3)
  assert.deepEqual((await read(saved.id)).weights, (await read(first)).weights)
  assert.deepEqual((await read(second)).weights, model.weights)
  assert.equal((await read(first)).spec.name, 'Орион')
  await p.click('#tree [aria-label="К популяции"]')
  await p.click('[data-view=edit]')
  await family.selectOption(id)
  assert.equal(await version.inputValue(), saved.id)
  await version.selectOption(second)
  await p.click('#editor .sensor-select[data-sensor=ring]')
  await p.click('#signals-ring .wire[data-index="67"]')
  assert.match(await p.innerText('.design-source [role=status]'), /новые веса/)
  const prompt = p.waitForEvent('dialog').then(async d => {
    await d.dismiss()
    return d.message()
  })
  await button('Сохранить версию').click()
  assert.match(await prompt, /случайные веса/)
  await button('Отменить').click()
  assert.match(await p.innerText('.design-source [role=status]'), /веса сохранятся/)
  await button('Выпустить в лаборатории').click()
  await p.waitForSelector('#dock .lineage[data-source="' + second + '"]')
  assert.equal((await library()).nodes.length, nodes.length + 1)
  await library('meta', { id: saved.id, arch: true })
  await p.reload()
  await p.waitForSelector('#toggle:enabled')
  await p.click('[data-view=edit]')
  await family.selectOption(id)
  assert.equal(await version.inputValue(), second)
  await version.selectOption(saved.id)
  assert.equal(await name.inputValue(), 'Ответвление')
  assert.match(await version.locator('option:checked').innerText(), /архив/)
  assert.ok((await library()).nodes.find(n => n.id === saved.id).arch)
  assert.deepEqual(errors, [])
  console.log('OK constructor: direct selection, mobile, draft guard, branch and inherited weights')
} finally {
  await browser?.close()
  if (server.exitCode === null) {
    server.kill()
    await once(server, 'exit')
  }
}
