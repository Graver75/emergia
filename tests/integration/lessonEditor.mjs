// Bundle with esbuild as for miningMentor.mjs. Only account metadata is mocked.
// Map approvals, frozen exams, card restoration and retries use the real worker.
import { launch } from './launch.mjs'
import { starter } from '../../src/beta/policy'
import assert from 'node:assert/strict'

const tech = [
  'learning',
  'orient',
  'diagnose',
  'mentorMaps',
  'mentorPlan',
  'drill',
  'filters',
  'r1',
  'receptor',
]
const { browser, url, close } = await launch()
const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
const errors = []
try {
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(10000)
  await page.route('**/api/**', (route) => {
    const path = new URL(route.request().url()).pathname
    const reply = (json) => route.fulfill({ json })
    if (path === '/api/me')
      return reply({
        uid: 'editor-test',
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
      })
    if (path === '/api/model/0') return reply({ ...starter, version: 1, kind: 'model' })
    if (path === '/api/library') return reply({ nodes: [], families: [] })
    if (path === '/api/episodes') return reply([])
    if (path === '/api/mentor') {
      assert.equal(route.request().postDataJSON().action, 'list')
      return reply({ researchIds: tech, models: [], balance: 0, cap: 20, threads: [], tasks: [] })
    }
    return route.abort()
  })
  await page.goto(url + 'index.html?colony=0')
  await page.waitForFunction(
    () => !!(window.openScience && window.speciesTree?.lessonRoster && window.arena),
  )
  await page.evaluate(async () => {
    const ingest = window.arena.ingest
    window.arena.ingest = (s) => {
      window.snap = s
      ingest(s)
    }
    await window.speciesTree.copy(0)
    await window.openScience()
  })
  const panel = page.locator('#science')
  const card = panel.locator('.mentorPlan')
  const scene = panel.locator('#sResults .planLesson')
  const label = (name) => card.getByLabel(name, { exact: true })
  const click = (name) => card.getByRole('button', { name, exact: true }).click()
  const fits = async () =>
    assert.equal(await panel.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth), true)
  await panel.locator('#sLessonEditor').click()
  await panel.locator('.lessonPreset select').first().selectOption('delivery')
  await panel.getByRole('button', { name: 'Настроить этап', exact: true }).first().click()
  await card.getByText('Состав роя', { exact: true }).click()
  await card.locator('.mpCrew input[type=checkbox]').first().check()
  await label('В общий фонд, %').fill('40')
  await label('Как учится копия').selectOption('demo')
  assert.equal(await card.locator('.mpDemos input').inputValue(), '1')
  await label('Как учится копия').selectOption('mixed')
  await click('Уменьшить число показов')
  await label('Заготовка правила').selectOption('deliver')
  await click('＋ Правило')
  await label('Название').fill('Доставить 2 ◆ за 10 секунд')
  await label('Порог').fill('2')
  await label('Кто выполняет').selectOption('1')
  await label('Приоритет').fill('76')
  await label('Группа конфликтов').fill('Задача')
  await card.getByText('Ветвление и зона', { exact: true }).click()
  await label('Выполнить к моменту финиша').check()
  await label('Группа альтернатив').fill('Финиш')
  await label('Зачёт только по обязательным правилам').check()
  await click('＋ Правило')
  const second = card.locator('.mpCondition').nth(1)
  await second.getByLabel('Название', { exact: true }).fill('Передать метку')
  await second.getByLabel('Обязательно для зачёта').uncheck()
  await second.getByLabel('При срабатывании').selectOption('marker')
  await second.getByLabel('Скорость метки X').fill('40')
  await second.getByLabel('Скорость метки Y').fill('-25')
  await second.getByText('Ветвление и зона', { exact: true }).click()
  await second.getByLabel('Пока действует правило').selectOption('1')
  await second.getByLabel('Радиус зоны').fill('180')
  await fits()
  await card.getByText('Защита и подсказки', { exact: true }).click()
  await label('Временная помощь в поиске ресурсов').check()
  await label('Свести помощь к нулю за, с').fill('25')
  await card.getByText('Награды и штрафы', { exact: true }).click()
  await card.locator('.mpRateTable').getByText('Точка', { exact: true }).click()
  await label('+ Доставка на базу за единицу').fill('4')
  await fits()
  await card.getByText('Экзамен', { exact: true }).click()
  await label('Строгость').selectOption('quick')
  await label('Лимит на карту, с').fill('10')
  // A local, unsaved plan must keep the crew, conditions and rewards when the
  // player edits the active species' proposed copy on a narrow screen.
  const sourceSpec = await page.evaluate(() => window.snap.species[0].body)
  await click('Применить')
  await page.locator('#editor .lesson-draft').waitFor()
  await page.locator('#editor .species-settings input:not([type=range])').first().fill('Дозор')
  if (process.env.MENTOR_CAPTURE) await page.screenshot({path:'.tools/lesson-copy-mobile.png'})
  await page.click('#editorScience')
  await card.getByText('Учебная копия · Дозор').waitFor()
  assert.deepEqual(await page.evaluate(() => window.snap.species[0].body), sourceSpec)
  await fits()
  await click('Посмотреть первую карту')
  await scene.locator('canvas').waitFor()
  await scene.getByText('Все начисления · до и после', { exact: true }).click()
  await scene.locator('.mpRateTable').getByText('Точка', { exact: true }).click()
  await scene.locator('.mpRate strong.mpNew').filter({ hasText: '4' }).first().waitFor()
  await fits()
  if (process.env.MENTOR_CAPTURE) {
    await page.setViewportSize({ width: 540, height: 1450 })
    await card.evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await panel.screenshot({ path: '.tools/lesson-editor-card.png' })
    await page.setViewportSize({ width: 390, height: 844 })
  }
  await scene.getByText('Открыть на паузе', { exact: true }).click()
  await page.waitForFunction(() => window.snap?.courseResults.some((r) => r.active))
  const run = await page.evaluate(() => window.snap.courseResults.find((r) => r.active))
  assert.equal(await page.evaluate(() => window.snap.paused), true)
  assert.equal(await page.evaluate(() => window.snap.species[0].name), 'Дозор')
  assert.equal(run.crewState.members.length, 2)
  assert.equal(run.crew.share, 0.4)
  assert.equal(run.adaptive.rules[0].actor, 1)
  assert.equal(run.adaptive.rules[0].current, true)
  assert.equal(run.adaptive.rules[0].either, 'Финиш')
  const { vx, vy, zone, while: dependency } = run.adaptive.rules[1]
  assert.deepEqual([vx, vy, zone, dependency], [40, -25, 180, 1])
  assert.equal(run.adaptive.strictness, 'quick')
  assert.equal(run.adaptive.fade, 25)
  assert.equal(run.adaptive.rules[0].priority, 76)
  assert.equal(run.rules.delivery, 4)
  assert.equal(run.shows, 0)
  await page.locator('#labCourse').evaluate((b) => b.click())
  await click('Проверить весь план')
  await card.locator('.mpReview.failed .mpIncident').first().waitFor()
  assert.equal(await card.locator('.mpTrial').count(), 2)
  assert.equal(await card.locator('.mpTrial th small').filter({ hasText: /Без №/ }).count(), 4)
  const trials = card.locator('.mpTrial')
  const beforeReplay=await page.evaluate(()=>window.snap.ticks)
  await trials.first().getByRole('button',{name:/Смотреть повтор/}).click()
  const film=page.locator('.examFilm')
  await film.waitFor()
  await page.waitForFunction(()=>+document.querySelector('.examFilm input').value>0)
  await film.locator('.efPlay').click()
  await film.locator('input').fill('120')
  assert.match(await film.locator('time').innerText(),/0:02,0/)
  await film.locator('.efView').click()
  await film.locator('select').selectOption('5')
  if(process.env.MENTOR_CAPTURE)await film.screenshot({path:'.tools/exam-film.png'})
  await film.locator('header button').click()
  assert.equal(await page.evaluate(()=>window.snap.ticks),beforeReplay)
  await trials.first().locator(':scope > summary').click()
  await trials.nth(1).locator(':scope > summary').click()
  assert.equal(await card.locator('.mpTrial[open]').count(), 1)
  assert.equal(await card.locator('.mpMember:visible').count(), 2)
  assert.match(await trials.nth(1).locator('.mpIncident').innerText(),/маршрут №2/i)
  assert.match(await trials.nth(1).locator('.mpTrialReason').innerText(),/доставил [01] из 2/)
  assert.equal(await trials.nth(1).locator('.mpAttemptLog[open]').count(), 0)
  assert.doesNotMatch(await trials.nth(1).innerText(), /карта [0-9]{5,}/)
  await trials.nth(1).locator('.mpAttemptLog summary').click()
  assert.match(await trials.nth(1).innerText(), /карта [0-9]{5,}/)
  await trials.nth(1).locator('.mpAttemptLog summary').click()
  const metrics = card.locator('details.mpMember:visible').last()
  await metrics.locator('summary').click()
  await metrics.locator('.mpMetric').first().waitFor()
  await fits()
  await metrics.locator('summary').click()
  await fits()
  if (process.env.MENTOR_CAPTURE) {
    await page.setViewportSize({ width: 620, height: 1470 })
    await card.locator('.mpReview').evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await panel.screenshot({ path: '.tools/lesson-trial-exam.png' })
    await trials.nth(1).screenshot({ path: '.tools/lesson-trial-two.png' })
    await page.setViewportSize({ width: 390, height: 1470 })
    await card.locator('.mpReview').evaluate((el) => el.scrollIntoView({ block: 'start' }))
    await panel.screenshot({ path: '.tools/lesson-trial-exam-mobile.png' })
    await trials.nth(1).screenshot({ path: '.tools/lesson-trial-two-mobile.png' })
    await page.setViewportSize({ width: 390, height: 844 })
  }
  await click('Подготовить повтор · урок 1')
  await scene.getByText('Открыть на паузе', { exact: true }).waitFor()
  assert.deepEqual(
    await page.evaluate(() => [
      window.snap.paused,
      window.snap.courseResults.length,
      window.snap.teacher,
    ]),
    [true, 1, null],
  )
  // Resuming a reviewed lesson must advance the world even after a failed exam.
  const reviewedAt = await page.evaluate(() => {
    document.querySelector('#toggle').click()
    return window.snap.ticks
  })
  await page.waitForFunction((t) => window.snap.ticks > t && !window.snap.paused, reviewedAt)
  await page.evaluate(() => window.arena.send({ op: 'stop' }))
  await page.waitForFunction(() => window.snap.paused)
  // Also send Start immediately after asking for a second exam. The live world
  // must stay frozen at the exam tick and then continue without another click.
  const examTick = await page.evaluate(async () => {
    const active = window.snap.courseResults.find((r) => r.active)
    const ticks = window.snap.ticks
    await window.speciesTree.science({ exam: true, task: active.id, env: active.env })
    window.arena.send({ op: 'start' })
    return ticks
  })
  await page.waitForFunction((t) => {
    const review = window.snap.courseResults.find((r) => r.active).review
    return review.ticks === t && review.status === 'failed' && window.snap.ticks > t
  }, examTick)
  await page.evaluate(() => window.arena.send({ op: 'stop' }))
  assert.deepEqual(errors, [])
  console.log(
    'OK: custom lesson, rewards, priority, hints, strictness, real frozen exam, paused correction and mobile layout',
  )
} catch (error) {
  console.error(errors, (await page.locator('body').innerText()).slice(-1800))
  throw error
} finally {
  await close()
}
