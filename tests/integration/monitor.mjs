import { launch } from './launch.mjs'
import { checkCamera } from './monitorCamera.mjs'
import assert from 'node:assert/strict'
const { browser, url, close } = await launch()
try {
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors = []
  p.on('pageerror', (err) => {
    errors.push(err.message)
    console.error(err.message)
  })
  p.setDefaultTimeout(5000)
  await p.goto(url)
  await p.waitForSelector('#toggle:enabled')
  await p.click('[data-view=edit]')
  await p.selectOption('#editor #designFamily', 'courier')
  assert.match(await p.innerText('.net-advisor'), /обученными весами/)
  await p.click('#editor .sensor-select[data-sensor=ring]')
  const side = p.locator('#signals-ring .signal-name').filter({ hasText: 'Слева / справа' })
  const right = p.locator('#signals-ring .wire[data-index="67"]')
  assert.equal(await right.getAttribute('aria-pressed'), 'true')
  await side.click()
  assert.match(await p.innerText('#signals-ring .wire-tip'), /−1 строго слева, \+1 строго справа/)
  assert.equal(await right.getAttribute('aria-pressed'), 'true')
  await p.screenshot({ path: '.tools/input-help.png' })
  await side.click()
  await p.getByText('Выпустить на арену', { exact: true }).click()
  await p.waitForFunction(() => document.querySelector('#model').options.length === 4)
  await p.keyboard.press('Escape')
  await p.evaluate(() => window.studio.openNet('species', 3))
  await p.waitForSelector('#monitor .neuron')
  await checkCamera(p, 'lab')
  assert.equal(await p.locator('#mon-net .neuron[data-kind=in]').count(), 6)
  assert.match(await p.innerText('#mon-net'), /К базе по X/)
  const scope = p.locator('#mon-net .mon-link-mode')
  const paths = p.locator('.mon-layers svg path')
  const all = p.getByRole('button', { name: 'Все связи', exact: true })
  await scope.filter({ hasText: /Активные · \d+ из 40/ }).waitFor()
  const active = await paths.count()
  assert(active > 0 && active < 40)
  assert.equal(await scope.innerText(), 'Активные · ' + active + ' из 40')
  await p.screenshot({ path: '.tools/monitor.png' })
  const sandbox = p.locator('.decision-lab')
  await p.click('.decision-launch')
  await sandbox.waitFor()
  const original = await sandbox.locator('.dl-commands').innerText()
  await sandbox.locator('[data-wire="55"] input').fill('1')
  await sandbox.locator('.dl-neuron').first().click()
  assert.match(await sandbox.innerText(), /Изменений · 2/)
  await sandbox.locator('[data-output="fy"]').click()
  assert.match(await sandbox.locator('.dl-detail').innerText(), /сила Y/)
  const normal = await sandbox.boundingBox()
  const expand = sandbox.getByRole('button', { name: 'Развернуть на весь экран' })
  await expand.click()
  assert.deepEqual(await sandbox.boundingBox(), { x: 0, y: 0, ...p.viewportSize() })
  await sandbox.getByRole('button', { name: 'Свернуть до обычного размера' }).click()
  assert.deepEqual(await sandbox.boundingBox(), normal)
  await expand.click()
  await p.keyboard.press('Escape')
  assert.deepEqual(await sandbox.boundingBox(), normal)
  assert.match(await sandbox.innerText(), /Изменений · 2/)
  assert.match(await sandbox.locator('.dl-detail').innerText(), /сила Y/)
  await p.screenshot({ path: '.tools/monitor-experiment.png' })
  await sandbox.locator('.dl-reset').click()
  assert.equal(await sandbox.locator('.dl-commands').innerText(), original)
  await p.keyboard.press('Escape')
  await sandbox.waitFor({ state: 'detached' })
  assert.ok(await p.locator('#monitor').isVisible())
  await p.locator('#mon-net .neuron[data-kind=out]').first().hover()
  assert.equal(await p.locator('#monitor [role=tooltip]').count(), 0)
  await p.locator('#mon-net .neuron[data-kind=in][data-index="4"]').click()
  await scope.filter({ hasText: 'Выбран узел · 5 из 40' }).waitFor()
  const inputs = await paths.evaluateAll((items) =>
    items.map((path) => ['stroke-width', 'stroke-opacity'].map((k) => Number(path.getAttribute(k)))),
  )
  assert.equal(inputs.length, 5)
  assert(inputs[0][0] < inputs[4][0] && inputs[0][1] < inputs[4][1])
  const amounts = p.locator('.mon-layers .mon-contribution')
  assert.equal(await amounts.count(), 5)
  await p.locator('#mon-net .neuron[data-kind=hid]').first().click()
  await scope.filter({ hasText: 'Выбран узел · 8 из 40' }).waitFor()
  assert.equal(await amounts.locator('text').count(), 8)
  assert.equal(await p.locator('.mon-contribution[data-side=in]').count(), 6)
  assert.equal(await p.locator('.mon-contribution[data-side=out]').count(), 2)
  assert.equal(await p.locator('.mon-contribution[data-sign=zero]').first().textContent(), '0')
  assert.match(await p.innerText('.mon-summary'), /сигнал × вес/)
  assert.match(await p.innerText('.mon-note'), /Сумма со смещением/)
  const separate = () =>
    amounts.evaluateAll((items) => {
      const area = items[0].closest('.mon-layers').getBoundingClientRect()
      const boxes = items.map((el) => el.getBoundingClientRect())
      return (
        boxes.length === 8 &&
        boxes.every(
          (a, i) =>
            a.width &&
            a.height &&
            a.left >= area.left &&
            a.right <= area.right &&
            boxes.every(
              (b, j) =>
                i === j ||
                a.bottom <= b.top ||
                a.top >= b.bottom ||
                a.right <= b.left ||
                a.left >= b.right,
            ),
        )
      )
    })
  assert.ok(await separate())
  await p.locator('#mon-net').screenshot({ path: '.tools/lines-selected.png' })
  await p.setViewportSize({ width: 390, height: 844 })
  await checkCamera(p, 'phone')
  await p.locator('#mon-net').screenshot({ path: '.tools/lines-mobile.png' })
  assert.ok(await separate())
  await p.setViewportSize({ width: 1366, height: 768 })
  await p.locator('#mon-net .neuron[data-kind=out]').first().click()
  await scope.filter({ hasText: 'Выбран узел · 5 из 40' }).waitFor()
  assert.equal(await p.locator('.mon-contribution[data-side=in]').count(), 5)
  await all.click()
  await scope.filter({ hasText: 'Все · 40 из 40' }).waitFor()
  assert.equal(await paths.count(), 40)
  assert.equal(await amounts.count(), 0)
  assert.equal(
    await paths.evaluateAll(
      (items) => items.filter((path) => path.getAttribute('stroke') === '#5487ac').length,
    ),
    40 - active,
  )
  await all.click()
  await scope.filter({ hasText: /Активные/ }).waitFor()
  await p.click('#mon-inputs [data-sensor=point]')
  await p.waitForSelector('#mon-inputs canvas[data-gauge=point]')
  await p.locator('#mon-net .neuron[data-kind=hid]').first().click()
  await p.click('.timeline-toggle')
  await p.screenshot({ path: '.tools/trace.png' })
  // Two weak inputs and a zero must not replace the strongest number in a fan-in.
  await p.click('.timeline-toggle')
  await p.evaluate(() => {
    const sync = window.monitor.sync
    window.monitor.sync = (snap, watch) => {
      if (snap.inspect?.layers?.length) {
        const view = structuredClone(snap.inspect)
        const layer = view.layers[0]
        view.inputs.push({ index: 124, name: 'Ускоритель готов', value: 0 })
        view.effectiveInputs = [1 / 12, 1, -0.94, -0.34, 1, 0.08, 0]
        view.inputs.forEach((v, i) => {
          v.value = view.effectiveInputs[i]
        })
        layer.weights = [
          [92.52, -1.15, -0.05, -0.17, -0.001, -0.2, 0.12],
          ...layer.weights.slice(1).map((row) => [...row, 0]),
        ]
        layer.units[0] = {
          out: 1,
          sum: 6.6478,
          bias: 0,
          top: [{ name: view.inputs[0].name, weight: 92.52, value: 1 / 12, product: 7.71 }],
        }
        view.commands[0].weights[0] = 0.57
        view.commands[1].weights[0] = 5.35
        view.commands.push({
          key: 'boost',
          name: 'Ускоритель',
          kind: 'binary',
          value: 0.78,
          weights: [0.61, 0, 0, 0, 0],
        })
        snap = { ...snap, inspect: view }
      }
      window.seamFrame = snap
      sync(snap, watch)
    }
    window.worldSend({ op: 'start' })
  })
  await p.waitForSelector('#mon-net .neuron[data-kind=in][data-index="6"]')
  await p.locator('#mon-net .neuron[data-kind=hid]').first().click()
  await scope.filter({ hasText: 'Выбран узел · 10 из 50' }).waitFor()
  const products = (side) =>
    p.locator('.mon-contribution[data-side=' + side + '] text').allTextContents()
  assert.deepEqual(
    (await products('in')).map(Number).sort((a, b) => a - b),
    [-1.15, -0.016, -0.001, 0, 0.047, 0.058, 7.71],
  )
  assert.deepEqual(
    (await products('out')).map(Number).sort((a, b) => a - b),
    [0.57, 0.61, 5.35],
  )
  // Both axes wrap. The neighbour should appear and be clickable across the corner.
  await p.click('.mon-camera [data-mode=unit]')
  const neighbour = await p.evaluate(async () => {
    const [a, b] = window.seamFrame.tanks.filter((t) => t.species === 3)
    const side = window.seamFrame.arena
    const tanks = [
      { ...a, x: 10, y: 10 },
      { ...b, x: side - 70, y: side - 70 },
    ]
    window.monitor.sync(
      { ...window.seamFrame, tanks, inspect: null },
      { kind: 'tank', id: a.id, species: 3 },
    )
    await new Promise(requestAnimationFrame)
    const canvas = document.querySelector('#mon-arena')
    const offset = (80 * Math.min(canvas.clientWidth, canvas.clientHeight)) / 340
    const x = canvas.clientWidth / 2 - offset
    const y = canvas.clientHeight / 2 - offset
    const frame = canvas.getBoundingClientRect()
    const pixels = canvas.getContext('2d').getImageData(x - 9, y - 9, 18, 18)
    canvas.dispatchEvent(new MouseEvent('click', { clientX: x + frame.left, clientY: y + frame.top }))
    return { id: b.id, colors: new Set(new Uint32Array(pixels.data.buffer)).size }
  })
  assert.ok(neighbour.colors > 12)
  await p
    .locator('.mon-name')
    .filter({ hasText: 'Юнит #' + neighbour.id + ' ·' })
    .waitFor()
  assert.equal(await p.locator('.mon-camera [data-mode=unit]').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(errors, [])
} finally {
  await close()
}
