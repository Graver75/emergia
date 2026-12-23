import { repairQuote } from '../src/beta/economy.ts'
import { stats } from '../src/engine/design.ts'
import { operatorSocket } from './operator.mjs'
import { Survey, project } from './fog.mjs'
import { control, release } from '../src/beta/operator.ts'
import { sensorFrame } from '../src/protocol/snapshot.ts'
import { forward, slots } from '../src/brain/net.ts'
import { signalInfo } from '../src/brain/signals.ts'
import { createServer } from 'node:http'
import { randomBytes, createHash } from 'node:crypto'
import { serialize, deserialize } from 'node:v8'
import { readFile } from 'node:fs/promises'
import { WebSocketServer } from 'ws'
import {
  recover,
  migrate,
  candidate,
  account,
  newArena,
  join,
  deploy,
  recall,
  unlock,
  publish,
  frame,
  costumes,
  step,
} from '../src/beta/arena.ts'
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'
import { examine } from '../src/beta/trials.ts'
import { unpack } from '../src/beta/policy.ts'
import { byId } from '../src/beta/tree.ts'
if (!isMainThread && workerData?.task === 'exam') {
  const { model, version, tech } = workerData
  parentPort.postMessage(examine(unpack(model, tech), version))
} else await serve()
async function serve() {
  const env = process.env,
    port = Number(env.PORT || 4180),
    host = env.HOST || '127.0.0.1'
  if (
    !['127.0.0.1', 'localhost'].includes(host) &&
    (!env.INVITE || !env.PUBLIC_ORIGIN?.startsWith('https://'))
  )
    throw Error('Для внешнего доступа нужны INVITE и PUBLIC_ORIGIN с HTTPS')
  const origin = env.PUBLIC_ORIGIN || 'http://' + host + ':' + port
  let db
  if (env.DATABASE_URL) {
    const { Client } = await import('pg')
    db = new Client({ connectionString: env.DATABASE_URL })
    await db.connect()
    const { rows } = await db.query('SELECT pg_try_advisory_lock(1840713) AS ok')
    if (!rows[0].ok) throw Error('Мир уже открыт')
  } else {
    const { PGlite } = await import('@electric-sql/pglite')
    db = new PGlite(env.PGDATA_BETA || '.tools/colony-v1')
  }
  await db.query(
    'CREATE TABLE IF NOT EXISTS colony_world (id integer primary key, snapshot bytea not null)',
  )
  const saved = await db.query('SELECT snapshot FROM colony_world WHERE id=1')
  const arena = saved.rows.length ? deserialize(Buffer.from(saved.rows[0].snapshot)) : newArena()
  arena.charts ??= new Map()
  const surveys = new Map()
  function surveyOf(player) {
    let survey = surveys.get(player)
    if (!survey) {
      survey = new Survey(arena,arena.charts.get(player.key))
      survey.observe(arena,player)
      surveys.set(player,survey)
    }
    return survey
  }
  arena.events ??= []
  for (const player of arena.players) {
    migrate(player)
    release(player)
  }
  const inFlight = new Set()
  let queue = Promise.resolve()
  async function certify(p, version) {
    if (!Number.isInteger(version) || !p.models[version] || !candidate(p.models[version]))
      throw Error('Выберите собственную обученную версию')
    if (p.proofs.some((t) => t.version === version && t.scenario === 1)) return
    if (inFlight.has(p) || inFlight.size >= 4) throw Error('Испытание уже идёт. Дождитесь результата.')
    inFlight.add(p)
    const run = queue.then(
      () =>
        new Promise((resolve, reject) => {
          const w = new Worker(new URL(import.meta.url), {
            workerData: { task: 'exam', model: p.models[version], version, tech: p.tech },
          })
          const timer = setTimeout(() => {
            reject(Error('Превышено время проверки'))
            void w.terminate()
          }, 45000)
          w.once('message', resolve)
          w.once('error', reject)
          w.once('exit', () => {
            clearTimeout(timer)
            reject(Error('Проверка прервана'))
          })
        }),
    )
    queue = run.catch(() => {})
    try {
      const proof = await run
      p.proofs.push(proof)
      p.revision++
    } finally {
      inFlight.delete(p)
    }
  }
  let saving = Promise.resolve(),
    failed = false
  function save() {
    for (const [p,survey] of surveys) {
      const state = survey.save()
      if (state) arena.charts.set(p.key,state)
    }
    if (arena.events.length > 500) arena.events.splice(0, arena.events.length - 500)
    const data = serialize(arena)
    saving = saving
      .then(() =>
        db.query(
          'INSERT INTO colony_world VALUES (1,$1) ON CONFLICT(id) DO UPDATE SET snapshot=EXCLUDED.snapshot',
          [data],
        ),
      )
      .catch((e) => {
        failed = true
        console.error(e)
      })
    return saving
  }
  const hash = (k) => createHash('sha256').update(k).digest('hex')
  const identify = (req) =>
    arena.players.find(
      (p) => p.key === hash(req.headers.cookie?.match(/(?:^|; *)colony=([a-f0-9]{64})/)?.[1] || ''),
    )
  const ws = new WebSocketServer({ noServer: true, maxPayload: 512 })
  const http = createServer(async (req, res) => {
    const send = (data, status = 200) => {
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
      })
      res.end(JSON.stringify(data))
    }
    try {
      const path = req.url.split('?')[0]
      if (!path.startsWith('/api/')) {
        const target = path === '/' ? '/beta.html' : path
        if (!/^\/(?:beta\.html|index\.html|assets\/[a-zA-Z0-9_.-]+\.(?:js|css))$/.test(target))
          return send({}, 404)
        const file = await readFile((env.BETA_DIST || 'dist') + target)
        res.setHeader(
          'Content-Type',
          target.endsWith('.html')
            ? 'text/html; charset=utf-8'
            : target.endsWith('.css')
              ? 'text/css'
              : 'text/javascript',
        )
        res.end(file)
        return
      }
      if (failed) return send({ error: 'Хранилище недоступно. Мир приостановлен.' }, 503)
      if (req.method === 'GET') {
        const p = identify(req)
        if (!p) return send({ error: 'Нужен вход' }, 401)
        if (path.startsWith('/api/observe/')) {
          const id = Number(path.split('/').pop())
          const own = arena.w.tanks.filter((t) => p.slots.some((s) => s.id === t.species))
          const t = id ? own.find((t) => t.id === id) : own[0]
          if (!t) return send({ empty: true })
          const b = t.l.b,
            slot = p.slots.find((s) => s.id === t.species)
          const obs = t.decisionInput ?? t.last
          const f = forward(b, obs, b.lastMemory)
          return send({
            id: t.id,
            version: slot.version,
            sensors: sensorFrame(t, obs, f, !!p.migoDiscovered),
            material: t.material,
            hp: t.hp,
            recovery: repairQuote(stats(t.l.b.s)),
            speed: Math.hypot(t.vx, t.vy),
            tick: arena.w.ticks,
            decision: t.decisionNo ?? 0,
            contact: !!t.hullContact,
            inputs: b.s.wires.map((i) => [signalInfo(i, b.s.kit?.source, !!p.migoDiscovered).label, obs[i]]),
            prior: f.layers[0]?.cell && Array.from(f.layers[0].cell.prev),
            layers: f.layers.map((l) => Array.from(l.y)),
            actions: b.s.outputs.map((k) => [k, t.action[slots.indexOf(k)]]),
          })
        }
        if (path === '/api/me') return send(account(arena, p))
        if (/^\/api\/model\/\d+$/.test(path))
          return send(p.models[Number(path.split('/').pop())] ?? null)
        return send({}, 404)
      }
      if (
        req.method !== 'POST' ||
        req.headers.origin !== origin ||
        req.headers['content-type'] !== 'application/json'
      )
        return send({}, 403)
      let size = 0
      const chunks = []
      for await (const c of req) {
        size += c.length
        if (size > 131072) return send({}, 413)
        chunks.push(c)
      }
      const body = JSON.parse(Buffer.concat(chunks).toString())
      let p = identify(req)
      const cookie = (token) =>
        res.setHeader(
          'Set-Cookie',
          'colony=' +
            token +
            '; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000' +
            (origin.startsWith('https') ? '; Secure' : ''),
        )
      if (path === '/api/logout') {
        cookie('')
        return send({})
      }
      let secret
      if (path === '/api/join') {
        if (p) return send(account(arena, p))
        if (env.INVITE && body.invite !== env.INVITE) throw Error('Проверь приглашение')
        if (
          typeof body.name !== 'string' ||
          !/^[\p{L}\p{N} _-]{2,20}$/u.test(body.name.trim()) ||
          arena.players.some((x) => x.name === body.name.trim())
        )
          throw Error('Выбери уникальное имя от 2 до 20 знаков')
        secret = randomBytes(32).toString('hex')
        p = join(arena, hash(secret), body.name.trim())
        cookie(secret)
      } else if (path === '/api/login') {
        if (!/^[a-f0-9]{64}$/.test(body.secret)) throw Error('Неверный ключ')
        p = arena.players.find((x) => x.key === hash(body.secret))
        if (!p) throw Error('Неверный ключ')
        cookie(body.secret)
      } else {
        if (!p) return send({}, 401)
        if (path === '/api/deploy') deploy(arena, p, body.version, body.count)
        else if (path === '/api/model') publish(p, body)
        else if (path === '/api/tank-repair') recover(arena, p, body.token, body.price)
        else if (path === '/api/recall') recall(arena, p, false, body.version)
        else if (path === '/api/unlock') unlock(p, body.id, body.revision)
        else if (path === '/api/pin') {
          if (body.id !== null && (!byId.has(body.id) || (byId.get(body.id).currency === 'spores' && !p.migoDiscovered)))
            throw Error('Неизвестная цель')
          p.pin = body.id ?? undefined
          p.revision++
        } else if (path === '/api/trial') await certify(p, body.version)
        else return send({}, 404)
      }
      await save()
      if (failed) return send({ error: 'Ошибка сохранения' }, 503)
      return send({ ...account(arena, p), secret })
    } catch (e) {
      send({ error: e.message }, 400)
    }
  })
  http.on('upgrade', (req, socket, head) => {
    const p = identify(req)
    if (!p || req.headers.origin !== origin || req.url !== '/stream') return socket.destroy()
    ws.handleUpgrade(req, socket, head, (c) => {
      c.on('error', () => c.terminate())
      c.player = p
      c.send(JSON.stringify(surveyOf(p).scene(arena)))
      const handle = operatorSocket(c, async ({ driver, msg }) => {
        if (!msg) return release(p, driver)
        const result = control(arena, p, driver, msg)
        if (msg.action === 'launch') await save()
        return result
      })
      c.on('message', (buf) => {
        try {
          const m = JSON.parse(buf.toString())
          handle(m)
        } catch {
          c.close()
        }
      })
    })
  })
  let last = performance.now(),
    acc = 0
  const timer = setInterval(() => {
    const now = performance.now()
    acc += Math.min(250, now - last)
    last = now
    if (failed || !arena.players.length) {
      acc = 0
      return
    }
    while (acc >= 1000 / 60) {
      step(arena)
      acc -= 1000 / 60
      if (arena.w.ticks % 4 === 0) {
        const fog = arena.players.map(p=>{
          const survey=surveyOf(p)
          survey.observe(arena,p)
          return survey.delta()
        })
        const state = ws.clients.size && frame(arena)
        const looks = ws.clients.size && costumes(arena)
        for (const c of ws.clients) {
          if (c.readyState !== 1) continue
          if (c.bufferedAmount >= 65536) {
            c.resync = true
            continue
          }
          if (c.resync) {
            c.send(JSON.stringify(surveyOf(c.player).scene(arena)))
            c.resync = false
          }
          const i = arena.players.indexOf(c.player)
          const view = project(state,fog[i],i,arena.w.side)
          const selected = Object.fromEntries(view.tanks.map(t=>[t[7],looks[t[7]]]))
          const key = JSON.stringify(selected)
          if (key !== c.costumes) view.costumes = selected
          c.costumes = key
          c.send(JSON.stringify(view))
        }
      }
      if (arena.w.ticks % 300 === 0) void save()
    }
  }, 5)
  async function shutdown() {
    clearInterval(timer)
    http.close()
    for (const c of ws.clients) c.terminate()
    await save()
    if (db.end) await db.end()
    else await db.close()
    process.exit(failed ? 1 : 0)
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
  http.listen(port, host, () => console.log('Колония · ' + origin))
}
