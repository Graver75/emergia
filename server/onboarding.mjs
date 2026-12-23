import { randomUUID } from 'node:crypto'
import { Worker, parentPort, workerData } from 'node:worker_threads'
import { lessonModel, trainLesson, validateDemo } from '../src/onboarding/lesson.ts'
import { firstSpecies, paintRGB } from '../src/onboarding/identity.ts'
import { createSector, sectorView, advanceSector, switchSector } from '../src/onboarding/sector.ts'

export function lessonWorker() {
  try {
    const { model, demo } = workerData.lesson
    parentPort.postMessage(trainLesson(model, demo))
  } catch (e) {
    parentPort.postMessage({ error: e.message })
  }
}

// The room pool and the course share a single serial queue and a single DB connection.
// Never wait for training inside that queue. Recheck the attempt before committing.
export async function onboarding(db, pool, lib, serial, setting = '') {
  const { q, tx } = db
  const audience = new Set(setting.split(',').map((s) => s.trim()))
  const enabled = (uid) => audience.has('all') || audience.has(uid)
  await q(
    'create table if not exists onboarding(uid text primary key references accounts on delete cascade, data jsonb not null)',
  )
  const read = async (uid) => (await q('select data from onboarding where uid=$1', uid))[0]?.data
  async function required(uid) {
    if (!enabled(uid)) return false
    return !(await q("select 1 from onboarding where uid=$1 and data->>'step'='done'", uid)).length
  }
  async function load(uid) {
    if (!enabled(uid)) throw Error('Знакомство сейчас выключено')
    let state = await read(uid)
    if (!state) {
      state = {
        schema: 1,
        step: 'intro',
        rev: 0,
        attempt: 1,
        mode: 'stick',
        sector: createSector(),
        since: Date.now(),
      }
      await q('insert into onboarding values($1,$2)', uid, JSON.stringify(state))
      await db.event(uid, 'course', { step: 'intro' })
    }
    return state
  }
  const write = (uid, state) =>
    q('update onboarding set data=$2 where uid=$1', uid, JSON.stringify(state))
  const jobs = new Set()
  let tail = Promise.resolve()
  const run = (model, demo) =>
    new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { lesson: { model, demo } } })
      const timeout = setTimeout(() => void worker.terminate(), 15000)
      worker.once('message', resolve)
      worker.once('error', reject)
      worker.once('exit', () => {
        clearTimeout(timeout)
        reject(Error('Проверка прервана'))
      })
    })
  function schedule(uid, state) {
    const work = state.pending
    if (!work || jobs.has(uid) || jobs.size >= 8) return
    jobs.add(uid)
    tail = tail
      .then(async () => {
        let outcome
        try {
          outcome = await run(state.model, work.demo)
        } catch {
          outcome = { error: 'Проверка прервалась. Покажи маршрут ещё раз.' }
        }
        await serial(async () => {
          const s = await read(uid)
          if (!s?.pending || s.pending.id !== work.id) return
          delete s.pending
          s.rev++
          if (outcome.error) {
            s.error = outcome.error
          } else {
            const { model, run, ...metrics } = outcome
            s.model = model
            s.result = {
              ...metrics,
              passed: run.passed && metrics.updates > 0,
              delivered: run.delivered,
              run,
            }
            s.step = 'result'
          }
          await tx(async () => {
            await write(uid, s)
            await db.event(uid, 'courseAttempt', {
              attempt: s.attempt,
              method: work.mode,
              short: work.demo.short,
              ms: Date.now() - work.started,
              passed: s.result?.passed,
              delivered: s.result?.delivered,
              updates: s.result?.updates,
              manual: s.result?.manualDelivered,
              error: !!outcome.error,
            })
          })
        })
      })
      .catch((e) => console.error('Onboarding check', e.name))
      .finally(() => jobs.delete(uid))
  }

  // A tick acknowledges at most one short interval of visible play. There is no
  // offline catch-up or per-colony timer. A different tab must claim a new revision.
  const clocks = new Map()
  setInterval(() => {
    for (const [uid, t] of clocks) if (Date.now() - t > 2500) clocks.delete(uid)
  }, 5000).unref()
  async function view(uid, s, tab, light = false) {
    if (s.step === 'done') return { step: 'done', rev: s.rev, pub: s.pub }
    schedule(uid, s)
    const { owner, sector, pending, last, since, ...visible } = s
    const base = {
      rev: s.rev,
      step: s.step,
      sector: sectorView(sector),
      occupied: !!owner && owner !== tab,
    }
    if (light)
      return {
        ...base,
        bank: +(await q("select data->>'bank' as bank from colonies where uid=$1", uid))[0].bank,
      }
    const profile = await pool.info(uid)
    const v = { ...visible, ...base, processing: !!pending, profile, bank: profile.bank }
    if (s.step === 'publish') {
      const { nodes } = await lib.command(uid, { action: 'list' })
      const active = nodes.filter((x) => x.active)
      if (active.length >= 32)
        v.retirable = active
          .filter((x) => x.pub > 0 && !(profile.fleetVersions?.includes(x.pub) ?? profile.slots.some(s => s.version === x.pub)))
          .map((x) => ({ id: x.id, version: x.num, name: x.spec.name }))
    }
    return v
  }

  async function handle(uid, m) {
    const s = await load(uid)
    if (!m || s.step === 'done') return view(uid, s)
    const { op, request, tab } = m
    if (![tab, request].every((x) => typeof x === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(x)))
      throw Error('Обнови страницу знакомства')
    if (s.last === request && s.owner === tab) return view(uid, s, tab)
    if (m.rev !== s.rev || (op !== 'claim' && s.owner !== tab))
      return { ...(await view(uid, s, tab)), conflict: true }
    if (s.pending && op !== 'claim') return view(uid, s, tab)
    const before = s.step
    const elapsed = Date.now() - s.since
    const expect = (...steps) => {
      if (!steps.includes(before)) throw Error('Сначала заверши текущий шаг')
    }
    delete s.error
    s.last = request
    s.rev++
    const persist = async () => {
      if (s.step !== before) {
        s.since = Date.now()
        await db.event(uid, 'course', {
          step: s.step,
          previous: before,
          ms: elapsed,
          attempt: s.attempt,
        })
      }
      await write(uid, s)
    }
    const finish = async (light = false) => {
      await tx(persist)
      return view(uid, s, tab, light)
    }
    if (op === 'claim') {
      s.owner = tab
      clocks.delete(uid)
      return finish()
    }
    if (op === 'start') {
      expect('intro')
      s.step = 'sector'
      clocks.set(uid, Date.now())
      return finish()
    }
    if (op === 'tick' || op === 'resume' || op === 'pause') {
      expect('sector', 'outro')
      const now = Date.now()
      const elapsedMs = now - (clocks.get(uid) ?? now)
      if (op === 'pause') clocks.delete(uid)
      else clocks.set(uid, now)
      if (op !== 'tick' || elapsedMs > 2500 || elapsedMs < 10) return finish(true)
      const prev = sectorView(s.sector)
      const ticks = Math.min(90, Math.floor(elapsedMs * 0.06))
      advanceSector(s.sector, ticks, s.trained ? s.model : undefined)
      const after = sectorView(s.sector),
        amount = after.delivered - prev.delivered
      if (amount < 0 || after.delivered + after.held + after.remaining !== 100)
        throw Error('Не удалось сверить остаток сектора')
      if (amount > 0) {
        await pool.command(uid, 'sectorDelivery', { amount }, null, async () => {
          await persist()
          for (const n of [1, 60, 100])
            if (prev.delivered < n && after.delivered >= n)
              await db.event(uid, 'courseDelivery', { n, tick: after.tick })
        })
        return view(uid, s, tab, true)
      }
      return finish(true)
    }
    clocks.delete(uid)
    if (op === 'research') {
      expect('sector')
      if (!sectorView(s.sector).delivered) throw Error('Дождись первой разгрузки')
      const profile = await pool.info(uid)
      s.step = 'radius'
      s.model = lessonModel()
      s.model.spec.kit.ring = 64
      if (!profile.tech.includes('r1')) {
        await pool.command(uid, 'unlock', { id: 'r1', revision: profile.revision }, null, persist)
        return view(uid, s, tab)
      }
    } else if (op === 'radius' || op === 'cargo') {
      expect(op)
      if (op === 'radius') s.model.spec.kit.ring = 120
      s.step = op === 'radius' ? 'cargo' : 'show'
    } else if (op === 'train') {
      expect('show')
      validateDemo(m.demo)
      if (m.demo.short && !s.canShort) throw Error('Покажи весь маршрут')
      if (!['keyboard', 'stick', 'touch'].includes(m.mode)) throw Error('Проверь управление')
      if (m.mode !== 'keyboard') s.mode = m.mode
      s.pending = {
        id: request,
        started: Date.now(),
        mode: m.mode,
        demo: { short: m.demo.short, commands: m.demo.commands },
      }
    } else if (op === 'retry' || op === 'reset') {
      expect('result', 'show')
      s.canShort = op === 'retry' && !s.result?.passed && s.result?.delivered === 1
      if (before === 'result') s.attempt++
      if (op === 'reset') s.model = lessonModel()
      s.step = 'show'
      delete s.result
    } else if (op === 'save') {
      expect('result')
      if (!s.result?.passed) throw Error('Сначала доставь 2 ◆ за один рейс')
      const name = typeof m.name === 'string' ? m.name.trim() : ''
      if (!name || name.length > 32) throw Error('Имя от 1 до 32 символов')
      const color = paintRGB(m.paint === undefined ? firstSpecies(uid).paint : m.paint)
      const { nodes } = await lib.command(uid, { action: 'list' })
      const factory = nodes.find((x) => x.pub === 0)
      if (!factory) throw Error('Нет заводской версии')
      s.model.spec.name = name
      s.model.spec.color = color
      s.risk = s.result.single !== 1
      delete s.result
      await lib.command(
        uid,
        {
          request: randomUUID(),
          action: 'save',
          id: factory.id,
          newName: name,
          model: s.model,
          origin: 'training',
          training: { risk: s.risk, summary: 'Два за один рейс · первая сдача 2 ◆' },
        },
        async ({ id }) => {
          s.node = id
          s.step = 'publish'
          await persist()
        },
      )
      return view(uid, s, tab)
    } else if (op === 'publish') {
      expect('publish')
      await lib.command(
        uid,
        { action: 'publish', id: s.node, request: randomUUID(), confirmRisk: m.confirmRisk },
        async ({ pub }) => {
          s.pub = pub
          s.step = 'outro'
          await persist()
        },
      )
      return view(uid, s, tab)
    } else if (op === 'free') {
      expect('publish')
      await lib.command(uid, { action: 'unpublish', id: m.id, request: randomUUID() }, persist)
      return view(uid, s, tab)
    } else if (op === 'switch') {
      expect('outro')
      s.trained = m.trained === true
      switchSector(s.sector, s.trained ? s.model : undefined)
    } else if (op === 'queue') {
      expect('outro')
      if (pool.active.has(uid)) throw Error('Рой ещё находится на карте')
      // If the last slot became free during the click, return to confirmation.
      // Joining a queue must never close a player's personal sector.
      await pool.catalog.choose(await db.load(uid), { target: m.target, worldId: m.worldId })
    } else if (op === 'deploy') {
      expect('outro')
      if (m.confirm !== true) throw Error('Подтверди выход в общий мир')
      await lib.checkActive(uid, s.pub)
      const body = { version: s.pub, count: m.count, worldId: m.worldId, target: m.target }
      await pool.command(uid, 'deploy', body, null, async () => {
        const { pub, rev, schema } = s
        await write(uid, { step: 'done', pub, rev, schema })
        await db.event(uid, 'course', {
          step: 'done',
          previous: before,
          ms: elapsed,
          attempt: s.attempt,
          delivered: sectorView(s.sector).delivered,
        })
        s.step = 'done'
      })
      if (s.step === 'done') return view(uid, s, tab)
      // No placement yet. Waiting for the map must not commit an exit.
    } else throw Error('Неизвестный шаг знакомства')
    return finish()
  }
  // Keep the pilot report aggregate-only. Include unfinished colonies in the
  // denominator, and count just the first successful attempt per colony.
  async function report() {
    const steps = await q(
      "select data->>'step' as step,count(*)::int as players from onboarding group by 1",
    )
    const results = await q(`
      with first_pass as (
        select uid,min((data->>'attempt')::int) as attempt from events
        where kind='courseAttempt' and data->>'passed'='true' group by uid
      )
      select attempt, count(*)::int as players from first_pass group by attempt order by attempt`)
    const methods = await q(`
      select data->>'method' as method,count(*)::int as attempts,
      count(*) filter(where data->>'passed'='true')::int as passed,
      count(*) filter(where data->>'error'='true')::int as interrupted,
      count(*) filter(where data->>'updates'='0')::int as incomplete
      from events where kind='courseAttempt' group by 1`)
    const players = steps.reduce((n, x) => n + x.players, 0)
    const passed = results.reduce((n, x) => n + x.players, 0)
    function percentile(fraction) {
      let n = Math.ceil(passed * fraction)
      return results.find((row) => (n -= row.players) <= 0)?.attempt ?? null
    }
    return {
      players,
      passed,
      unfinishedLesson: players - passed,
      passedByFour: results.filter((x) => x.attempt <= 4).reduce((n, x) => n + x.players, 0),
      median: percentile(0.5),
      p90: percentile(0.9),
      firstPass: results,
      steps,
      methods,
    }
  }
  return { handle, required, report }
}
