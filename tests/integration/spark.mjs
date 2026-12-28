import assert from 'node:assert/strict'
import { launch } from './launch.mjs'
const { browser, url, close } = await launch()
try {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 }, hasTouch: true })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const posts = []
  await page.route('**/api/**', (route) => {
    const status = route.request().url().endsWith('/status')
    if (route.request().method() === 'POST') posts.push(route.request().url())
    return route.fulfill({
      status: status ? 200 : 401,
      json: status ? { protocol: 2, mode: 'open' } : {},
    })
  })
  await page.goto(url + 'beta.html')
  page.setDefaultTimeout(4500)
  const capture = async (name) => {
    if (process.env.PREVIEW) await page.screenshot({ path: '.tools/spark-' + name + '.png' })
  }
  const stage = async (n) =>
    page
      .locator('#sparkStep')
      .filter({ hasText: n + ' / 5' })
      .waitFor()
  await stage(1)
  await capture('hello')
  await page.getByRole('button', { name: 'Твой пример' }).click()
  await stage(3)
  await page.waitForTimeout(1400)
  await capture('teach')
  await page.click('#sparkPause')
  await page.click('#sparkTeach')
  await page.waitForSelector('#sparkMap.drawing')
  const map = page.locator('#sparkMap')
  const point = async (x, y) => {
    const box = await map.boundingBox()
    return [box.x + (box.width * x) / 600, box.y + (box.height * y) / 350]
  }
  await page.mouse.move(...(await point(125, 187)))
  await page.mouse.down()
  await page.mouse.move(...(await point(296, 260)), { steps: 8 })
  await page.mouse.move(...(await point(474, 148)), { steps: 8 })
  await page.mouse.up()
  await page.getByText('Кристалл у Искры!', { exact: false }).waitFor()
  await page.mouse.click(...(await point(125, 187)))
  await stage(4)
  await page.getByText('Искра повторяет твой путь.', { exact: false }).waitFor()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.click('#sparkReplay')
  await stage(1)
  await capture('mobile')
  await page.click('#sparkTeach')
  await page.waitForSelector('#sparkMap.drawing')
  await page.touchscreen.tap(...(await point(474, 148)))
  await page.touchscreen.tap(...(await point(125, 187)))
  await stage(4)
  await page.getByRole('button', { name: 'Колония', exact: true }).click()
  await stage(5)
  await page.locator('#sparkTeach.finish').waitFor({ timeout: 11000 })
  await capture('finish')
  await page.click('#sparkTeach')
  assert.ok(await page.locator('#name').evaluate((el) => el === document.activeElement))
  assert.deepEqual(
    posts.filter((path) => !path.endsWith('/visit')),
    [],
  )
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.click('#sparkPause')
  for (const n of [1, 2, 3, 4, 5]) {
    await page
      .locator('#sparkStep')
      .filter({ hasText: n + ' / 5' })
      .waitFor({ timeout: 9500 })
  }
  await page.locator('#sparkTeach.finish').waitFor({ timeout: 11000 })
  await capture('autoplay')
  assert.deepEqual(errors, [])
  console.log('Iskra demo, custom mouse and touch routes, signup focus OK')
} finally {
  await close()
}
