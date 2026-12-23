import { build } from 'esbuild'
import { chromium } from 'playwright'
import { PGlite } from '@electric-sql/pglite'
import { WebSocket } from 'ws'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { spawn } from 'node:child_process'
import { mkdtemp, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { serialize, deserialize } from 'node:v8'
import { gunzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { checkCamera } from './monitorCamera.mjs'

// Run with WORLD_UI=1 and a built BETA_DIST to include desktop and phone checks.
const dir = await mkdtemp(join(tmpdir(), 'emergia-worlds-'))
const bundle = '.tools/worlds-' + crypto.randomUUID() + '.mjs'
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
const clients = []
let server, browser
async function start() {
  server = spawn(process.execPath, [bundle], {
    windowsHide: true,
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_URL: '',
      PUBLIC_ORIGIN: '',
      EMERGIA_TEST_DB: dir,
      ARION_API_KEY: '',
      INVITE: 'test',
      ADMIN_TOKEN: 'test-only',
      MAX_ARENAS: '3',
    },
  })
  server.stderr.pipe(process.stderr)
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => {
      throw Error('Server quit')
    }),
  ])
}
async function stop(signal) {
  if (server?.exitCode === null) {
    server.kill(signal)
    await once(server, 'exit')
    server = undefined
  }
}
async function api(i, path, body, status = 200, op = crypto.randomUUID()) {
  const res = await fetch(url + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    body: JSON.stringify(body),
    headers: {
      cookie: clients[i] ?? '',
      origin: url,
      'content-type': 'application/json',
      ...(op ? { 'idempotency-key': op } : {}),
      ...(path === 'admin' ? { authorization: 'Bearer test-only' } : {}),
    },
  })
  if (res.headers.has('set-cookie')) clients[i] = res.headers.get('set-cookie').split(';')[0]
  const result = await res.json()
  assert.equal(res.status, status, path + ' ' + JSON.stringify(result).slice(0, 100))
  return result
}
const deploy = (i, map, status = 200) =>
  api(i, 'deploy', { count: 1, version: 0, target: map.arenaId, worldId: map.worldId }, status)
