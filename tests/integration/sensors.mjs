import assert from 'node:assert/strict'
import { launch } from './launch.mjs'
const { browser, url, close } = await launch()
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(5000)
  await p.goto(url)
  await p.waitForSelector('#toggle:enabled')
  const capture = async (name) => {
    if (process.env.PREVIEW) await p.screenshot({ path: '.tools/' + name + '.png' })
  }
  await p.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.snap = s
      ingest(s)
    }
    window.arena.send({ op: 'budget', speed: 65 })
  })
  await p.waitForFunction(() => window.snap?.tanks.length)
  const [x, y] = await p.evaluate(() => {
    const t = window.snap.tanks[0]
    const [ox, oy] = window.arena.cssToWorld(0, 0)
    const scale = window.arena.cssToWorld(1, 0)[0] - ox
    return [(t.x - ox) / scale, (t.y - oy) / scale]
  })
  await p.mouse.click(x, y)
  await p.waitForSelector('#sense-inputs canvas[data-gauge=dome]')
  await p.waitForTimeout(600)
  await capture('sensed')
  await p.click('#tankEyes')
  await p.waitForSelector('#eyes[open] canvas')
  await p.waitForSelector('#eyes .eye-chat .eye-log span')
  assert.ok(await p.locator('#eyes .eye-view canvas[aria-label]').isVisible())
  assert.match(await p.locator('#eyes .eye-stats').innerText(), /\/ 100/)
  assert.equal(await p.locator('#eyes .eye-info').isVisible(), false)
  assert.equal(await p.locator('#eyes .eye-windshield .eye-stats b').count(), 4)
  await p.click('#eyes .eye-requests button:has-text("Груз")')
  assert.match(await p.locator('#eyes .eye-radio-log').innerText(), /Сколько груза в пути/)
  await capture('radioLab')
  // Both transfers can fall between two display frames with no net inventory change.
  await p.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (snapshot) => {
      window.arena.ingest = ingest
      snapshot.telemetry.cargo.material += 2
      snapshot.telemetry.cargo.delivered += 2
      ingest(snapshot)
    }
    window.arena.send({ op: 'budget', speed: 65 })
  })
  for (const kind of ['material', 'delivered']) {
    await p.waitForSelector('#eyes .eye-transfer[data-transfer=' + kind + ']')
    if (process.env.PREVIEW) {
      await p.waitForTimeout(425)
      await capture('cargo-' + kind)
    }
  }
  await p.waitForSelector('#eyes .eye-transfer[data-transfer]', {state:'detached'})
  await p.keyboard.down('Space')
  await p.waitForFunction(() => !window.snap.paused)
  await p.keyboard.down('Space')
  await p.keyboard.up('Space')
  await p.waitForTimeout(200)
  assert.ok(await p.evaluate(() => !window.snap.paused && document.querySelector('#eyes').open))
  await p.keyboard.press('Space')
  await p.waitForFunction(() => window.snap.paused)
  await p.click('#eyeTeach')
  await p.waitForFunction(() => window.snap.teacher === window.snap.telemetry.id)
  await p.keyboard.press('Space')
  await p.waitForFunction(() => !window.snap.paused && window.snap.teacher != null)
  await p.keyboard.down('d')
  await p.waitForFunction(() =>
    window.snap.telemetry.actions.some((a) => a.key === 'fx' && a.value === 1),
  )
  await p.keyboard.up('d')
  assert.match(await p.locator('#eyes .eye-chat .eye-log').innerText(), /Пилот/)
  await p.click('#diagnose')
  await p.waitForSelector('#eyes .eye-info b')
  assert.ok(await p.locator('#eyes .eye-stats').isVisible())
  await p.click('#perceive')
  assert.match(await p.locator('#eyes .eye-radio-log').innerText(), /Сколько груза в пути/)
  await p.keyboard.press('Space')
  await p.waitForFunction(() => window.snap.paused && window.snap.teacher != null)
  await p.click('#eyeTeach')
  await p.keyboard.press('Escape')
  await p.waitForSelector('#eyes', { state: 'hidden' })
  await p.waitForFunction(() => window.snap.teacher === null)
  await p.click('#senseToggle')
  await p.waitForSelector('#stats')
  await p.click('#senseToggle')
  await p.click('#senseExit')
  await p.waitForSelector('#sensors', { state: 'hidden' })
  await p.evaluate(() => {
    const body = window.snap.species[0].body
    window.arena.send({
      op: 'release',
      spec: {
        ...body,
        inputs: ['dome', 'ring', 'touch', 'body', 'memory', 'marker', 'point', 'lidar'],
        wires: [...Array.from({ length: 107 }, (_, i) => i), 131, 139],
        name: 'Тест',
        population: 1,
        seeded: 1,
      },
    })
  })
  await p.waitForFunction(() => window.snap.species.length === 4)
  await p.evaluate(() => {
    window.arena.send({ op: 'marker', x: 200, y: 700 })
    window.arena.followTank(window.snap.tanks.find((t) => t.species === 3).id)
  })
  await p.waitForFunction(() => window.snap.telemetry?.inputs?.find((x) => x.index === 87)?.value === 1)
  await p.waitForSelector('#sense-inputs canvas[data-gauge=body]')
  assert(await p.evaluate(() => [131, 139].every(id => window.snap.telemetry.inputs.some(input => input.index === id))))
  assert.equal(await p.locator('#sense-inputs canvas').count(), 8)
  await p.waitForTimeout(500)
  await capture('allSensors')
  await p.click('#sensorDetails')
  const rows = p.locator('#sense-inputs.expanded .gauge pre')
  assert.equal(await rows.count(), 8)
  for (const row of await rows.all()) {
    assert(await row.isVisible())
    assert.equal(
      await row.textContent(),
      await row.evaluate((el) => el.parentElement.querySelector('canvas').dataset.readings),
    )
  }
  await p.click('#sensorDetails')
  assert.equal(await p.locator('#sense-inputs .gauge pre:visible').count(), 0)
  await p.click('#tankEyes')
  assert.equal(await p.locator('#eyes article').count(), 8)
  for (const mode of ['perceive', 'diagnose']) {
    await p.click('#' + mode)
    await p.waitForTimeout(100)
    const sizes = await p
      .locator('#eyes canvas')
      .evaluateAll((nodes) => nodes.map((c) => [c.clientWidth, c.clientHeight]))
    console.log(mode, sizes)
    assert.ok(sizes.every(([w, h]) => Math.min(w, h) >= 195))
    await capture(mode === 'perceive' ? 'eyesAll' : 'eyesDiagnostics')
  }
  await p.click('#perceive')
  await p.click('#eyes article button >> nth=0')
  await p.waitForSelector('#allEyes')
  assert.equal(await p.locator('#eyes article').count(), 1)
  assert.equal(await p.locator('#eyes [data-input]').count(), 27)
  await capture('eyesZoom')
  await p.setViewportSize({width:390,height:844})
  const cabin = await p.locator('#eyes .eye-view').boundingBox()
  const chat = await p.locator('#eyes .eye-chat').boundingBox()
  assert.ok(cabin && chat && chat.y >= cabin.y + cabin.height)
  assert.ok(await p.locator('#eyes').evaluate(el => el.scrollWidth <= el.clientWidth))
  await capture('eyesMobile')
  await p.setViewportSize({width:1366,height:768})
  await p.click('#allEyes')
  await p.click('#leaveEyes')
  await p.click('[data-view=monitor]')
  await p.click('#mon-inputs .gauge-tabs [data-sensor=lidar]')
  await p.waitForSelector('#mon-inputs canvas[data-gauge=lidar]')
  const monitor = await p.locator('#mon-inputs output.gauge-values').allTextContents()
  assert.equal(monitor.length, 8)
  assert.deepEqual(monitor, await p.locator('#sense-inputs output.gauge-values').allTextContents())
  await capture('sensorMon')
  await p.click('#monitor .mon-x')
  await p.keyboard.press('Escape')
  await p.waitForSelector('#sensors', { state: 'hidden' })
  await p.evaluate(() => {
    const body = window.snap.species[0].body
    window.arena.send({
      op: 'release',
      spec: { ...body, inputs: ['ring'], wires: [66], name: 'Дальномер', population: 1, seeded: 1 },
    })
  })
  await p.waitForFunction(() => window.snap.tanks.some((t) => t.species === 4))
  await p.evaluate(() => {
    const tank = window.snap.tanks.find((t) => t.species === 4)
    window.arena.send({ op: 'place', kind: 'material', x: tank.x + window.snap.ring * 0.7, y: tank.y })
    window.arena.followTank(tank.id)
  })
  await p.waitForFunction(
    () => window.snap.telemetry?.inputs.length === 1 && window.snap.telemetry.inputs[0].value > 0,
  )
  await p.click('#tankEyes')
  await p.waitForSelector('#eyes canvas[data-sensor=ring]')
  assert.match(await p.locator('#eyes output').innerText(), /объект.*%/)
  assert.doesNotMatch(await p.locator('#eyes output').innerText(), /материал|°/)
  await capture('distanceOnly')
  await p.keyboard.press('Escape')
  assert.deepEqual(errors, [])
  console.log('Focus / teacher / all eight sensor groups / monitor parity / exit OK')
} finally {
  await close()
}
