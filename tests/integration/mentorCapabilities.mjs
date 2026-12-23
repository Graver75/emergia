import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { build } from 'esbuild'
import { asksCapabilities } from '../../src/assistant/capabilities.js'

for (const q of ['Что ты умеешь?', 'что умеешь', 'Чем ты можешь мне помочь?', 'Какие у тебя возможности?'])
  assert.ok(asksCapabilities(q), q)
for (const q of ['Что ты умеешь делать с моей сетью?', 'Как научить юнита?', 'Что ты можешь улучшить?'])
  assert.ok(!asksCapabilities(q), q)

const bundle = await build({
  stdin: { contents: `import {setDiscovery} from './src/ui/discovery.ts'
    import {setupScience} from './src/ui/science.js'
    setDiscovery(true)
    setupScience(() => 0, true)`, resolveDir: process.cwd() },
  logOverride: { 'ignored-bare-import': 'silent' },
  bundle: true, write: false, format: 'esm', loader: { '.css': 'text' },
  define: { 'import.meta.env': '{}' },
})
const browser = await chromium.launch()
try {
  for (const level of [0, 1, 2]) {
    const page = await browser.newPage({ viewport: level === 1 ? { width: 390, height: 844 } : { width: 1366, height: 768 } })
    page.setDefaultTimeout(5000)
    const errors = [], actions = []
    page.on('pageerror', e => errors.push(e.message))
    const ids = level === 0 ? [] : ['diagnose']
    if (level === 2) ids.push('skills', 'mentorMaps', 'mentorKit', 'intervention', 'neuroMap')
    await page.route('**/fixture', route => route.fulfill({ contentType: 'text/html', body: '<div id="context"></div>' }))
    await page.route('**/api/**', route => {
      const req = route.request()
      if (req.url().endsWith('/library')) return route.fulfill({ json: { nodes: [] } })
      if (req.url().endsWith('/episodes')) return route.fulfill({ json: [] })
      actions.push(req.postDataJSON().action)
      return route.fulfill({ json: {
        researchIds: ids, models: level === 2 ? [{ id: 'm', name: 'model', input: 1, output: 1, markup: 1 }] : [],
        login: true, threads: [], tasks: [], balance: 0, cap: 20, analysisOwner: 'test',
      } })
    })
    await page.goto('http://127.0.0.1/fixture')
    await page.addScriptTag({ type: 'module', content: bundle.outputFiles[0].text })
    await page.waitForFunction(() => !!window.openScience)
    await page.evaluate(() => window.openScience())
    const topics = page.locator('#science .topic')
    assert.deepEqual(errors, [])
    assert.equal(await topics.count(), [0, 4, 8][level], await page.locator('#science').innerText())
    if (process.env.MENTOR_CAPTURE) await page.locator('#science').screenshot({path: '.tools/mentor-' + level + '.png'})
    if (level) {
      await page.fill('#science textarea', 'Что ты умеешь?')
      await page.click('#sSend')
      assert.match(await page.locator('#science output').innerText(), /0 кр/)
      assert.equal(await topics.count(), level === 1 ? 4 : 8)
      await topics.first().click()
      assert.match(await page.inputValue('#science textarea'), /Какие сигналы/)
      await topics.nth(1).click()
      assert.match(await page.locator('#sList').innerText(), /Записей пока нет/)
      await page.fill('#sSearch', 'Расчёт роя')
      assert.equal(await page.locator('#sList button').count(), 0)
      assert.equal(await page.locator('#science').evaluate(el => el.scrollWidth <= el.clientWidth), true)
    } else assert.equal(await page.isVisible('#sSend'), false)
    assert.deepEqual(actions, ['list'])
    assert.deepEqual(errors, [])
    await page.close()
  }
  console.log('OK: locked, basic, advanced, free help and research visibility')
} finally {
  await browser.close()
}