async function chartUI(chart) {
  const instance = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
  const errors = []
  try {
    const context = await instance.newContext({ viewport: { width: 1366, height: 768 } })
    await context.addCookies([{ name: 'emergia', value: clients[0].split('=')[1], url }])
    const page = await context.newPage()
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(12000)
    await page.goto(url + '/index.html?colony=0')
    await page.locator('#options').click()
    await page.locator('#chartLesson').click()
    const dialog = page.locator('dialog.chart-lab[open]')
    await dialog.locator('canvas:visible').waitFor()
    assert.match(await dialog.locator('b').innerText(),/4096 × 4096/)
    assert.equal(await dialog.locator('select').first().inputValue(), chart.id)
    await dialog.getByText('Открыть на копии вида').click()
    const env = page.locator('#env')
    await page.waitForFunction(() => document.querySelector('#env')?.textContent.includes('4096 × 4096'))
    assert.match(await env.textContent(), /Разведка/)
    await page.waitForFunction(() => window.arena.camera().id != null)
    const camera = await page.evaluate(() => window.arena.camera())
    assert.ok(Math.hypot(camera.x - chart.home.x, camera.y - chart.home.y) < 360)
    await page.waitForFunction(() => {
      const {x,y}=window.arena.camera()
      const [cx,cy]=window.arena.cssToWorld(innerWidth / 2, innerHeight / 2)
      return Math.hypot(cx-x,cy-y)<100
    })
    if (process.env.PREVIEW) await page.screenshot({path:'.tools/chart-lab.png'})
    await page.locator('#toggle').click()
    await page.waitForFunction(() => parseInt(document.querySelector('#metrics').title) > 10)
    await page.locator('#toggle').click()
    await page.evaluate(() => window.studio.openNet('tank', window.arena.camera().id))
    await checkCamera(page, 'chart')
    await page.reload()
    await page.waitForFunction(() => document.querySelector('#env')?.textContent.includes('4096 × 4096'))
    assert.deepEqual(errors, [])
  } finally { await instance.close() }
}
async function ui(neighborMap) {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
  const errors = []
  for (const width of [1366, 390]) {
    await deploy(1, neighborMap)
    const context = await browser.newContext({ viewport: { width, height: 800 } })
    await context.addCookies([{ name: 'emergia', value: clients[0].split('=')[1], url }])
    const page = await context.newPage()
    page.on('pageerror', (e) => errors.push(e.message))
    page.setDefaultTimeout(10000)
    await page.goto(url)
    const button = page.locator('#openWorlds')
    await button.waitFor({ state: 'attached' })
    if (width < 800) await page.locator('#mobileDock').getByText('Рой').click()
    await button.click()
    const picker = page.locator('#worldPicker')
    await picker.locator('[data-world=cradle]').click()
    await picker.locator('.world-map .star[aria-pressed=true]').first().waitFor()
    const neighborSignal = picker.locator('[data-world=cradle] .world-signal')
    assert.equal(await neighborSignal.textContent(), '1 рой')
    const first = picker.locator('.world-map').first()
    assert.equal(await first.getAttribute('data-arena'), neighborMap.arenaId)
    assert.equal(await first.locator('.occupancy b').textContent(), '1 рой')
    if (process.env.WORLD_SHOTS) await page.screenshot({ path: '.tools/worlds-' + width + '.png' })
    assert.ok(await picker.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
    assert.ok(await picker.locator('header').evaluate((el) => el.scrollHeight <= el.clientHeight + 1))
    assert.ok(
      await picker
        .locator('button.star')
        .first()
        .evaluate((el) => el.clientWidth <= 44),
    )
    await first.getByRole('button', { name: 'Присоединиться' }).click()
    assert.equal((await api(0, 'me')).arena, undefined)
    await page.locator('#deploy').click()
    await page.locator('#clock:has-text("На карте")').waitFor({ state: 'attached' })
    assert.equal((await api(0, 'me')).arena, neighborMap.arenaId)
    if (width < 800) await page.locator('#mobileDock').getByText('Рой').click()
    await button.click()
    await picker.locator('.occupancy b:has-text("Ещё 1 рой")').waitFor()
    assert.equal(await neighborSignal.textContent(), '1 рой')
    assert.equal(await picker.getByRole('button', { name: 'Присоединиться' }).count(), 0)
    await api(1, 'recall', {})
    if (width < 800) await picker.locator('.reload').click()
    await neighborSignal.waitFor({ state: 'detached', timeout: 15000 })
    await page.keyboard.press('Escape')
    await page.locator('#recall').click()
    await page.locator('#recall').waitFor({ state: 'hidden' })
    await button.click()
    await picker.locator('[data-world=belt]').click()
    await picker.getByRole('button', { name: 'Выбрать', exact: true }).first().click()
    await button.getByText('Пояс астероидов', { exact: false }).waitFor()
    await page.locator('#deploy').click()
    await page.locator('#clock:has-text("На карте")').waitFor({ state: 'attached' })
    if (width < 800) await page.locator('#mobileDock').getByText('Рой').click()
    assert.equal((await api(0, 'me')).location.worldId, 'belt')
    await button.click()
    await picker.locator('[data-world=frontier]').click()
    await picker.locator('.world-warning:has-text("Отозвать всех")').waitFor()
    assert.equal(await picker.locator('.world-map button:last-child:enabled').count(), 0)
    await page.keyboard.press('Escape')
    await page.locator('#recall').click()
    await page.locator('#recall').waitFor({ state: 'hidden' })
    await context.close()
  }
  assert.deepEqual(errors, [])
}
try {
  await start()
  const owner = await api(0, 'join', { name: 'Cartographer', invite: 'test' })
  assert.equal(owner.migoDiscovered, false)
  await api(1, 'charts', undefined, 401)
  assert.deepEqual(await api(0, 'charts'), [])
  const list = await api(0, 'worlds')
  const [a, b] = list.filter((m) => m.worldId === 'cradle')
  const belt = list.find((m) => m.worldId === 'belt')
  const frontier = list.find((m) => m.worldId === 'frontier')
  const order = { worldId: 'belt', price: 800, revision: 0 }
  const manual = {
    action: 'manual',
    refs: [{ type: 'tech', id: 'skills' }],
    name: 'researchPath',
    args: { ref: 0 },
  }
  assert.match((await api(0, 'mentor', manual, 400)).error, /изучи технологию/)
  await api(0, 'world', order, 400)
  await deploy(0, belt, 400)
  await deploy(0, { ...belt, worldId: 'cradle' }, 400)
  await deploy(0, { ...a, arenaId: 'unknown' }, 400)
  for (let i = 0; i < 2; i++) await api(0, 'favorite', { arenaId: a.arenaId, favorite: true })
  assert.equal((await api(0, 'admin')).arenas.length, 0)
  assert.equal((await deploy(0, a)).arena, a.arenaId)
  const charts = [{ id:a.arenaId, name:a.name, worldId:a.worldId }]
  const chartPath = 'charts/' + a.arenaId
  assert.deepEqual(await api(0,'charts'), charts)
  await api(0, 'charts/' + b.arenaId, undefined, 404)
  const liveChart = await api(0, chartPath)
  assert.equal(liveChart.live,true)
  assert.equal(liveChart.side,4096)
  assert.ok(liveChart.sources.length)
  const mask = Buffer.from(liveChart.mask, 'base64')
  assert.equal(mask.length,8192)
  assert.ok(mask.some(b => b !== 255))
  const seen = ({x,y}) => {
    const k = Math.floor(y / 16) * 256 + Math.floor(x / 16)
    return !!(mask[k >> 3] & (1 << (k & 7)))
  }
  assert.ok(seen(liveChart.home))
  assert.ok(liveChart.loot.every(seen))
  assert.ok(liveChart.sources.every(s => seen(s) && s.period>0 && s.next>=0 && s.next<=s.period))
  assert.ok(liveChart.ores.every(o => o.chunks.every(seen)))
  // The edge of a known biome can be visible even when the centre is in fog.
  // Check these against the colony's recorded regions below.
  assert.ok(liveChart.regions.length)
  assert.ok(!/"(?:seed|recipe|bases|player|slots|models|terrain)":/.test(JSON.stringify(liveChart)))
  const watching = await api(0, 'observe/0?trace=0')
  assert.ok(watching.trace)
  await new Promise(resolve => setTimeout(resolve,300))
  const traced = await api(0, 'observe/' + watching.id + '?trace=0')
  const sample = traced.trace.history.at(-1)
  assert.equal(sample.decision, traced.decision)
  assert.deepEqual(sample.inputs, traced.inputs.map(([,v])=>v))
  assert.ok(sample.tick < traced.tick && traced.trace.history.length <= 16)
  assert.equal((await api(0,'observe/'+watching.id)).trace,undefined)
  const savedMoment = {
    action: 'save', id: crypto.randomUUID(), tank: watching.id, decisionTick: sample.tick,
    arena: a.arenaId, version: traced.version,
  }
  await api(0, 'episodes', { ...savedMoment, decisionTick: -1 }, 400)
  await api(0, 'episodes', { ...savedMoment, arena: b.arenaId }, 400)
  assert.equal((await api(0, 'episodes')).length, 0)
  await api(0, 'episodes', savedMoment)
  const {data} = await api(0, 'episodes', {action: 'read', id: savedMoment.id})
  const clip = JSON.parse(gunzipSync(Buffer.from(data, 'base64')))
  const row = clip.frames.find(f=>f.k===sample.tick).commands.find(c=>c[0]===watching.id)
  assert.deepEqual(clip.models[traced.version].spec.wires.map(i=>row[2][i]), sample.inputs)
  await deploy(0, b, 400)
  const invite = new URL((await api(0, 'invite', {})).link).hash.slice('#invite='.length)
  await api(0, 'recall', {})
  const archived = await api(0, chartPath)
  assert.deepEqual(archived.home, liveChart.home)
  assert.equal(archived.live, false)
  assert.deepEqual(archived.loot, [])
  assert.ok(archived.sources.length)
  if (process.env.CHART_UI || process.argv.includes('--chart-ui')) await chartUI(archived)
  assert.equal((await api(0, 'admin')).arenas.length, 0)
  await stop()
  // Only modify the disposable game. Simulate an overnight absence and an
  // unclaimed spore so the first frame exercises both loot transport formats.
  const db = new PGlite(dir)
  await db.query('update colonies set data=data || \'{"bank":3000,"spores":7}\'::jsonb where uid=$1', [
    owner.uid,
  ])
  await db.query('update research set data=\'["learning","orient"]\'::jsonb where uid=$1', [owner.uid])
  const [{ state }] = (await db.query('select state from arenas where id=$1', [a.arenaId])).rows
  const saved = deserialize(state)
  const [discovery] = (await db.query('select state from fog_charts where uid=$1 and arena=$2', [
    owner.uid, a.arenaId,
  ])).rows
  const survey = deserialize(discovery.state)
  const knownRegions = Array.from(survey.regions, i => saved.map.regions[i])
  assert.deepEqual(archived.regions, knownRegions.map(({ x, y, kind, r, outline }) => ({
    x, y, kind, r, ...(outline ? {outline: outline.map(({x, y}) => ({x, y}))} : {}),
  })))
  for (const z of liveChart.regions)
    assert.ok(knownRegions.some(r => r.x === z.x && r.y === z.y && r.kind === z.kind))
  saved.w.loot.push({
    id: saved.w.obj++,
    x: 1750,
    y: 999,
    vx: 0,
    vy: 0,
    kind: 'spore',
    spores: 1,
    seenBy: [],
    takenBy: [],
  })
  const atSpawn = saved.w.obj++
  const near = { x: saved.map.bases[0].x - 240, y: saved.map.bases[0].y }
  saved.w.loot.push({ ...saved.w.loot.at(-1), id: saved.w.obj++, ...near })
  saved.w.loot.push({
    ...saved.w.loot.at(-1),
    id: atSpawn,
    x: saved.map.bases[0].x + 48,
    y: saved.map.bases[0].y,
  })
  await db.query('update arenas set state=$2 where id=$1', [a.arenaId, serialize(saved)])
  await db.query('update world_maps set asleep=asleep-28800000 where id=$1', [a.arenaId])
  await db.close()
  await start()
  assert.equal((await api(0, 'admin')).arenas.length, 0)
  const star = (await api(0, 'worlds')).find((m) => m.favorite)
  assert.equal(star.arenaId, a.arenaId)
  assert.equal(star.population, 0)
  assert.equal((await api(0, 'me')).lastArena, a.arenaId)
  await api(0, 'world', { ...order, price: 0 }, 400)
  await api(0, 'world', { ...order, revision: 10 }, 400)
  await api(0, 'world', order, 400, null)
  const purchases = await Promise.all([0, 1].map(() => api(0, 'world', order, 200, 'same-purchase')))
  for (const p of purchases) {
    assert.equal(p.bank, 2200)
    assert.equal(p.spores, 7)
    assert.equal(p.migoDiscovered, true)
    assert.equal(p.arena, undefined)
    assert.deepEqual(p.worlds, ['belt'])
  }
  await api(0, 'world', order, 400)
  const friend = await api(1, 'join', { name: 'Responder', invite })
  assert.deepEqual(await api(1,'charts'),[])
  await api(1,chartPath,undefined,404)
  assert.deepEqual((await api(0,chartPath)).sources,archived.sources)
  assert.equal(friend.target, a.arenaId)
  // Let the first periodic save pass before the test run. No other commands
  // should force a save after pickup, including a graceful shutdown.
  await new Promise((resolve) => setTimeout(resolve, 1100))
  const restored = await deploy(1, a)
  assert.ok(restored.time >= saved.w.time + 28799)
  const ws = new WebSocket(url.replace('http', 'ws') + '/stream', {
    origin: url,
    headers: { cookie: clients[1] },
  })
  try {
    const frame = await new Promise((resolve, reject) => {
      ws.once('error', reject)
      ws.on('message', (buf) => {
        const d = JSON.parse(buf)
        if (d.diff) resolve(d)
      })
      setTimeout(() => reject(Error('frame timeout')), 8000).unref()
    })
    assert.equal(frame.worldId, 'cradle')
    assert.ok(frame.living && frame.shots && frame.diff.length)
    // The sample at spawn is in the bag. The distant sample is behind fog.
    assert.deepEqual(frame.sporeLoot, [[near.x, near.y]])
    assert.ok(frame.tanks[0].length > 9)
    assert.equal(frame.tanks[0][9], 1)
  } finally {
    ws.close()
  }
  await new Promise((resolve) => setTimeout(resolve, 2700))
  await stop('SIGKILL')
  const crashed = new PGlite(dir)
  const recovered = deserialize(
    (await crashed.query('select state from arenas where id=$1', [a.arenaId])).rows[0].state,
  ).w
  const bank = (await crashed.query('select data from colonies where uid=$1', [friend.uid])).rows[0].data
  assert.ok(recovered.livingEvents.some((e) => e.type === 'sporePickup' && e.object === atSpawn))
  assert.ok(!recovered.loot.some((m) => m.id === atSpawn))
  assert.equal(
    recovered.loot.filter((m) => m.spores).length + recovered.tanks[0].spores + bank.spores,
    3,
  )
  await crashed.close()
  await start()
  // With one simulator, a full offer for B must never redirect a request for A.
  assert.ok((await deploy(0, b)).queue.reason)
  await api(1, 'recall', {})
  assert.ok((await api(0, 'me')).queue.until)
  assert.equal((await deploy(0, a)).arena, a.arenaId)
  const purchased = await api(0, 'world', { worldId: 'frontier', price: 2200, revision: 1 })
  assert.ok(purchased.worlds.includes('frontier'))
  const unlock = { id: 'diagnose', revision: purchased.revision }
  for (let i = 0; i < 2; i++) {
    const updated = await api(0, 'unlock', unlock, 200, 'unlock-once')
    assert.ok(updated.tech.includes('diagnose'))
    assert.equal(updated.spores, 4)
    assert.equal(updated.bank - updated.total, purchased.bank - purchased.total)
  }
  assert.ok((await api(0, 'mentor', manual)).report)
  await api(0, 'recall', {})
  assert.equal((await deploy(0, frontier)).arena, frontier.arenaId)
  const foreign = new URL((await api(0, 'invite', {})).link).hash.slice('#invite='.length)
  const locked = await api(1, 'accept', { invite: foreign })
  assert.equal(locked.invitation.locked, true)
  await deploy(1, frontier, 400)
  assert.equal((await api(1, 'me')).queue, null)
  const toggle = (worldId, enabled) => api(0, 'admin', { action: 'worldAccess', worldId, enabled })
  await toggle('frontier', false)
  assert.ok((await api(0, 'worlds')).find((m) => m.arenaId === frontier.arenaId).paused)
  assert.match((await deploy(0, frontier, 400)).error, /приостановлен/)
  assert.equal((await api(0, 'me')).arena, frontier.arenaId)
  await toggle('belt', false)
  assert.match((await api(1, 'world', order, 400)).error, /приостановлен/)
  await toggle('belt', true)
  await deploy(1, b)
  await toggle('cradle', false)
  assert.equal((await api(1, 'me')).queue, null)
  await toggle('cradle', true)
  assert.ok((await deploy(1, b)).queue.reason)
  await stop()
  await start()
  const current = await api(0, 'me')
  assert.equal(current.arena, frontier.arenaId)
  assert.match((await deploy(0, frontier, 400)).error, /приостановлен/)
  await toggle('frontier', true)
  assert.deepEqual(current.worlds, ['belt', 'frontier'])
  assert.equal(current.spores, 4)
  assert.ok((await api(0, 'mentor', manual)).report)
  const same = await api(0, 'world', order, 200, 'same-purchase')
  assert.equal(same.revision, current.revision)
  assert.equal((await api(1, 'me')).queue.arenaId, b.arenaId)
  await api(0, 'recall', {})
  assert.ok((await api(1, 'me')).queue.until)
  assert.equal((await deploy(1, b)).arena, b.arenaId)
  // Recreate a pre-catalog active save in this test's temporary database.
  // Preserve the live run, then migrate on its first return.
  const before = await api(1, 'me')
  await stop()
  const legacy = new PGlite(dir)
  const existing = (await legacy.query('select state from arenas where id=$1', [b.arenaId])).rows[0]
  const arena = deserialize(existing.state)
  delete arena.w.worldId
  delete arena.w.living
  await legacy.query('update arenas set state=$2 where id=$1', [b.arenaId, serialize(arena)])
  await legacy.query('delete from world_maps where id=$1', [b.arenaId])
  await legacy.close()
  await start()
  const resumed = await api(1, 'me')
  assert.equal(resumed.arena, before.arena)
  assert.equal(resumed.slots[0].until, before.slots[0].until)
  assert.equal(resumed.location.worldId, 'cradle')
  assert.match((await deploy(1, b, 400)).error, /Карта обновится/)
  assert.match((await deploy(0, b)).queue.reason, /Карта обновится/)
  assert.equal((await api(1, 'me')).slots.length, before.slots.length)
  await api(1, 'recall', {})
  assert.ok((await api(0, 'me')).queue.until)
  assert.equal((await deploy(0, b)).arena, b.arenaId)
  await api(0, 'recall', {})
  // Both colonies previously used site 0. No reservation after recall.
  const first = await deploy(1, b)
  assert.equal(first.owner, 0)
  const relocated = await deploy(0, b)
  assert.equal(relocated.baseRelocated, true)
  assert.equal(relocated.owner, 1)
  assert.notDeepEqual(first.base, relocated.base)
  await api(1, 'recall', {})
  assert.equal((await deploy(0, b)).baseRelocated, undefined)
  assert.deepEqual((await api(0, 'me')).base, relocated.base)
  await api(0, 'recall', {})
  // The earlier site is free again, but the latest home on B takes priority.
  const again = await deploy(0, b)
  assert.equal(again.baseRelocated, undefined)
  assert.deepEqual(again.base, relocated.base)
  await api(0, 'recall', {})
  assert.equal((await deploy(0, a)).owner, 0)
  await api(0, 'recall', {})
  if (process.env.WORLD_UI) await ui(b)
  await stop()
  const migrated = new PGlite(dir)
  const returned = (await migrated.query('select state from arenas where id=$1', [b.arenaId])).rows[0]
  assert.equal(deserialize(returned.state).w.worldId, 'cradle')
  assert.ok(deserialize(returned.state).w.living)
  const chart = deserialize(
    (
      await migrated.query('select state from fog_charts where uid=$1 and arena=$2', [
        owner.uid,
        b.arenaId,
      ])
    ).rows[0].state,
  )
  assert.equal(chart.homeIndex, 1)
  assert.equal(chart.bases[0], null)
  assert.equal(chart.bases[1].name, owner.name)
  await migrated.query(`update colonies set data=data || '{"bank":12000}'::jsonb where uid=$1`, [
    owner.uid,
  ])
  await migrated.query(`update research set data=data || '["pop1","pop2"]'::jsonb where uid=$1`, [
    owner.uid,
  ])
  // Publication 1 points to revision 6. Intermediate revisions need not be published.
  await migrated.query('insert into models select uid,1,data from models where uid=$1 and version=0', [
    owner.uid,
  ])
  await migrated.query(
    `insert into species_versions(uid,id,family,num,hash,created,generation)
    select v.uid,'revision-six',family,6,hash,created+1,2 from species_versions v
    join publications p on p.node=v.id where v.uid=$1 and p.version=0`,
    [owner.uid],
  )
  await migrated.query("insert into publications(uid,node,version) values($1,'revision-six',1)", [
    owner.uid,
  ])
  await migrated.close()
  await start()
  await api(0, 'admin', { limit: 3 })
  const solo = await deploy(0, a)
  await deploy(0, b, 400)
  const unlocked = await api(0, 'unlock', { id: 'split', revision: solo.revision })
  const credit = unlocked.bank - unlocked.total
  const duo = await deploy(0, b)
  await api(0, 'deploy', { target: a.arenaId, version: 1, count: 1 }, 400)
  assert.equal(duo.arena, b.arenaId)
  assert.equal(duo.slots.length, 1)
  assert.deepEqual(duo.fleetVersions, [0, 0])
  assert.equal(duo.used.mass, 2 * solo.used.mass)
  assert.equal(duo.expeditionNo, solo.expeditionNo + 1)
  await api(1, 'focus', { target: a.arenaId }, 400)
  await api(0, 'recall', { arena: a.arenaId }, 400)
  const third = await api(0, 'deploy', { target: belt.arenaId, count: 3, version: 0 })
  assert.equal(third.detachments.length, 3)
  assert.equal(third.fleetVersions.length, 5)
  await deploy(0, a, 400)
  const reduced = await api(0, 'recall', { arena: belt.arenaId, count: 2 })
  assert.equal(reduced.slots.length, 1)
  assert.equal(reduced.fleetVersions.length, 3)
  const switched = await api(0, 'focus', { target: a.arenaId })
  assert.equal(switched.arena, a.arenaId)
  assert.equal(switched.expeditionNo, solo.expeditionNo)
  assert.deepEqual(switched.base, solo.base)
  const upgrade = await api(0, 'unlock', { id: 'mass1', revision: switched.revision })
  await stop()
  await start()
  const resumedFleet = await api(0, 'me')
  assert.equal(resumedFleet.arena, a.arenaId)
  assert.equal(resumedFleet.detachments.length, 3)
  assert.equal(resumedFleet.slots[0].until, solo.slots[0].until)
  assert.equal(resumedFleet.used.mass, 3 * solo.used.mass)
  assert.equal(resumedFleet.revision, upgrade.revision)
  const report = await api(0, 'history/report')
  assert.equal(Object.keys(report.activeMaps).length, 3)
  for (const map of Object.values(report.activeMaps)) {
    assert.ok(map.worldId && map.slots > 0)
    assert.ok(map.coverage.explored > 0 && map.coverage.explored <= map.coverage.cells)
  }
  assert.equal(report.activeMaps[solo.expeditionNo].name, resumedFleet.location.name)
  assert.equal(report.versionNumbers[1], 6)
  if (browser) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 840 } })
    await context.addCookies([{ name: 'emergia', value: clients[0].split('=')[1], url }])
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    await page.goto(url)
    await page.locator('#openWorlds').click()
    const squad = page.locator('[data-squad="' + b.arenaId + '"]')
    await squad.waitFor()
    await page.locator('#worldPicker .world-map').first().waitFor()
    assert.equal(await page.locator('[data-squad]').count(), 3)
    if (process.env.WORLD_SHOTS) await page.screenshot({ path: '.tools/split-fleet.png' })
    await squad.click()
    await page.locator('#worldPicker').waitFor({ state: 'hidden' })
    assert.equal((await api(0, 'me')).arena, b.arenaId)
    await context.close()
  }
  for (const map of [b, a, belt]) {
    const seen = await api(0, 'focus', { target: map.arenaId })
    assert.ok(seen.tech.includes('mass1'))
    assert.ok(Math.abs(seen.bank - seen.total - (credit - 150)) < 0.00001)
    const remaining = await api(0, 'recall', { arena: map.arenaId })
    assert.equal(remaining.detachments.length, seen.detachments.length - 1)
    assert.equal(remaining.fleetVersions.length, remaining.detachments.length)
  }
  assert.equal((await api(0, 'me')).arena, undefined)
  const numbered = await api(0, 'deploy', { target: a.arenaId, version: 1, count: 1 })
  assert.equal(numbered.slots[0].version, 1)
  assert.equal(numbered.versionNumbers[1], 6)
  if (browser) {
    const context = await browser.newContext({ viewport: { width: 1366, height: 840 } })
    await context.addCookies([{ name: 'emergia', value: clients[0].split('=')[1], url }])
    const page = await context.newPage()
    page.setDefaultTimeout(10000)
    await page.goto(url)
    await page.locator('#population .tank-choice[role=button] strong:has-text("v6")').waitFor()
    assert.match(await page.locator('#version option:checked').textContent(), /^v6 /)
    await page.locator('#population .tank-choice').first().click()
    await page.locator('#telemetry .cos-label:has-text("v6")').waitFor()
    await page.locator('#expedition').click()
    await page.locator('#launchMap').click()
    await page.locator('[data-arena="' + b.arenaId + '"] button:last-child').click()
    await page.locator('#launchMap.away').waitFor()
    await page.locator('#count').fill('2')
    await page.locator('#deploy').click()
    await page.locator('#partialRecall').waitFor()
    assert.deepEqual((await api(0, 'me')).fleetVersions, [1, 1, 1])
    await page.locator('#returnPart').click()
    await page.locator('#partialRecall').waitFor({ state: 'hidden' })
    assert.deepEqual((await api(0, 'me')).fleetVersions, [1, 1])
    await page.locator('#recall').click()
    await page.locator('#swarmCount:has-text("1 / 5 на карте")').waitFor()
    assert.equal((await api(0, 'me')).arena, a.arenaId)
    await context.close()
  }
  await api(0, 'recall', {})
  console.log(
    'OK worlds, favorites, billing, invites, queues, idle, spores, split squads, family version numbers',
  )
} finally {
  await browser?.close()
  await stop()
  await unlink(bundle)
}
