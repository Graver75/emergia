import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
// Isolated colony just before the last expansion. The real UI must buy it.
const file = '.tools/swarm-browser.mjs'
await build({
  entryPoints: ['server/public.mjs'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  packages: 'external',
  outfile: file,
  plugins: [
    {
      name: 'progress',
      setup(b) {
        b.onLoad({ filter: /server[\\/]public\.mjs$/ }, async ({ path }) => ({
          contents: (await readFile(path, 'utf8')).replace(
            'db.save(guest(uid, name))',
            "db.save({...guest(uid,name),bank:100000,migoDiscovered:true,tech:['diagnose','split','pop1','pop2','pop3','pop4','pop5','pop6','mass','energy','compute']})",
          ),
        }))
      },
    },
  ],
})
import { chromium } from 'playwright'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const dir = await mkdtemp(join(tmpdir(), 'emergia-swarm-'))
const url = 'http://127.0.0.1:4299'
const child = spawn(process.execPath, [file], {
  windowsHide: true,
  env: {
    ...process.env,
    PORT: '4299',
    DATABASE_URL: '',
    PUBLIC_ORIGIN: '',
    EMERGIA_TEST_DB: dir,
    INVITE: 'test',
    MAX_ARENAS: '1',
    BETA_DIST: process.env.BETA_DIST || '.tools/publicdist',
  },
})
child.stderr.pipe(process.stderr)
let browser
try {
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('Server quit')
    }),
  ])
  browser = await chromium.launch()
  const errors = []
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  p.setDefaultTimeout(7500)
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  await p.goto(url + '/#invite=test')
  await p.waitForSelector('body.public #intro')
  await p.fill('#name', 'Test 9')
  await p.click('#enter button')
  await p.waitForSelector('#deploy:enabled')
  await p.click('#openTech')
  await p.waitForSelector('[data-tech="pop7"]')
  await p.click('#fitTech')
  await p.screenshot({ path: '.tools/swarm-research.png' })
  await p.click('[data-tech="pop7"]')
  await p.click('#unlock:enabled')
  await p.waitForSelector('#unlock', { state: 'hidden' })
  await p.click('#leaveTech')
  await p.waitForSelector('#fillFleet:has-text("Макс. 31")')
  for (const [width, height] of [
    [1366, 768],
    [390, 844],
  ]) {
    await p.setViewportSize({ width, height })
    if (width === 390 && !(await p.isVisible('#fillFleet')))
      await p.click('#mobileDock button:nth-child(2)')
    await p.click('#fillFleet')
    assert.equal(await p.inputValue('#count'), '31')
    assert.match(await p.innerText('#slotPreview'), /31 \/ 50/)
    assert.match(await p.innerText('#fleetBound'), /масса.*Волны/)
    assert(await p.locator('#launcher').evaluate((e) => e.scrollWidth <= e.clientWidth + 1))
    await p.locator('#launcher').screenshot({ path: '.tools/swarm-' + width + '.png' })
    await p.click('#less')
    assert.equal(await p.inputValue('#count'), '30')
    await p.click('#more')
    assert.equal(await p.inputValue('#count'), '31')
  }
  await p.click('#deploy')
  await p.waitForSelector('#clock:has-text("На карте 31")', { state: 'attached' })
  await p.reload()
  await p.waitForSelector('#clock:has-text("На карте 31")', { state: 'attached' })
  await p.setViewportSize({ width: 1366, height: 768 })
  await p.click('#liveMonitor')
  await p.click('#showNet')
  const net = p.frameLocator('#liveNet iframe')
  await net.locator('#mon-net .neuron').first().waitFor()
  const at = p.url()
  await p.click('#liveNet [data-clip=discuss]')
  await p.locator('#science #sRefs .sampleChip.episode').waitFor()
  assert.equal(p.url(), at)
  await p.click('#sClose')
  await p.locator('dialog[aria-label="Эпизоды"][open] #close').click()
  await net.locator('#mon-net .neuron').first().waitFor()
  assert.deepEqual(errors, [])
  console.log('Swarm OK: expansion, maximum, responsive controls, waves, reload')
} finally {
  await browser?.close()
  if (child.exitCode === null) {
    child.kill()
    await once(child, 'exit')
  }
}
