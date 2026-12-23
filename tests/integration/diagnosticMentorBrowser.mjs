import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'

// Use an isolated local page so there are no real credentials, charges or saves.
const bundle = await build({
  stdin: {
    contents: `export {setDiscovery} from './src/ui/discovery'
  export {setupScience} from './src/ui/science'
  export {starter,unpack} from './src/beta/policy'`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  outdir: '.tools',
  globalName: 'diagnosticFixture',
  define: { 'import.meta.env': '{}', 'import.meta.url': 'location.href' },
  plugins: [
    {
      name: 'inline-styles',
      setup(build) {
        build.onLoad({ filter: /\.css$/ }, async (args) =>
          args.suffix === '?inline'
            ? { contents: await readFile(args.path, 'utf8'), loader: 'text' }
            : undefined,
        )
      },
    },
  ],
})
const source = bundle.outputFiles.find((x) => x.path.endsWith('.js')).text
const styles = bundle.outputFiles.find((x) => x.path.endsWith('.css')).text
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
try {
  for (const width of [1366, 390]) {
    const p = await browser.newPage({ viewport: { width, height: 820 } })
    p.setDefaultTimeout(7500)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    const tasks = []
    const steps = []
    await p.route('**/*', (route) => {
      const request = route.request()
      if (request.url().endsWith('/fixture'))
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><body><dialog id="monitor"></dialog></body>',
        })
      if (!request.url().includes('/api/')) return route.continue()
      if (request.url().endsWith('/library')) return route.fulfill({ json: { nodes: [], families: [] } })
      if (request.url().endsWith('/episodes')) return route.fulfill({ json: [] })
      const b = request.postDataJSON()
      if (b.action === 'list')
        return route.fulfill({
          json: {
            models: [
              { id: 'sample', name: 'Sample', description: 'AI', input: 0.1, output: 1, markup: 1 },
            ],
            tasks,
            login: true,
            threads: [],
            cap: 20,
            balance: 50,
            analysisOwner: 'owner',
          },
        })
      if (b.action === 'step') {
        steps.push(b)
        const t = tasks[0] ?? {
          ...b,
          model: { id: 'sample', name: 'Sample' },
          diagnostic: true,
          spent: 1,
          usage: [],
        }
        t.step = b.step + 1
        t.state = b.step ? 'done' : 'paused'
        t.reports = [
          {
            name: 'probeDecision',
            args: { ref: 0, kind: 'material' },
            report: b.probes?.[0] ?? { pending: true },
          },
        ]
        if (b.step) {
          t.answer = 'Проверь возвращение с заданным грузом.'
          t.reports.push({
            name: 'planLesson',
            args: { ref: 0 },
            report: {
              initial: { material: 8 },
              goal: { mode: 'all', rules: [{ kind: 'return', target: 8, seconds: 20, required: true }] },
              draft: true,
            },
          })
        }
        tasks[0] = t
        return route.fulfill({ json: t })
      }
      return route.fulfill({ json: {} })
    })
    await p.goto('http://127.0.0.1/fixture')
    await p.addStyleTag({ content: styles })
    await p.addScriptTag({ content: source })
    await p.evaluate(async () => {
      const { setDiscovery, setupScience, starter, unpack } = window.diagnosticFixture
      setDiscovery(true)
      // Same entry points as the laboratory and the live expedition monitor.
      setupScience(innerWidth > 900 ? () => 0 : null, true)
      document.querySelector('#monitor').showModal()
      const goal = { mode: 'all', rules: [] }
      const ctx = {
        uid: 'owner',
        title: 'speedy',
        tech: ['diagnose', 'mentorMaps', 'mentorStarts', 'density', 'mentorResources'],
        frame: { inputs: [], decisionCopy: { net: unpack(starter, 0), decision: 14 } },
        report: { title: 'speedy', summary: 'Слабая тяга', findings: [], goal },
        probe: () => ({
          before: { x: 0.012, y: 0, thrust: 0.012 },
          after: { x: 0.6, y: 0, thrust: 0.6 },
          label: 'Без сигнала материала',
        }),
      }
      await window.openDiagnosticAssistant(ctx)
    })
    assert.match(await p.innerText('#sLog'), /Слабая тяга/)
    await p.click('#sLab > summary')
    await p.getByRole('button', { name: 'Проверить сигнал' }).click()
    assert.match(await p.innerText('#sResults'), /0,012 → 0,6/)
    assert.equal(steps.length, 0)
    await p.click('#sLab > summary')
    await p.getByRole('button', { name: 'Объяснить решение' }).click()
    await p.click('#sSend')
    await p.waitForSelector('#sLog .diagnostic:has-text("Черновик урока")')
    assert.equal(steps.length, 2)
    assert.doesNotMatch(JSON.stringify(steps), /"weights"|"prior"|"net"|"actors"/)
    assert.equal(steps[1].probes[0].after.thrust, 0.6)
    assert.equal(await p.locator('#sLog article.diagnostic').count(), 1)
    assert.match(await p.innerText('#sLog'), /Первая доставка от 8/)
    await p.locator('#sLog').getByRole('button', { name: 'Открыть в редакторе' }).click()
    await p.waitForSelector('dialog.scene-lab[open]')
    await p
      .locator('.scene-lab label')
      .filter({ hasText: 'Материал ◆' })
      .locator('input')
      .waitFor({ state: 'attached' })
    assert.equal(
      await p
        .locator('.scene-lab label')
        .filter({ hasText: 'Материал ◆' })
        .locator('input')
        .inputValue(),
      '8',
    )
    assert.match(await p.textContent('.scene-goals'), /Первая доставка/)
    assert.deepEqual(errors, [])
    await p.close()
    console.log('diagnostic assistant browser', width, 'OK')
  }
} finally {
  await browser.close()
}
