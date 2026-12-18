import { build } from 'esbuild'
import { readFile } from 'node:fs/promises'
// Only the disposable test colony has training research.
await build({
  entryPoints: ['server/public.mjs'],
  bundle: true,
  format: 'esm',
  platform: 'node',
  packages: 'external',
  outfile: '.tools/episode-test.mjs',
  plugins: [
    {
      name: 'fixture',
      setup(b) {
        b.onLoad({ filter: /server[\\/](public|simulation)\.mjs$/ }, async ({ path }) => ({
          contents: (await readFile(path, 'utf8')).replace(
            'db.save(guest(uid, name))',
            "db.save({...guest(uid,name),bank:500,tech:['learning','correct','diagnose','skills','transfer','exams','retain','stability','tuneLesson','consolidate']})",
          ),
        }))
      },
    },
  ],
})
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
  child = spawn(process.execPath, ['.tools/episode-test.mjs'], {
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
  const p = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors = []
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.log(e.message)
  })
  p.on('dialog', async (d) => {
    console.log('dialog', d.message())
    await d.accept()
  })
  p.setDefaultTimeout(12000)
  await p.goto(url + '/#invite=test')
  await p.fill('#name', 'Traveller')
  await p.click('#enter button')
  await p.click('#deploy')
  await p.waitForTimeout(3800)
  await p.locator('#population button').first().click()
  const root = p.locator('dialog[aria-label="Эпизоды"][open]')
  await root.locator('.primary').click()
  await root.locator('#show').waitFor()
  await p.screenshot({ path: '.tools/episode.png' })
  await root.getByText('Сенсоры и сеть').click()
  await root.locator('#signals').waitFor()
  await root.getByText('Сенсоры и сеть').click()
  await root.locator('#goal').selectOption('escape')
  await root.getByText('Сделать проверкой вида').click()
  await root.getByText('Снять обязательную проверку').waitFor()
  await root.locator('#show').click()
  await root.locator('#start').click()
  await p.keyboard.down('KeyD')
  await p.waitForTimeout(850)
  await p.keyboard.up('KeyD')
  await root.locator('#finish').click()
  await root.locator('#save').waitFor({ timeout: 30000 })
  await p.screenshot({ path: '.tools/episodePair.png' })
  await root.locator('#overlay').check()
  assert.equal(await root.locator('.field:visible').count(), 1)
  await root.locator('#overlay').uncheck()
  await root.locator('#audit').getByText('Выбрать 50%').waitFor({ timeout: 30000 })
  assert.match(await root.locator('#audit').textContent(), /★ 1/)
  await root.locator('#audit').getByText('Выбрать 50%').click()
  await root.locator('#save').click()
  await root.getByText('Открыть в древе', { exact: false }).waitFor()
  await root.locator('#close').click()
  await p.setViewportSize({ width: 390, height: 844 })
  await p.evaluate(() => document.querySelector('#episodes').click())
  await root.locator('.card .primary').click()
  await root.locator('#pin').click()
  await root.getByText('★ Открепить').waitFor()
  await p.screenshot({ path: '.tools/episodeMobile.png' })
  await root.locator('#close').click()
  await p.setViewportSize({ width: 1920, height: 1080 })
  await p.goto(url + '/index.html?colony=0')
  await p.click('#labEpisodes')
  await root.locator('.card .primary').click()
  await root.locator('#again').waitFor()
  await root.getByText('Повторять урок №1').waitFor()
  await root.locator('#close').click()
  await p.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.snap = s
      ingest(s)
    }
    window.arena.send({ op: 'budget', speed: 2 })
  })
  await p.waitForFunction(() => window.snap?.tanks.length)
  await p.evaluate(() => {
    const id = window.snap.tanks[0].id
    window.arena.followTank(id)
    window.arena.send({ op: 'teach', id, on: true })
  })
  await p.waitForFunction(() => window.snap.teacher != null)
  if (await p.evaluate(() => window.snap.paused)) await p.click('#toggle')
  await p.keyboard.down('d')
  await p.waitForTimeout(1000)
  await p.keyboard.up('d')
  await p.evaluate(() => window.arena.send({ op: 'teach', id: window.snap.teacher, on: false }))
  await p.waitForFunction(() => !!window.snap.species[0].demo.audit)
  await p.locator('#lessonAudit').getByText('Выбрать 50%').waitFor({ timeout: 30000 })
  await p.screenshot({ path: '.tools/learning-lab.png' })
  assert.deepEqual(errors, [])
  console.log('OK episode capture, lesson, comparison, branch, phone and lab')
} finally {
  await browser.close()
  await stop()
}
