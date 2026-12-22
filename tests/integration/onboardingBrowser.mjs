import { chromium } from 'playwright'
import { build } from 'esbuild'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'

await mkdir('.tools', { recursive: true })
const dir = await mkdtemp('.tools/course-browser-')
const url = 'http://127.0.0.1:4298'
const adminToken = randomUUID()
const outfile = join(dir, 'server.mjs')
await build({
  entryPoints: ['server/public.mjs'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  packages: 'external',
  outfile,
})
const child = spawn(process.execPath, [outfile], {
  windowsHide: true,
  env: {
    ...process.env,
    PORT: '4298',
    ADMIN_TOKEN: adminToken,
    ALLOW_PUBLIC: 'yes',
    EMERGIA_ONBOARDING: 'all',
    EMERGIA_TEST_DB: join(dir, 'db'),
    DATABASE_URL: '',
    PUBLIC_ORIGIN: '',
    BETA_DIST: process.env.BETA_DIST || 'dist',
  },
})
child.stderr.pipe(process.stderr)
const browser = await chromium.launch()
const errors = []
async function fly(width, mode) {
  const mobile = width < 700
  const p = await browser.newPage({ viewport: { width, height: mobile ? 844 : 800 }, hasTouch: mobile })
  const snap = async (label) => {
    if (process.env.COURSE_SNAPS)
      await p.screenshot({ path: '.tools/flight-' + width + '-' + label + '.png' })
    assert(
      await p.locator('#firstFlight').evaluate((el) => el.clientWidth >= el.scrollWidth - 1),
      'overflow at ' + label,
    )
  }
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  p.on('response', (res) => {
    if (res.status() >= 400 && res.status() !== 401) console.error(res.status(), res.url())
  })
  const click = (sel) => p.locator(sel).click()
  const at = (t) =>
    p.waitForFunction(
      (t) => parseFloat(document.querySelector('[data-clock]')?.textContent.replace(',', '.')) >= t,
      t,
    )
  const fl = (name) => click('[data-fl=' + name + ']')
  try {
    const invite = mode === 'touch' ? 'used-link' : undefined
    await p.goto(invite ? url + '/#invite=' + invite : url)
    await p.fill('#name', 'Пилот ' + mode)
    assert.equal(await p.locator('#invite').count(), 0)
    assert.equal(new URL(p.url()).hash, '')
    if (mode === 'keyboard')
      await p.evaluate(() => {
        const input = document.createElement('input')
        input.id = 'invite'
        input.type = 'hidden'
        input.value = 'unwanted-autofill'
        document.querySelector('#enter').append(input)
      })
    const join = p.waitForRequest((req) => req.url() === url + '/api/join')
    await click('#enter button')
    assert.deepEqual((await join).postDataJSON(), { name: 'Пилот ' + mode, mobile })
    await p.waitForSelector('[data-fl=start]')
    await snap('intro')
    await fl('start')
    await p.waitForFunction(() => document.querySelector('[data-n=sum]')?.innerText.split(' ')[0] > 0)
    await snap('flying')
    await fl('pause')
    const held = await p.innerText('[data-n=sum]')
    await p.waitForTimeout(1000)
    assert.equal(await p.innerText('[data-n=sum]'), held)
    await fl('pause')
    await p.waitForSelector('[data-fl=research]:enabled', { timeout: 55000 })
    await fl('research')
    await p.waitForSelector('#unlock:enabled')
    await snap('tree')
    await click('#unlock')
    await p.waitForSelector('[data-range="120"]')
    await snap('radius')
    assert.match(await p.innerText('[data-part=inputs]'), /6 входов/)
    assert.match(await p.innerText('[data-part=neurons]'), /5 нейронов/)
    assert.match(await p.innerText('[data-reading]'), /ищет/)
    for (const part of ['inputs', 'neurons', 'outputs', 'training']) {
      await click(`[data-part="${part}"]`)
      assert.equal(await p.isVisible('#courierHelp'), true)
      assert.match(await p.innerText('#courierHelp p'), /сенсор|Мешок|связи|горизонтали/)
    }
    await click('#courierHelp button')
    await click('[data-cargo="1"]')
    assert.match(await p.innerText('[data-reading]'), /к базе/)
    await click('[data-cargo="0"]')
    await click('[data-part="inputs"]')
    assert.match(await p.innerText('#courierHelp p'), /вне круга/)
    await click('[data-range="120"]')
    await p.waitForSelector('[data-step=cargo]')
    assert.match(await p.innerText('#courierHelp p'), /строго справа/)
    await click('#courierHelp button')
    assert.match(await p.innerText('[data-reading]'), /к материалу/)
    await snap('seen')
    await click('[data-part="neurons"]')
    // Capture the real strokes of the next frame, including the sign of
    // the outgoing contribution when a negative weight reverses a signal.
    const graph = p.locator('.clab-graph canvas')
    await graph.evaluate((canvas) => {
      const ctx = canvas.getContext('2d')
      const edges = []
      canvas.edges = edges
      let segment
      const bezier = ctx.bezierCurveTo.bind(ctx)
      const stroke = ctx.stroke.bind(ctx)
      ctx.bezierCurveTo = (...args) => {
        segment = [args[1], args[4], args[5]]
        bezier(...args)
      }
      ctx.stroke = (...args) => {
        if (segment) edges.push([...segment, ctx.strokeStyle, ctx.lineWidth, ctx.globalAlpha])
        segment = undefined
        stroke(...args)
      }
    })
    await click('[data-cargo="1"]')
    const edges = await graph.evaluate((canvas) => canvas.edges.slice(-40))
    assert.equal(edges.length, 40)
    const middle = Math.min(...edges.map((e) => e[1]))
    const incoming = edges.filter((e) => e[1] === middle)
    const levels = [...new Set(incoming.map((e) => e[0]))].sort((a, b) => a - b)
    const baseX = incoming.filter((e) => e[0] === levels[4])
    const baseY = incoming.filter((e) => e[0] === levels[5])
    assert.equal(baseX.length, 5)
    assert.equal(baseY.length, 5)
    assert.equal(new Set(baseX.map((e) => e[3])).size, 2)
    assert(baseX.every((e) => e[4] > baseY[0][4] && e[5] > baseY[0][5]))
    assert(baseY.every((e) => e[3] === '#5487ac'))
    assert.equal(edges.filter((e) => e[1] !== middle && e[3] !== '#5487ac').length, 10)
    const tip = p.locator('#lessonSignalTip')
    async function explain(label, expected) {
      const target = p.locator('.clab-targets button[aria-label="' + label + '"]')
      if (mobile) await target.tap()
      else await target.hover()
      await tip.waitFor({ state: 'visible', timeout: 2500 })
      assert.match(await tip.innerText(), expected)
      const r = await tip.boundingBox()
      assert(r.x >= 0 && r.x + r.width <= width)
    }
    await explain('К базе по Y', /на одной высоте/)
    await explain('К базе по X', /строго слева/)
    await snap('input-tip')
    await explain('Груз в мешке', /1 ÷ 12/)
    await explain('Нейрон № 3', /Груз в мешке/)
    await snap('neuron-tip')
    await explain('Тяга X', /влево/)
    await p.keyboard.press('Escape')
    assert(await tip.isHidden())
    assert.match(await p.innerText('#courierHelp p'), /с плюса на минус/)
    assert.match(await p.innerText('[data-reading]'), /к базе/)
    await snap('neurons')
    await click('#courierHelp button')
    await click('[data-range="64"]')
    await click('[data-range="120"]')
    await snap('cargo')
    await click('.clab-main')
    await p.waitForSelector('[data-clock]')
    await snap('show')
    if (mode === 'keyboard') {
      await p.keyboard.down('ArrowLeft')
      await at(0.6)
      await p.keyboard.down('ArrowDown')
      await at(1.3)
      await p.keyboard.up('ArrowDown')
      await p.keyboard.down('ArrowUp')
    } else {
      await click('button[data-mode=' + mode + ']')
      const cdp = await p.context().newCDPSession(p)
      const box = await p.locator(mode === 'touch' ? '.clab-flight canvas' : '.clab-pad').boundingBox()
      const touch = (type, x, y) =>
        cdp.send('Input.dispatchTouchEvent', {
          type,
          touchPoints:
            type === 'touchEnd' ? [] : [{ x: box.x + box.width * x, y: box.y + box.height * y }],
        })
      if (mode === 'stick') {
        await touch('touchStart', 0.1, 0.5)
        await at(0.6)
        await touch('touchMove', 0.2, 0.8)
        await at(1.3)
        await touch('touchMove', 0.2, 0.2)
      } else {
        const scale = (box.width * 0.71) / 220
        await touch('touchStart', 0.5 + (50 * scale) / box.width, 0.5 - (15 * scale) / box.height)
        await p.waitForFunction(() =>
          document.querySelector('[data-cargo]')?.textContent.startsWith('1'),
        )
        await touch('touchMove', 0.5 - (20 * scale) / box.width, 0.5 + (15 * scale) / box.height)
        await p.waitForFunction(() =>
          document.querySelector('[data-cargo]')?.textContent.startsWith('2'),
        )
        await touch('touchMove', 0.145, 0.5 - (15 * scale) / box.height)
      }
    }
    await p.waitForSelector('[data-step=result]')
    await snap('result')
    assert.match(await p.innerText('.clab-main'), /Сохранить/)
    await click('.clab-main')
    const label = p.locator('#fl-name')
    const suggested = await label.inputValue()
    assert.match(suggested, /^[А-Яа-я]+-\d{3}$/)
    const selected = p.locator('.fl-paints button[aria-pressed=true]')
    assert.notEqual(await selected.getAttribute('value'), '#f1b546')
    if (mode === 'touch') {
      await fl('suggest')
      assert.notEqual(await label.inputValue(), suggested)
      await label.fill('Звёздный луч')
      await p.locator('.fl-paints button[title="Мятный"]').tap()
      await fl('back')
      await click('.clab-main')
      assert.equal(await label.inputValue(), 'Звёздный луч')
      assert.equal(await selected.getAttribute('value'), '#51e2c2')
    }
    const name = await label.inputValue()
    const paint = await selected.getAttribute('value')
    assert.equal(await p.locator('.fl-preview canvas').count(), 1)
    await snap('identity')
    await click('#firstFlight form button[type=submit]')
    assert.equal(await p.innerText('.fl-lineage strong'), name)
    await fl('publish')
    if (mode === 'stick') {
      await fl('gather')
      await p.waitForFunction(
        () => document.querySelector('[data-n=sum]')?.innerText.startsWith('100 /'),
        undefined,
        { timeout: 85000 },
      )
      assert.match(await p.innerText('[data-n=bank]'), /40/)
    }
    await fl('leave')
    await p.waitForSelector('[data-fl=deploy]:enabled')
    assert.equal(await p.innerText('.fl-lineage strong'), name)
    await snap('deploy')
    let costumes
    p.on('websocket', (socket) =>
      socket.on('framereceived', ({ payload }) => {
        if (typeof payload === 'string' && payload.includes('"costumes":'))
          costumes = JSON.parse(payload).costumes
      }),
    )
    await fl('deploy')
    await p.waitForSelector('#game:not([hidden])', { state: 'attached' })
    await p.waitForFunction(
      (name) => document.querySelector('#familySelect')?.selectedOptions[0]?.textContent === name,
      name,
    )
    const model = await p.evaluate(async () => (await (await fetch('/api/model/1')).json()).spec)
    await p.waitForSelector('#population .tank-choice canvas', { state: 'attached' })
    const [slot] = await p.evaluate(async () => (await (await fetch('/api/me')).json()).slots)
    assert.equal(costumes[slot.id].color, paint)
    assert.equal(await p.locator('#population .tank-info strong').textContent(), name + ' · v1')
    assert.equal(model.name, name)
    assert.deepEqual(
      model.color,
      paint
        .slice(1)
        .match(/../g)
        .map((hex) => parseInt(hex, 16)),
    )
    assert.equal(await p.isVisible('#share'), false)
    assert.equal(
      await p.evaluate(async () => (await (await fetch('/api/onboarding')).json()).step),
      'done',
    )
    await p.reload()
    await p.waitForSelector('#game:not([hidden])', { state: 'attached' })
    assert.equal(await p.locator('#firstFlight').count(), 0)
    console.log(width, mode, 'complete')
  } catch (e) {
    await p.screenshot({ path: '.tools/flight-' + width + '-error.png' })
    console.error(width, mode, (await p.innerText('body')).slice(-450))
    throw e
  } finally {
    await p.close()
  }
}
try {
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('server quit')
    }),
  ])
  const opened = await fetch(url + '/api/admin', {
    method: 'POST',
    headers: { origin: url, 'content-type': 'application/json', authorization: 'Bearer ' + adminToken },
    body: JSON.stringify({ mode: 'open' }),
  })
  assert.equal((await opened.json()).settings.mode, 'open')
  const tested = await Promise.allSettled([fly(1366, 'keyboard'), fly(390, 'touch'), fly(412, 'stick')])
  for (const test of tested) if (test.status === 'rejected') console.error(test.reason)
  assert(tested.every((r) => r.status === 'fulfilled'))
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  if (child.exitCode === null) {
    child.kill()
    await once(child, 'exit')
  }
  await rm(dir, { recursive: true, force: true, maxRetries: 3 })
}
