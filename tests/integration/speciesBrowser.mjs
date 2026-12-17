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
  for (const width of [1366, 390, 1920]) {
    const p = await browser.newPage({
      viewport: { width, height: width === 390 ? 844 : width === 1920 ? 1080 : 768 },
      hasTouch: width === 390,
    })
    p.on('pageerror', (e) => {
      errors.push(e.message)
      console.log(e.message)
    })
    p.setDefaultTimeout(7500)
    await p.goto(url + '/#invite=test')
    await p.waitForSelector('body.public #intro')
    await p.screenshot({ path: '.tools/title' + width + '.png' })
    await p.fill('#name', 'Guest ' + width)
    await p.click('#enter button')

    p.on('dialog', async (d) => {
      console.log('dialog', d.message())
      await d.accept('Разведчик')
    })
    await p.waitForSelector('#versionCard button', { state: 'attached' })
    await p.goto(url + '/index.html?colony=0')
    await p.waitForSelector('#dock [data-species]')
    if (width === 1920) {
      await p.locator('#dock').getByText('Обучать', { exact: true }).first().click()
      const control = p.locator('#demonstrate')
      await p.waitForSelector('#demonstrate:text("Завершить показ")')
      const id = await p.evaluate(() => window.followedTankId)
      assert.notEqual(id, null)
      // Moving the camera during a demonstration leaves the teacher selected.
      await p.evaluate(() => window.arena.showWholeWorld())
      await p.waitForFunction(() => window.followedTankId === null)
      await p.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
      )
      await control.click()
      await p.waitForSelector('#demonstrate:text("Взять управление")', { timeout: 2000 })
      assert.equal(await p.evaluate(() => window.followedTankId), id)
      await p.click('#senseExit')
      await p.waitForSelector('#sensors', { state: 'hidden' })
    }
    const add = p.locator('#dock .library-add')
    if (width === 1920) await p.locator('#dock').screenshot({ path: '.tools/population.png' })
    if (width === 1366) await add.click()
    else await p.locator('[data-view=catalog]').first().click()
    await p.waitForSelector('.tree-node')
    await p.screenshot({ path: '.tools/tree' + width + '.png' })
    if (width === 1366) {
      const tree = p.locator('#tree')
      await tree.getByText('Основать новый вид').click()
      await tree.locator('.tree-family').nth(1).waitFor()
      await tree.getByText('Опубликовать', { exact: true }).click()
      await tree.getByText('В экспедицию →').waitFor()
      await tree.getByText('Разместить вместе').click()
      await p.locator('#dock [data-species]').nth(2).waitFor()
      await p.locator('#dock .card-actions summary').last().click()
      await p.locator('#dock').getByText('Снять с карты', { exact: true }).last().click()
      await p.locator('.tree-toast').waitFor()
      await p.reload()
      await p.waitForSelector('#dock [data-species]')
      await p.locator('[data-view=catalog]').first().click()
      await tree.locator('.tree-family').nth(1).waitFor()
      await tree.getByText('Разведчик', { exact: false }).first().click()
      await tree.getByText('Испытать · 5 × 60 с').click()
      await p.waitForSelector('.tree-prompt table', { timeout: 30000 })
      for (const goal of ['gather', 'walls', 'marker']) {
        await p.selectOption('.tree-prompt select', goal)
        await p.waitForSelector('.tree-prompt table')
      }
      await p.keyboard.press('Escape')
      await tree.getByText('+ Создать вид').click()
      await p.locator('#editor').getByText('Сохранить версию', { exact: true }).click()
      await tree.locator('.tree-family').nth(2).waitFor()
      for (const size of [100, 1000]) {
        await p.route('**/api/library', async (route) => {
          const res = await route.fetch(),
            cat = await res.json(),
            first = cat.nodes[0]
          cat.nodes = Array.from({ length: size }, (_, i) => ({
            ...first,
            id: 'n' + i,
            num: i + 1,
            pub: i ? null : 0,
            parents: i ? ['n' + (i - 1)] : [],
          }))
          await route.fulfill({ json: cat })
        })
        const start = Date.now()
        await p.goto(url + '/index.html?colony=0&tree=n' + (size - 1))
        await p.waitForSelector('.tree-node.selected')
        assert.equal(await tree.locator('.tree-node').count(), size)
        console.log(size, 'nodes including navigation', Date.now() - start, 'ms')
        await p.unroute('**/api/library')
      }
    }
    if (width === 1920) {
      await p.goto(url + '/index.html?sandbox')
      await p.waitForSelector('#dock [data-species]')
      await p.locator('#dock .card-actions summary').first().click()
      await p.locator('#dock').getByText('Сохранить версию', { exact: true }).first().click()
      await p.waitForSelector('.tree-node')
      assert.equal(await p.locator('#tree').getByText('Опубликовать', { exact: true }).count(), 0)
      await p.reload()
      await p.waitForSelector('#dock [data-species]')
      await p.locator('[data-view=catalog]').first().click()
      await p.waitForSelector('.tree-node')
    }
    await p.close()
  }
  assert.deepEqual(errors, [])
  console.log('Tree OK')
} finally {
  await browser.close()
  await stop()
}
