import { mentor } from '../../server/mentor.mjs'
import { connect } from '../../server/store.mjs'
import { starter } from '../../src/beta/policy'
import { launch } from './launch.mjs'
import assert from 'node:assert/strict'

// Bundle with esbuild, as for mentor.mjs. Real planner and worker, no external model.
if (process.env.DATABASE_URL) throw Error('isolated only')
process.env.EMERGIA_TEST_DB = 'memory://'
const db = await connect()
const user = { id: 'mining-test', login: 'bound' }
const tech = [
  'learning',
  'orient',
  'diagnose',
  'mentorMaps',
  'drill',
  'filters',
  'r1',
  'mentorPlan',
  'receptor',
]
await db.q('insert into accounts(id,created) values($1,1)', user.id)
await db.q('insert into research values($1,$2)', user.id, JSON.stringify(tech))
let maps = 0
const waiting = Promise.withResolvers()
const finish = Promise.withResolvers()
const pauses = []
let repairs = 0
const custom = 'Собери урок для юнита. Маневрируй рывком к сигналу и считывай скорость. Обзор 96.'
const miningQuestion =
  'Создай одну учебную карту для шахтёра. База слева, старт с 8 из 12 материалов в мешке в центре, жила из пяти кусков в 140 единицах справа. Поставь метку на жилу. Юнит должен добыть недостающие 4 и отвезти на базу полный мешок.'
