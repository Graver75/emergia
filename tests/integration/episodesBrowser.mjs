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
          contents: (await readFile(path, 'utf8'))
            .replace(
              /mentor\(db,\s*serial\)/,
              `mentor(db,serial,async p=>{
          const role='assistant'
          const message=p.messages.at(-1).role==='tool'?{role,content:'**Зелёный тест**\\nС источником home\\n- Проверка сигнала\\n> Совет <img src=x>'}:{role,tool_calls:[{type:'function',id:'call',function:{name:'inspectSpecies',arguments:'{"ref":0}'}}]}
          if(message.tool_calls&&p.messages[0].content.includes('Подготовлена настройка возврата')){
            message.tool_calls.push({type:'function',id:'second',function:{name:'proposeDesign',arguments:JSON.stringify({ref:0,patch:{wires:[55,63,66,67,68,95,96]}})}})
          }
          if(p.messages.some(x=>x.role==='user'&&x.content.startsWith('создай карту с рудой'))){
            const step=Number(p.messages.at(-1).content.includes('Дополни схему'))
            if(step<2){
              if(step)await new Promise(r=>setTimeout(r,850))
              const commands=step?['wall 160 0 3','material -100 100 2','ore 0 -100 4','ice 0 -100 2']:['spawn -200 40','spawn -200 -40']
              delete message.content
              message.tool_calls=[{type:'function',id:'map'+step,function:{name:'buildMap',arguments:JSON.stringify({edit:!!step,more:!step,loaded:true,commands})}}]
            }
          }
          return {choices:[{message}],usage:{prompt_tokens:120,completion_tokens:10,total_tokens:130}}
          })`,
            )
            .replace(
              'db.save(guest(uid, name))',
              "db.save({...guest(uid,name),bank:500,tech:['learning','correct','mentorKit','mentorFleet','mentorMaps','mentorStarts','mentorWalls','mentorResources','mentorSurface','density','geometry','walls','procedural','diagnose','skills','transfer','exams','retain','stability','tuneLesson','consolidate']})",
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
  await p.locator('#deploy').waitFor()
  const post = async (path, data, admin = false) => {
    const r = await p.request.post(url + '/api/' + path, {
      data,
      headers: { Origin: url, ...(admin ? { Authorization: 'Bearer test-only' } : {}) },
    })
    assert(r.ok(), await r.text())
    return r.json()
  }
  const user = await post('bind', { login: 'mentor', password: 'only-test-password' })
  const { config } = await post('mentor-admin', { action: 'status' }, true)
  const model = config.models[0]
  await post('mentor-admin', { action: 'probe', model: model.id }, true)
  await post(
    'mentor-admin',
    {
      ...config,
      enabled: true,
      allow: [user.uid],
      models: [{ ...model, enabled: true }],
      action: 'configure',
    },
    true,
  )
  await p.reload()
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
  await root.getByText('Разобрать с наставником', { exact: false }).click()
  const chat = p.locator('#science')
  await chat.getByText('События', { exact: true }).click()
  await chat.getByText('замеров', { exact: false }).first().waitFor()
  await chat.getByText('Измерить', { exact: true }).click()
  await chat.getByText('Совпало', { exact: false }).waitFor()
  assert.match(await p.locator('#sResults').innerText(), /Совпало [1-9]/)
  for (const [width, height] of [
    [390, 844],
    [1366, 768],
    [1920, 1080],
  ]) {
    await p.setViewportSize({ width, height })
    assert(await chat.evaluate((x) => x.scrollWidth <= x.clientWidth + 1))
    const beforeReading = await chat.locator('main').evaluate((e) => e.clientHeight)
    await p.click('#sRead')
    assert((await chat.locator('main').evaluate((e) => e.clientHeight)) > beforeReading)
    await p.screenshot({ path: '.tools/science' + width + '.png' })
    await p.click('#sRead')
  }
  await chat.getByText('Прикрепить версию из эпизода').click()
  await p.locator('#sRefs').getByText('публикация 0').waitFor()
  await p.locator('#sRefs').getByText('публикация 0').click()
  await p.click('#sLocal')
  await chat.locator('input[type=checkbox]').check()
  await chat.getByText('Проверка навыков', { exact: true }).click()
  await chat.getByText('Возврат', { exact: false }).first().waitFor()
  await chat.getByText('План урока', { exact: true }).click()

  await chat.locator('.planLesson canvas').waitFor()
  await chat.getByText('Открыть на паузе').click()
  await chat.waitFor({ state: 'hidden' })
  await p.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.snap = s
      ingest(s)
    }
    window.arena.send({ op: 'budget', speed: 2 })
  })
  await p.waitForFunction(() => window.snap?.tanks.length)
  assert(await p.evaluate(() => window.snap.paused && window.snap.teacher == null))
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
  await p.click('#labScience')
  await p.click('#sNew')
  await p.waitForTimeout(300)
  await chat.locator('.topic').first().waitFor()
  await chat.screenshot({ path: '.tools/mentor-start.png' })
  await chat.locator('.topic').first().click()
  assert.match(await chat.locator('textarea').inputValue(), /Какие сигналы/)
  assert.equal(await chat.locator('#sBalance').textContent(), '100 кр.')
  await p.fill('#sSearch', 'Курьер')
  await p.locator('#sList button').filter({ hasText: 'публикация' }).first().click()
  await p.fill('#science textarea', 'Объясни сеть')
  await p.click('#sSend')
  await chat.getByText('Зелёный тест', { exact: true }).waitFor()
  await p.waitForFunction(() => document.querySelector('#sBalance').textContent === '98 кр.')
  assert.equal(await chat.locator('.costStrip .usage').last().innerText(), '2 / 20 кр.')
  assert.match(await chat.locator('.reply').innerText(), /своя база/)
  assert.equal(await chat.locator('.reply li').count(), 1)
  assert.equal(await chat.locator('.reply img').count(), 0)
  const grip = chat.locator('.mentorGrip')
  const box = await grip.boundingBox()
  await p.mouse.move(box.x + 6, box.y + 120)
  await p.mouse.down()
  await p.mouse.move(box.x - 194, box.y + 120, { steps: 10 })
  await p.mouse.up()
  assert.equal((await chat.boundingBox()).width, 710)
  await chat.screenshot({ path: '.tools/mentor-wide.png' })
  await p.click('#sClose')
  await p.evaluate(() => {
    history.pushState(null, '', window.localArena ? '#/edit/0' : '/edit/0')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await p.click('#editorScience', { timeout: 5000 })
  await p.locator('#sRefs').getByText('до правок').waitFor({ timeout: 5000 })
  assert.equal((await chat.boundingBox()).width, 710)
  await p.goto(url + '/index.html?colony=0')
  await p.click('#labScience')
  assert.equal((await chat.boundingBox()).width, 710)
  await p.click('#sClose')
  await p.evaluate(() => {
    history.pushState(null, '', window.localArena ? '#/edit/0' : '/edit/0')
    window.dispatchEvent(new PopStateEvent('popstate'))
  })
  await p.click('#editorScience')
  await p.locator('#sRefs').getByText('до правок').waitFor({ timeout: 5000 })
  await grip.dblclick()
  assert.equal((await chat.boundingBox()).width, 510)
  await p.locator('#sResults .channel').first().click()
  await p.locator('#sResults .signalDesc').waitFor()
  await chat.screenshot({ path: '.tools/mentor-scope.png' })
  await p.locator('#sQuick').getByText('Итоги экспедиций').click()
  await p.locator('#sResults').getByText('всего доставлено').waitFor({ timeout: 5000 })
  await p.locator('#sQuick').getByText('Проверить сеть').click()
  await p.locator('#sResults').getByText('Возврат').first().waitFor({ timeout: 10000 })
  await p.locator('#sQuick').getByText('Выбрать эпизод').click()
  await p.locator('#sList button').first().click({ timeout: 5000 })
  await p.locator('#sResults').getByText('замеров', { exact: false }).first().waitFor({ timeout: 5000 })
  await p.screenshot({ path: '.tools/mentor-source.png' })
  await p.fill('#science textarea', 'Почему не едет домой?')
  await p.click('#sSend')
  await p.waitForFunction(() => document.querySelector('#sBalance').textContent === '96 кр.', null, {
    timeout: 15000,
  })
  await chat.locator('.reply').getByText('Возврат · проверка в лаборатории').waitFor()
  await p.click('#sClose')
  await p.evaluate(() => window.studio.open('create'))
  await p.screenshot({ path: '.tools/mentor-editor.png' })
  await p.click('#editorScience', { timeout: 5000 })
  await p
    .locator('#sResults')
    .getByText('Рой с нуля', { exact: false })
    .first()
    .waitFor({ timeout: 5000 })
  await chat.getByText('Карта возврата', { exact: true }).click()
  await p.locator('#sResults').getByText('Только на копии', { exact: false }).waitFor({ timeout: 4000 })
  await p.locator('#sResults').getByText('Отмена', { exact: true }).click()
  await chat.getByText('Настроить возврат', { exact: true }).click()
  await p.locator('#sResults').getByText('Применить к черновику').waitFor()
  await p.fill('#science textarea', 'сделай так чтобы надежно возвращался домой')
  await p.click('#sSend')
  await p.waitForFunction(() => document.querySelector('#sBalance').textContent === '94 кр.', null, {
    timeout: 6000,
  })
  const proposal = p.locator('#sLog .proposeDesign')
  await proposal.first().waitFor()
  assert.equal(await proposal.count(), 1)
  assert.equal(await proposal.locator('.wireChip.added').count(), 3)
  assert.equal(await proposal.locator('.wireChip.kept').count(), 4)
  await proposal.screenshot({ path: '.tools/mentor-signals.png' })
  await p.locator('#sLog').getByText('Применить к черновику').click()
  await chat.waitFor({ state: 'hidden' })
  await p.click('#editorScience')
  await p.locator('#sResults').getByText('Своя база').waitFor()
  await chat.getByText('Настроить возврат', { exact: true }).click()
  await chat.getByText('обе команды тяги уже подключены', { exact: false }).waitFor()
  await p.fill('#science textarea', 'создай учебную карту для тренировки возврата домой')
  await p.click('#sSend')
  await p.waitForFunction(() => document.querySelector('#sBalance').textContent === '92 кр.', null, {
    timeout: 10000,
  })
  const map = p.locator('#sLog .planLesson')
  await map.getByText('груз 12', { exact: false }).waitFor({ timeout: 5000 })
  await map.screenshot({ path: '.tools/lesson.png' })
  await p.fill('#science textarea', 'создай карту с рудой и стенами')
  await p.click('#sSend')
  const live = map.last()
  await live.getByText('Сборка карты', { exact: false }).waitFor({ timeout: 8000 })
  assert.equal(await live.getByText('Открыть на паузе').count(), 0)
  await live.getByText('Стартов 2 · стен 3 · руды 4 · материала 2').waitFor({ timeout: 8000 })
  await live.getByText('Открыть на паузе').waitFor({ timeout: 8000 })
  assert.equal(await map.count(), 2)
  await live.locator('.lessonRadar').screenshot({ path: '.tools/customLesson.png' })
  await live.getByText('Вся карта', { exact: true }).click()
  await live.getByLabel('Инструмент радара').selectOption('material')
  await live.locator('canvas').click({ position: { x: 130, y: 55 } })
  await live.getByText('материала 3', { exact: false }).waitFor({ timeout: 4000 })
  await live.getByText('↶ Отменить').click()
  await live.getByText('материала 2', { exact: false }).waitFor({ timeout: 4000 })
  await p.evaluate(() => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.snap = s
      ingest(s)
    }
  })
  await live.getByText('Открыть на паузе').click()
  await p.waitForFunction(() => window.snap?.ground?.length === 1, null, { timeout: 5000 })
  assert(
    await p.evaluate(
      () =>
        window.snap.paused &&
        window.snap.teacher == null &&
        window.snap.tanks.length === 2 &&
        window.snap.walls.length === 3 &&
        window.snap.ores[0].chunks.length === 4 &&
        window.snap.loot.length === 2,
    ),
  )
  await chat.waitFor({ state: 'hidden', timeout: 5000 })
  await p.evaluate(() => document.querySelector('#openTech').click())
  await p.click('#toMentor', { timeout: 5000 })
  await p.screenshot({ path: '.tools/mentor-tree.png' })
  assert.deepEqual(errors, [])
  console.log('OK episode capture, lesson, comparison, branch, phone and lab')
} finally {
  await browser.close()
  await stop()
}