const miningRoute = {
  commands: ['home -140 0', 'spawn 0 0', 'ore 140 0 5 v'],
  goal: 'mining',
  cargo: 8,
  followMarker: true,
  returnHome: true,
  checks: ['marker', 'cut 1', 'collect 4', 'deliver 12'],
}
const ai = await mentor(
  db,
  (fn) => fn(),
  async (p) => {
    const map = p.tools?.[0]?.function.name === 'buildMap'
    if (map && p.messages.some(m=>m.content===custom)) {
      const equipment = p.tools[0].function.parameters.properties.equipment
      assert.ok(equipment.properties.outputs.items.enum.includes('boost'))
      assert.ok(equipment.properties.wires.items.enum.includes(58))
      assert.match(p.messages[0].content,/Доступные дополнения/)
      repairs++
      const args = repairs === 1 ? {commands:[],unavailable:'Нет выхода ускорителя в схеме'} :
        {commands:['marker -90 0'],goal:'delivery',equipment:{wires:[58,59],ring:repairs===2?500:96},
          adaptive:{replace:true,rules:[{title:'Рывок',metric:'boost',value:1},{title:'Дойти до сигнала',metric:'toMarker',op:'<=',value:40}]}}
      return {choices:[{message:{role:'assistant',tool_calls:[{id:'variation',type:'function',function:{name:'buildMap',arguments:JSON.stringify(args)}}]}}],usage:{prompt_tokens:120,completion_tokens:10}}
    }
    if (map) {
      maps++
      if (maps === 1) {
        waiting.resolve()
        await finish.promise
      }
      const { goal, commands, checks } = p.tools[0].function.parameters.properties
      assert.deepEqual(goal.enum, maps === 3 ? ['delivery', 'mining', 'pickup'] : ['delivery', 'mining'])
      assert.match(p.messages[0].content, /fx, fy, drill/)
      assert.equal(
        p.messages.at(-1).content,
        ['Поиск и добыча руды', 'Сначала жила в 90 единицах, пустой мешок', miningQuestion][maps - 1],
      )
      assert.equal(commands.maxItems, 40) // Receptor unlocks marker placement.
      if (maps === 3) assert.ok(checks)
    }
    const message =
      p.messages.at(-1).role === 'tool'
        ? { role: 'assistant', content: 'Зелёный' }
        : {
            role: 'assistant',
            tool_calls: [
              {
                type: 'function',
                id: 'test',
                function: {
                  name: map ? 'buildMap' : 'inspectSpecies',
                  arguments: JSON.stringify(
                    !map
                      ? { ref: 0 }
                      : maps === 3
                        ? miningRoute
                        : { goal: 'mining', commands: [], distance: maps === 1 ? 60 : 90 },
                  ),
                },
              },
            ],
          }
    return {
      choices: [{ message }],
      usage: { prompt_tokens: 120, completion_tokens: 10, total_tokens: 130 },
    }
  },
)
const m = {
  id: 'test',
  name: 'test',
  description: '',
  currency: 'unit',
  input: 0.25,
  output: 1.2,
  markup: 1,
  enabled: false,
}
const config = {
  action: 'configure',
  enabled: true,
  allow: [user.id],
  cap: 50,
  bonus: 55,
  daily: 100,
  models: [m],
}
await ai.admin(config)
await ai.admin({ action: 'probe', model: m.id })
m.enabled = true
await ai.admin(config)
const { browser, url, close } = await launch()
const page = await browser.newPage({ viewport: { width: 1440, height: 940 } })
const errors = []
try {
  page.setDefaultTimeout(7500)
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/api/**', async (r) => {
    const path = new URL(r.request().url()).pathname
    if (path === '/api/me')
      return r.fulfill({
        json: {
          uid: user.id,
          owner: 0,
          name: 'Preview',
          tech,
          proofs: [],
          versions: [starter.spec.name],
          slots: [],
          revision: 0,
          bank: 100,
          spores: 0,
          migoDiscovered: true,
        },
      })
    if (path === '/api/model/0') return r.fulfill({ json: { ...starter, version: 1, kind: 'model' } })
    if (path === '/api/library') return r.fulfill({ json: { nodes: [], families: [] } })
    if (path === '/api/episodes') return r.fulfill({ json: [] })
    if (path !== '/api/mentor') return r.abort()
    try {
      const data = r.request().postDataJSON()
      if (data.action === 'pause') pauses.push(data.id)
      return await r.fulfill({ json: await ai.handle(user, data) })
    } catch (e) {
      errors.push(e.stack)
      return r.fulfill({ status: 400, json: { error: e.message } })
    }
  })
  async function openMiner(navigation = false, core = 1000) {
    if (navigation || !page.url().includes('index.html')) await page.goto(url + 'index.html?colony=0')
    await page.waitForFunction(() => !!(window.openScience && window.speciesTree && window.arena))
    await page.evaluate(
      async ({ inputs, ...spec }) => {
        const ingest = window.arena.ingest
        window.arena.ingest = (s) => {
          window.snap = s
          ingest(s)
        }
        await window.openScience({
          type: 'blueprint',
          id: crypto.randomUUID(),
          label: 'Снимок схемы · miner',
          spec,
          lessonSource: () => ({ spec: { ...spec, color: [1, 2, 3], population: 1, inputs } }),
        })
      },
      {
        name: 'miner',
        kit: navigation ? { ...starter.spec.kit, core, source: 'home' } : starter.spec.kit,
        inputs: navigation ? ['body', 'ring', 'marker', 'point'] : ['ring'],
        wires: navigation ? [55, 60, 66, 67, 68, 89, 90, 95, 96] : [60, 66, 67, 68],
        outputs: ['fx', 'fy', 'drill'],
        hidden: [4],
        activations: ['tanh'],
      },
    )
  }
  await openMiner()
  const panel = page.locator('#science')
  assert.equal(await panel.locator('#sEscort').count(), 0)
  assert.equal(await panel.locator('#sLog > .architectureIntro:first-child').count(), 1)
  assert.equal(await panel.locator('#sResults .inspectSpecies').count(), 0)
  assert.equal(await panel.locator('.lessonPreset select').inputValue(), 'mining')
  await page.click('#sLab summary')
  if (process.env.MENTOR_CAPTURE) await panel.screenshot({ path: '.tools/mining-panel.png' })
  await panel.getByRole('button', { name: 'План урока' }).click()
  await page.waitForSelector('#sResults .planLesson canvas')
  assert.equal(maps, 0)
  assert.equal(await panel.locator('#sLimit').getAttribute('max'), '50')
  assert.equal(await panel.locator('#sLimit').inputValue(), '50')
  await page.fill('#science textarea', 'Поиск и добыча руды')
  assert.equal(await page.textContent('#sSend'), 'Собрать урок')
  await page.click('#sSend')
  await waiting.promise
  await page.evaluate(() => {
    Object.defineProperty(document,'hidden',{configurable:true,value:true})
    document.dispatchEvent(new Event('visibilitychange'))
  })
  finish.resolve()
  const card = page.locator('#sLog .planLesson').last()
  await card.getByText('Стартов 1 · стен 0 · руды 18 · материала 0').waitFor()
  assert.equal(maps, 1)
  assert.deepEqual(pauses, [])
  assert.equal(await panel.locator('.costStrip .usage').last().innerText(), '1 / 50 кр.')
  await page.evaluate(() => {
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  assert.equal(await panel.locator('#sLog > .architectureIntro:first-child').count(), 1)
  assert.equal(await panel.locator('#sResults .inspectSpecies').count(), 0)
  if (process.env.MENTOR_CAPTURE) await panel.screenshot({ path: '.tools/mining-chat.png' })
  await card.getByText('Открыть на паузе').click()
  await panel.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => window.snap?.ores?.length === 3)
  assert.ok(
    await page.evaluate(() => window.snap.paused && window.snap.tanks.length === 1 && !window.snap.home),
  )
  await openMiner()
  await page.locator('#sLog .planLesson').last().waitFor()
  assert.equal(await panel.locator('#sResults .inspectSpecies').count(),0)
  assert.equal(await panel.locator('#sLog > .architectureIntro').count(),0)
  await page.click('#sClose')
  // A new conversation from the lab has no source or selected topic.
  await page.evaluate(() => window.openScience())
  await page.click('#sNew')
  await page.click('#sCompose')
  await page.fill('#science textarea', 'Сначала жила в 90 единицах, пустой мешок')
  assert.equal(await page.textContent('#sSend'), 'Собрать урок')
  assert.equal(await page.locator('#sRefs button').count(), 0)
  await page.click('#sSend')
  await card.getByText('3 · первая в 90 ед.').waitFor()
  await card.locator('canvas').waitFor()
  assert.equal(maps, 2)
  await page.waitForSelector('#sSend:enabled')
  await page.fill('#science textarea', 'Сделай урок поиска руды с коридором из стен')
  await page.click('#sSend')
  await page.waitForFunction(() =>
    document.querySelector('#science').innerText.includes('Стены полигона'),
  )
  assert.equal(maps, 2)
  await page.click('#sNew')
  await page.click('#sPlan')
  assert.equal(await page.getAttribute('#sPlan', 'aria-pressed'), 'true')
  await page.fill('#science textarea', 'хочу сделать боевого танчика')
  await page.click('#sSend')
  const project = page.locator('#sLog .mentorPlan')
  await project.getByText('Боевой юнит с курсовой пушкой').waitFor()
  await page.waitForSelector('#sSend:enabled')
  if (process.env.MENTOR_CAPTURE) await panel.screenshot({ path: '.tools/plan-fight.png' })
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await panel.evaluate((e) => e.scrollWidth <= e.clientWidth), true)
  await page.setViewportSize({ width: 1440, height: 940 })
  await page.click('#sNew')
  await page.fill(
    '#science textarea',
    'создай карту для обучения поиску, добыче руды, доставки домой материала при полном мешке и следованию за маркером',
  )
  await page.click('#sSend')
  await project.getByText('Метка, добыча и доставка').first().waitFor()
  await page.waitForSelector('#sSend:enabled')
  if (process.env.MENTOR_CAPTURE) await panel.screenshot({ path: '.tools/plan-ore.png' })
  await project.getByText('Посмотреть первую карту').click()
  const first = page.locator('#sResults .planLesson')
  await first.locator('canvas').waitFor()
  await first.getByText('Открыть на паузе').click()
  await panel.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => window.snap.courseResults.some((x) => x.active && x.index === 0))
  await page.locator('#labCourse').evaluate((b) => b.click())
  await project.getByText('Распилено 0', { exact: false }).waitFor()
  assert.equal(maps, 2)
  // Exercise the real preview/confirmation boundary separately from the autonomous goal tests.
  const transitions = await page.evaluate(async () => {
    const run = window.snap.courseResults.find((x) => x.active)
    const result = []
    const science = (args) => window.speciesTree.science({ index: 0, ...args })
    for (const [i, stage] of [
      { goal: 'delivery', distance: 120, loaded: true },
      { goal: 'mining', distance: 60, loaded: false, followMarker: true, returnHome: true },
    ].entries()) {
      const current = await science({})
      const source = {
        ticket: current.ticket,
        task: run.id,
        plan: { ...stage, course: { index: i + 1, thread: run.thread, count: 3 } },
      }
      const preview = await science({ ...source, preview: true })
      await science({ ...source, approval: preview.approval })
      const next = await science({})
      result.push({
        same:
          Object.keys(current.model.weights).length > 0 &&
          JSON.stringify(current.model.weights) === JSON.stringify(next.model.weights),
        home: !!preview.home,
        cargo: preview.cargo,
        marker: !!preview.marker,
        ore: preview.ore.length,
      })
    }
    return result
  })
  assert.deepEqual(transitions, [
    { same: true, home: true, cargo: 12, marker: false, ore: 0 },
    { same: true, home: true, cargo: 0, marker: true, ore: 18 },
  ])
  await page.waitForFunction(() => window.snap.courseResults.some((x) => x.active && x.index === 2))
  // Return to a parked course map. Both clicks land before the next worker frame.
  const prior = await page.evaluate(() => window.snap.courseResults.find((x) => x.index === 0).env)
  await page.evaluate((key) => {
    window.arena.send({ op: 'env', key })
    window.arena.send({ op: 'mode', mode: 'frozen' })
  }, prior)
  await page.waitForFunction((id) => window.snap.env.id === id && window.snap.paused, prior)
  assert.equal(await page.evaluate(() => window.snap.envs.find((x) => x.id === window.snap.env.id).on), false)
  const clickTwice = () => page.evaluate(() => {
    const button = document.querySelector('#toggle')
    button.click()
    button.click()
    return window.snap.ticks
  })
  const before = await clickTwice()
  await page.waitForFunction((t) => !window.snap.paused && window.snap.ticks > t, before)
  await clickTwice()
  await page.waitForFunction(() => window.snap.paused)
  await page.evaluate((key) => window.arena.send({ op: 'env', key, enabled: false }), prior)
  await page.waitForFunction((id) => !window.snap.envs.find((x) => x.id === id).on, prior)
  const pausedAt = await page.evaluate(() => {
    document.querySelector('#presets button').click()
    return window.snap.ticks
  })
  await page.waitForFunction((t) => !window.snap.paused && window.snap.ticks > t, pausedAt)
  await page.evaluate(() => window.arena.send({ op: 'stop' }))
  await page.waitForFunction(() => window.snap.paused)
  // Unlock custom placements only now. Earlier exercises must work without them.
  tech.push('mentorStarts', 'density', 'mentorResources')
  await db.q('update research set data=$1 where uid=$2', JSON.stringify(tech), user.id)
  await openMiner(true)
  await page.fill('#science textarea', miningQuestion)
  assert.equal(await page.textContent('#sSend'), 'Собрать урок')
  await page.click('#sSend')
  await card.locator('canvas').waitFor()
  assert.equal(maps, 3)
  await card.getByText('8 из 12 ◆', { exact: true }).waitFor()
  await card.getByText('Собрать ещё 4 ◆', { exact: true }).waitFor()
  await card.getByText('Стартов 1 · стен 0 · руды 5 · материала 0').waitFor()
  const rail = card.locator('.lessonChecks')
  const goals = rail.getByRole('button')
  assert.equal(await goals.count(), 4)
  await goals.nth(2).click()
  await rail.getByText('Собрать 4 ◆', { exact: true }).waitFor()
  assert.equal(await goals.nth(2).getAttribute('aria-pressed'), 'true')
  if (process.env.MENTOR_CAPTURE) {
    await page.setViewportSize({ width: 1440, height: 1760 })
    await page.click('#sRead')
    await page.mouse.move(0, 0)
    for (let i = 0; i < 10; i++) await panel.locator('.mentorGrip').press('ArrowLeft')
    await card.evaluate((el) => el.scrollIntoView({ block: 'center' }))
    await card.screenshot({ path: '.tools/plan-steps.png' })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  assert.ok(await panel.locator('main').evaluate((e) => e.scrollWidth <= e.clientWidth))
  await goals.last().click()
  await rail.getByText('Доставить 12 ◆ за рейс', { exact: true }).waitFor()
  await card.getByText('Открыть на паузе').click()
  await panel.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => window.snap?.lessonProgress?.steps.length === 4)
  const state = await page.evaluate(() => {
    const { paused, lessonProgress, home, marker, tanks, ores, arena } = window.snap
    const xy = (p) => [p.x - arena / 2, p.y - arena / 2]
    return {
      paused,
      lessonProgress,
      home: xy(home),
      marker: marker.active && xy(marker),
      starts: tanks.map((t) => [...xy(t), t.material]),
      ore: ores.map((o) => o.chunks.length),
    }
  })
  assert.deepEqual(state, {
    paused: true,
    lessonProgress: { steps: miningRoute.checks, index: 0, value: 0, passed: false },
    home: [-140, 0],
    marker: [140, 0],
    starts: [[0, 0, 8]],
    ore: [5],
  })
  await page.locator('#labLesson').getByText('Дойти до метки у жилы').waitFor()
  assert.equal(await page.textContent('#labLesson b'), '1/4')
  // Preset geometry works independently of custom positioning and does not call the model.
  tech.splice(tech.indexOf('mentorStarts'), 3, 'operator', 'core1')
  await db.q('update research set data=$1 where uid=$2', JSON.stringify(tech), user.id)
  await page.setViewportSize({ width: 1440, height: 980 })
  await openMiner(true, 2500)
  await page.click('#sNew')
  await panel.getByRole('button', { name: 'Добыча с оператором' }).click()
  assert.match(await panel.locator('textarea').inputValue(), /рядом с оператором/)
  assert.match(await page.textContent('#sInfo'), /без списания/)
  await page.click('#sSend')
  await project.getByText('Сопровождение оператора').first().waitFor()
  await project.getByText('Смена цели и возврат к оператору').first().waitFor()
  await page.waitForSelector('#sSend:enabled')
  await page.click('#sNew')
  await page.fill('#science textarea', 'Собери один урок. Майнер держится рядом с оператором, добывает руду возле него, а по метке едет добывать туда. Когда метка исчезает, возвращается к оператору.')
  assert.equal(await page.textContent('#sSend'), 'Собрать урок')
  await page.click('#sSend')
  await project.getByText('Посмотреть первую карту').click()
  await first.locator('.pilotTrack').waitFor()
  const route = first.locator('.escortChecks')
  const steps = route.getByRole('button')
  assert.equal(await steps.count(), 7)
  const demo = first.locator('.demoPlayer')
  await demo.getByText('Держаться рядом с оператором').waitFor()
  await demo.getByText('Скрыть путь').click()
  assert.equal(await demo.locator('input').isVisible(), false)
  await demo.getByText('Показать траекторию').click()
  await demo.getByText('▶ Показать путь').click()
  await page.waitForFunction(() => +document.querySelector('.demoPlayer input').value > 5)
  await demo.getByText('Ⅱ Пауза').click()
  await demo.locator('input').press('End')
  await demo.getByText('Вернуться к оператору').waitFor()
  await demo.locator('input').press('Home')
  assert.equal(await demo.locator('aside').textContent(), '')
  assert.equal(await first.locator('.lessonArrange').count(), 0)
  await route.getByText(/Дистанция 50–150 ед/).waitFor()
  const play = first.locator('.pilotTrack button')
  const slider = first.locator('.pilotTrack input')
  await play.click()
  await page.waitForFunction(() => +document.querySelector('.pilotTrack input').value > 5)
  await slider.press('Home')
  assert.equal(await play.getAttribute('aria-pressed'), 'false')
  await steps.nth(1).click()
  assert.match(await demo.locator('p').innerText(), /Поиск вокруг оператора/)
  await steps.nth(2).click()
  await route.getByText(/Через 2 с появится метка/).waitFor()
  await steps.nth(4).click()
  await route.getByText('Распилить руду у метки').waitFor()
  await demo.getByText('Распилить руду у метки').waitFor()
  if (process.env.MENTOR_CAPTURE) {
    await page.setViewportSize({ width: 1440, height: 1580 })
    await panel.locator('.mentorGrip').press('Home')
    for (let i = 0; i < 10; i++) await panel.locator('.mentorGrip').press('ArrowLeft')
    await first.screenshot({ path: '.tools/escort-steps.png' })
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await steps.last().click()
  await route.getByText('Вернуться к оператору').waitFor()
  assert.ok(await panel.locator('main').evaluate((e) => e.scrollWidth <= e.clientWidth))
  if (process.env.MENTOR_CAPTURE) {
    await page.setViewportSize({ width: 390, height: 1600 })
    await first.screenshot({ path: '.tools/escort-mobile.png' })
    await page.setViewportSize({ width: 390, height: 844 })
  }
  await first.getByText('Открыть на паузе').click()
  await panel.waitFor({ state: 'hidden' })
  await page.waitForFunction(() => window.snap?.lessonProgress?.steps.length === 7)
  const escort = await page.evaluate(() => {
    const { paused, lessonProgress, operator, marker, species, ores, courseResults } = window.snap
    return {
      paused,
      active: marker.active,
      operator: !!operator,
      sensor: [125, 126, 127, 128, 129, 130].every((id) => species[0].body.wires.includes(id)),
      first: lessonProgress.steps[lessonProgress.index],
      ores: ores.length,
      passed: courseResults.find((r) => r.active).passed,
    }
  })
  assert.deepEqual(escort, { paused: true, active: false, operator: true, sensor: true, first: 'escort', ores: 2, passed: false })
  assert.equal(await page.textContent('#labLesson b'), '1/7')
  await page.locator('#labLesson').getByText(/50–150 ед/).waitFor()
  await page.locator('#swarm').click()
  await page.locator('#escortPanel').getByText(/Маршрут оператора и расстановку задаёт урок/).waitFor()
  assert.equal(await page.locator('#moveMark').isVisible(), false)
  assert.equal(await page.locator('#putOp').isVisible(), false)
  if (process.env.MENTOR_CAPTURE) await page.screenshot({ path: '.tools/escort-hud.png' })
  await page.setViewportSize({width:1440,height:940})
  await page.keyboard.press('Escape')
  await page.evaluate(() => {
    const id = window.snap.tanks[0].id
    window.arena.followTank(id)
    window.arena.send({op:'teach',id,on:true})
  })
  await page.waitForFunction(() => window.snap.teacher != null)
  const guide = page.locator('#demoGuide')
  await guide.waitFor()
  assert.match(await guide.textContent(), /Держаться рядом с оператором/)
  if (process.env.MENTOR_CAPTURE) await page.screenshot({path:'.tools/demo-live.png'})
  await guide.click()
  assert.equal(await guide.getAttribute('aria-pressed'),'false')
  await guide.click()
  await page.evaluate(() => window.arena.send({op:'teach',id:window.snap.teacher,on:false}))
  await page.waitForFunction(() => window.snap.teacher == null)
  await guide.waitFor({state:'hidden'})
  await page.click('#labCourse')
  await panel.getByRole('button',{name:'Траектория показа'}).last().click()
  await first.locator('.demoPlayer').waitFor()
  assert.equal(await first.getByText('Открыть на паузе').count(),0)
  await first.getByText('Закрыть маршрут').click()
  assert.equal(await page.evaluate(()=>window.snap.lessonProgress.index),0)
  // Use the real constructor. The suggested ring is 120; a manual edit below
  // that recommendation must survive both the preview and the next lesson.
  await page.click('#sClose')
  await page.evaluate(() => window.studio.fresh())
  await page.click('#editorScience')
  await page.click('#sNew')
  await panel.getByRole('button', { name: 'Добыча с оператором' }).click()
  await page.click('#sSend')
  await project.getByRole('button', { name: 'Применить', exact: true }).waitFor()
  await page.waitForSelector('#sSend:enabled')
  await project.locator('.mpCompare summary').first().click()
  if (process.env.MENTOR_CAPTURE) {
    await project.locator('.mpActions button').first().evaluate(b=>b.scrollIntoView({block:'end'}))
    await page.screenshot({path:'.tools/lesson-copy-apply.png'})
  }
  await project.getByRole('button', { name: 'Применить', exact: true }).click()
  await page.locator('#editor .lesson-draft').waitFor()
  const draft = () => page.evaluate(() => window.studio.editorDraft())
  assert.equal((await draft()).kit.ring,120)
  assert.ok((await draft()).outputs.drill)
  await page.locator('#editor .species-settings input:not([type=range])').first().fill('Орбита')
  const saw = page.locator('#editor .commands').getByText('Пила',{exact:true})
  await saw.click()
  await page.click('#editorScience')
  await page.locator('#editor .lesson-draft').getByText(/подключи команду «Пила»/).waitFor()
  await saw.click()
  const radius = page.locator('#editor input[data-parameter=ring]')
  await radius.evaluate((input) => {
    input.value='96'
    input.dispatchEvent(new Event('input',{bubbles:true}))
  })
  assert.equal((await draft()).kit.ring,96)
  if (process.env.MENTOR_CAPTURE) await page.screenshot({path:'.tools/lesson-copy.png'})
  await page.click('#editorScience')
  await project.getByText('Учебная копия · Орбита').waitFor()
  await project.locator('.mpCompareLine').filter({hasText:'Обзор'}).getByText('96',{exact:true}).waitFor()
  if (process.env.MENTOR_CAPTURE) await page.screenshot({path:'.tools/lesson-copy-plan.png'})
  await project.getByText('Посмотреть первую карту').click()
  await first.getByText('Редактировать копию').click()
  await page.locator('#editor .lesson-draft').waitFor()
  assert.equal((await draft()).kit.ring,96)
  await page.click('#editorScience')
  await project.getByText('Посмотреть первую карту').click()
  await first.getByText('Открыть на паузе').click()
  await page.waitForFunction(()=>window.snap.species[0].name==='Орбита')
  const trained = await page.evaluate(async () => {
    const run = window.snap.courseResults.find((r) => r.active)
    const science = (args) => window.speciesTree.science({ index: 0, ...args })
    const current = await science({})
    const source = {ticket:current.ticket,task:run.id,plan:{...run.programStages[1],course:{
      thread:run.thread,index:1,count:run.count,program:run.programStages,
    }}}
    const preview = await science({...source,preview:true})
    await science({...source,approval:preview.approval})
    const next = await science({})
    return [current.model,next.model]
  })
  assert.equal(trained[0].spec.kit.ring,96)
  assert.equal(trained[0].spec.name,'Орбита')
  assert.ok(trained[0].spec.outputs.includes('drill'))
  assert.deepEqual(trained[1].spec,trained[0].spec)
  assert.deepEqual(trained[1].weights,trained[0].weights)
  await page.evaluate(() => window.studio.fresh())
  await page.click('#editorScience')
  await page.click('#sNew')
  await panel.locator('textarea').fill('Собери урок. С полным мешком ставь базу выше метки и оператора. В уроке доставки начни с 12/12. Покажи путь домой мимо активной метки. При самообучении награждай за сближение с базой, штрафуй за удаление только при 12/12. После разгрузки отключи оба правила. Проверь, что майнер сам сдаёт 12 единиц.')
  await page.click('#sSend')
  await project.getByText('Полный мешок · приоритет базы',{exact:true}).first().waitFor()
  await project.getByText('Посмотреть первую карту').click()
  await first.getByText('Открыть на паузе').click()
  await panel.waitFor({state:'hidden'})
  assert.equal(await page.evaluate(()=>window.snap.tanks[0].material),12)
  tech.push('turn','gun','boost')
  await db.q('update research set data=$1 where uid=$2', JSON.stringify(tech), user.id)
  await page.reload()
  await page.waitForSelector('#toggle:enabled')
  await page.evaluate(() => window.studio.fresh())
  await page.click('#editorScience')
  await page.click('#sNew')
  await panel.locator('textarea').fill('создай вид и уроки - нужен юнит ккоторый двигается за меткой и стреляет во врагов рядом с меткой')
  await page.click('#sSend')
  await project.getByText('Бой у метки · патруль',{exact:true}).first().waitFor()
  await project.getByRole('button',{name:'Применить',exact:true}).click()
  assert.equal((await draft()).outputs.fire,true)
  assert.equal((await draft()).outputs.turn,true)
  await page.click('#editorScience')
  await project.getByText('Посмотреть первую карту').click()
  await first.getByText('Открыть на паузе').click()
  await panel.waitFor({state:'hidden'})
  await page.evaluate(() => window.studio.fresh())
  await page.click('#editorScience')
  await page.click('#sNew')
  await panel.locator('textarea').fill(custom)
  await page.click('#sSend')
  await project.getByRole('button',{name:'Применить',exact:true}).click()
  assert.equal(repairs,3)
  assert.equal((await draft()).outputs.boost,true)
  assert.equal((await draft()).kit.ring,96)
  assert.equal((await draft()).wires[58],true)
  assert.equal(maps, 3)
  assert.deepEqual(errors, [])
  console.log(
    'OK: ticket handoff, three stages, manual preset, chat tool, 8/12 cargo, four interactive goals, operator route preview, two veins, seven steps, paused lab and HUD',
  )
} catch (e) {
  console.error(errors, (await page.locator('body').innerText()).slice(-1400))
  throw e
} finally {
  await close()
  await db.close?.()
}
