import { mentor } from './mentor.mjs'
import { episodes } from './episodes.mjs'
import { analysis } from './analysis.mjs'
import { diagnostics } from './diagnostics.mjs'
import { analysisAccess } from './analysisGrant.mjs'
import { library } from './library.mjs'
import { onboarding, lessonWorker } from './onboarding.mjs'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { setImmediate as yieldToIO } from 'node:timers/promises'
import { statfs, readFile } from 'node:fs/promises'
import os from 'node:os'
import { Worker, isMainThread, workerData } from 'node:worker_threads'
import { WebSocketServer } from 'ws'
import { expeditionReport, simulation } from './simulation.mjs'
import { rooms, guest } from './rooms.mjs'
import { connect, token, hash, password } from './store.mjs'
import { candidate } from '../src/beta/arena.ts'
import { canVisit, worlds } from '../src/beta/worlds.ts'
if (!isMainThread && workerData?.lesson) lessonWorker()
else if (!isMainThread) simulation()
else await serve()

async function serve() {
  const env = process.env,
    port = Number(env.PORT || 4182),
    origin = env.PUBLIC_ORIGIN || 'http://127.0.0.1:' + port
  if (!env.EMERGIA_TEST_DB && !origin.startsWith('https://')) throw Error('HTTPS required')
  const acceptsOrigin = (req) =>
    req.headers.origin === origin ||
    (origin === 'https://emergia.ru' &&
      req.headers.host === 'emergia.online' &&
      req.headers.origin === 'https://emergia.online')
  const db = await connect(),
    { q, tx, event } = db
  let pending = Promise.resolve()
  let sectorSlice = 0
  function serial(f) {
    const r = pending.then(f)
    pending = r.catch(() => {})
    return r
  }
  const settings = (await q('select data from settings where id=1'))[0]?.data || {
    mode: 'closed',
    // Explicit, admin-managed capacity still starts with one active arena.
    limit: env.MAX_ARENAS ? 1 : worlds.length,
  }
  const pool = await rooms(db, settings, serial, uid => course.required(uid))
  const lib = await library(db, pool)
  const course = await onboarding(db, pool, lib, serial, env.EMERGIA_ONBOARDING)
  const archive = await episodes(db, pool, lib)
  const reports = await analysis(db)
  const diagnoses = await diagnostics(db)
  const ai=await mentor(db,serial)
  const rates = new Map()
  function rate(id, max) {
    const v = (rates.get(id) || 0) + 1
    rates.set(id, v)
    if (v > max) throw Error('Слишком много запросов. Повтори через минуту.')
  }
  setInterval(() => rates.clear(), 60000)
  const digest = (req) => hash(req.headers.cookie?.match(/(?:^|; *)emergia=([a-f0-9]{64})/)?.[1] || '')
  const auth = async (sid) =>
    (
      await q(
        'select a.id,a.login from accounts a join sessions s on s.uid=a.id where token=$1 and expires>$2 and blocked<=$2',
        sid,
        Date.now(),
      )
    )[0]
  const admin = (req) =>
    env.ADMIN_TOKEN && hash(req.headers.authorization || '') === hash('Bearer ' + env.ADMIN_TOKEN)
  async function redeemInvite(code, now) {
    if (code) {
      const digest = hash(code)
      const [ticket] = await q(
        'delete from invites where code=$1 and expires>$2 returning arena',
        digest,
        now,
      )
      if (ticket) return ticket
      if (env.INVITE && digest === hash(env.INVITE)) return { arena: null }
    }
    throw Error('Нужно действующее приглашение')
  }
  async function checkSockets() {
    const valid = new Set(
      (
        await q(
          'select token from sessions s join accounts a on s.uid=a.id where expires>$1 and blocked<=$1',
          Date.now(),
        )
      ).map((x) => x.token),
    )
    for (const c of pool.clients) if (!valid.has(c.sid)) c.close(4001)
  }
  setInterval(() => serial(checkSockets), 60000)
  const jobs = new Set()
  let tail = Promise.resolve()
  async function trial(uid, version) {
    if (jobs.has(uid) || jobs.size >= 4) throw Error('Очередь испытаний занята')
    jobs.add(uid)
    try {
      const p = await serial(() => db.load(uid)),
        model = p.models[version]
      if (!Number.isInteger(version) || !model || !candidate(model))
        throw Error('Выбери свою обученную версию')
      if (p.proofs.some((t) => t.version === version && t.scenario === 1)) return null
      const job = tail.then(
        () =>
          new Promise((resolve, reject) => {
            const w = new Worker(new URL(import.meta.url), {
              workerData: { exam: { model, version, tech: p.tech } },
            })
            const timer = setTimeout(() => w.terminate(), 45000)
            w.once('message', resolve)
            w.once('error', reject)
            w.once('exit', () => {
              clearTimeout(timer)
              reject(Error('Проверка прервана'))
            })
          }),
      )
      tail = job.catch(() => {})
      return await job
    } finally {
      jobs.delete(uid)
    }
  }
  const http = createServer(async (req, res) => {
    const send = (data, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(data))
    }
    const path = req.url.split('?')[0],
      post = req.method === 'POST',
      sid = digest(req)
    try {
      if (!path.startsWith('/api/')) {
        const file = path === '/' ? '/beta.html' : path
        if (!/^\/(?:[\w-]+\.html|assets\/[\w.-]+\.(?:js|css)|emergia\.svg|share\.png)$/.test(file))
          return send({}, 404)
        const bytes = await readFile((env.BETA_DIST || 'dist') + file)
        res.setHeader(
          'content-type',
          {
            js: 'text/javascript',
            css: 'text/css',
            html: 'text/html',
            svg: 'image/svg+xml',
            png: 'image/png',
          }[file.split('.').pop()],
        )
        return res.end(bytes)
      }
      if (post && (!acceptsOrigin(req) || !req.headers['content-type']?.startsWith('application/json')))
        return send({}, 403)
      if (!post && req.method !== 'GET') return send({}, 405)
      const ip = env.PUBLIC_ORIGIN ? req.headers['x-real-ip'] : req.socket.remoteAddress
      const op = path.slice(5)
      rate(ip + ':all', 3000)
      // Separate read-only credential. Never send the admin payload, even to the bot.
      if (op === 'monitor') {
        if (post) return send({}, 405)
        const key = env.EMERGIA_MONITOR_TOKEN
        if (!key || hash(req.headers.authorization || '') !== hash('Bearer ' + key))
          return send({}, 403)
        rate(ip + ':monitor', 60)
        if (new URL(req.url, origin).searchParams.has('onboarding'))
          return send(await serial(() => course.report()))
        const disk = await statfs('.')
        const [stats] = await serial(() => q('select count(*)::int as colonies from colonies'))
        return send({
          mode: settings.mode,
          colonies: stats.colonies,
          online: new Set([...pool.clients].map((c) => c.uid)).size,
          queue: pool.waiting.size,
          memory: process.memoryUsage().rss,
          diskFree: disk.bavail * disk.bsize,
          arenas: [...pool.maps.values()].map(({ id, owners, metrics }) => ({
            id, players: owners.filter(Boolean).length, tanks: metrics?.tanks,
            p95: metrics?.p95, p99: metrics?.p99, speed: metrics?.speed,
          })),
        })
      }
      if (['login', 'join', 'bind', 'recover'].includes(op)) rate(ip + op, 12)
      const chunks = []
      const maxBody =
        ['model', 'library', 'analysis', 'diagnostics', 'onboarding'].includes(op) || op.startsWith('mentor') ? 131072 : 4096
      let size = 0
      for await (const buf of req) {
        size += buf.length
        if (size > maxBody) return send({}, 413)
        chunks.push(buf)
      }
      const body = size ? JSON.parse(Buffer.concat(chunks).toString()) : {}
      if (!body || typeof body !== 'object') return send({}, 400)
      const cookie = (v) =>
        res.setHeader(
          'Set-Cookie',
          'emergia=' +
            v +
            '; HttpOnly; SameSite=Lax; Path=/; Max-Age=' +
            (v ? 2592000 : 0) +
            (env.PUBLIC_ORIGIN ? '; Secure' : ''),
        )
      if(post&&op==='mentor-admin'&&admin(req))return send(await ai.admin(body))
      if(post&&op==='mentor'){
        const user=await serial(()=>auth(sid))
        if(!user)return send({},401)
        rate(user.id+(body.action==='manual'?'manual':'mentor'),body.action==='manual'?24:90)
        return send(await ai.handle(user,body))
      }
      let proof
      if (op === 'trial' && post) {
        const a = await serial(() => auth(sid))
        if (!a) return send({}, 401)
        await serial(() => lib.checkActive(a.id, body.version))
        proof = await trial(a.id, body.version)
      }
      await serial(async () => {
        const now = Date.now()
        if (op === 'status') return send({ mode: settings.mode, protocol: 2 })
        if (op === 'admin') {
          if (!admin(req)) return send({}, 403)
          if (!post && new URL(req.url, origin).searchParams.has('onboarding'))
            return send(await course.report())
          if (post && body.action === 'grantAnalysis')
            return send({ analysisAccess: await analysisAccess(q, pool, body) })
          if (post) {
            if (body.action === 'worldAccess') {
              const id = body.worldId
              if (!worlds.some((w) => w.id === id) || typeof body.enabled !== 'boolean')
                throw Error('Проверь мир и состояние выпуска')
              const disabled = new Set(settings.disabledWorlds)
              if (body.enabled) disabled.delete(id)
              else disabled.add(id)
              settings.disabledWorlds = [...disabled]
            }
            if (['closed', 'paused', 'open'].includes(body.mode)) {
              if (body.mode === 'open' && env.ALLOW_PUBLIC !== 'yes')
                throw Error('Сначала пройди приёмку')
              settings.mode = body.mode
            }
            if (
              Number.isInteger(body.limit) &&
              body.limit >= 1 &&
              body.limit <= Number(env.MAX_ARENAS || worlds.length)
            ) {
              settings.limit = body.limit
              await pool.catalog.expand()
            }
            if (body.block) {
              await q('update accounts set blocked=$1 where id=$2', now + 3600000, body.block)
              await checkSockets()
            }
            if (body.invite) {
              if (settings.mode !== 'closed') return send({}, 404)
              const code = token()
              await q('insert into invites values($1,null,$2)', hash(code), now + 86400000)
              return send({ link: origin + '/#invite=' + code })
            }
            await q(
              'insert into settings values(1,$1) on conflict(id) do update set data=excluded.data',
              JSON.stringify(settings),
            )
            if (body.action === 'worldAccess') await pool.catalog.offer()
          }
          const disk = await statfs('.')
          const cohorts = await q(
            `with firsts as (
select a.id,a.created,min(at) filter(where kind='delivery') delivery,min(at) filter(where kind='unlock') research,
bool_or(kind='monitor') monitor,bool_or(kind='demo') demo,bool_or(kind='model') published,
bool_or(kind='join' and data->>'mobile'='true') mobile,
bool_or(at-created>=86400000 and at-created<172800000 and kind='return') d1,
bool_or(at-created>=604800000 and at-created<691200000 and kind='return') d7
from accounts a left join events e on e.uid=a.id group by a.id,a.created)
select mobile,count(*) players,count(delivery) delivered,round(avg(delivery-created)/1000) delivery_sec,
count(research) researched,round(avg(research-created)/1000) research_sec,count(*) filter(where monitor) monitored,
count(*) filter(where demo) trained,count(*) filter(where published) published,
count(*) filter(where created<=$1-172800000::bigint) eligible1,count(*) filter(where d1 and created<=$1-172800000::bigint) returned1,
count(*) filter(where created<=$1-691200000::bigint) eligible7,count(*) filter(where d7 and created<=$1-691200000::bigint) returned7
from firsts group by mobile`,
            now,
          )
          return send({
            cohorts,
            analysisAccess: await analysisAccess(q, pool),
            diskFree: disk.bavail * disk.bsize,
            settings,
            online: new Set([...pool.clients].map((c) => c.uid)).size,
            queue: pool.waiting.size,
            arenas: [...pool.maps.values()].map((r) => ({
              id: r.id,
              players: r.owners.filter(Boolean).length,
              ...r.metrics,
            })),
            memory: process.memoryUsage().rss,
            free: os.freemem(),
            load: os.loadavg(),
            events: await q('select kind,count(*) n from events group by kind'),
            users: await q(
              "select uid,name,c.data->>'total' total,jsonb_array_length(r.data) tech from colonies c join research r using(uid) order by name limit 100",
            ),
          })
        }
        if (post && op === 'visit') {
          rate(ip + op, 30)
          await event(null, body.mobile ? 'visitMobile' : 'visitDesktop')
          return send({})
        }
        const user = await auth(sid)
        if (op === 'onboarding') {
          if (!user) return send({}, 401)
          rate(user.id + ':course', 300)
          if (post && body.op === 'train') rate(user.id + ':demo', 20)
          // A burst of visible sectors can otherwise starve live WebSocket frames.
          if (body.op === 'tick' && performance.now() - sectorSlice >= 8) {
            await yieldToIO()
            sectorSlice = performance.now()
          }
          return send(await course.handle(user.id, post ? body : null))
        }
        if (user && post && (['unlock','deploy','world','tank-repair'].includes(op) ||
            (op === 'library' && ['unpublish','meta','family','merge'].includes(body.action))) &&
            await course.required(user.id))
          throw Error('Сначала заверши знакомство в учебном секторе')
        if (op === 'diagnostics') {
          if (!post) return send({}, 405)
          if (!user) return send({}, 401)
          rate(user.id + ':diagnostics', 90)
          return send(await diagnoses(user.id, body))
        }
        if (op === 'analysis') {
          if (!post) return send({}, 405)
          if (!user) return send({}, 401)
          const part = body.action === 'part'
          rate(user.id + (part ? 'analysisPart' : 'analysis'), part ? 450 : 90)
          return send(await reports(user.id, body))
        }
        if (op === 'episodes') {
          if (!user) return send({}, 401)
          const m = post ? body : { action: 'list' }
          rate(
            user.id + 'episode' + (m.action === 'save' ? 'Save' : 'Read'),
            m.action === 'save' ? 10 : 150,
          )
          return send(await archive(user.id, m))
        }
        if (op === 'library') {
          if (!user) return send({}, 401)
          if (post) rate(user.id + 'library', 90)
          return send(await lib.command(user.id, post ? body : { action: 'list' }))
        }
        let uid = user?.id,
          login = user?.login,
          code,
          baseRelocated,
          target
        if (!post) {
          if (!uid) return send({ error: 'Войди в колонию' }, 401)
          if (op === 'worlds') return send(await pool.catalog.list(uid))
          if (op === 'charts' || op.startsWith('charts/')) {
            rate(uid + ':charts', 30)
            if (op === 'charts') return send(await pool.charts(uid))
            const chart = await pool.lessonChart(uid, decodeURIComponent(op.slice(7)))
            return chart ? send(chart) : send({ error: 'Нет разведанной карты этой колонии' }, 404)
          }
          if (op === 'sessions')
            return send(
              await q(
                'select started,token=$1 as current from sessions where uid=$2 and expires>$3',
                sid,
                uid,
                now,
              ),
            )
          if (op === 'history/report') {
            rate(uid + 'report', 30)
            const live = await pool.liveReport(uid)
            const report = live ?? expeditionReport(await db.load(uid))
            const events = await q(
              `select at,kind,data from events where uid=$1 and kind in
              ('deploy','recall','expired','marker','model','delivery','unlock','tank_death',
               'tank_recovery','operator_launch','operator_death','spore_delivery') order by at desc limit 60`,
              uid,
            )
            return send({ ...report, events, versionNumbers: await lib.versionNumbers(uid) })
          }
          if (op === 'history')
            return send(
              await q('select at,kind,data from events where uid=$1 order by at desc limit 60', uid),
            )
          if (/^model\/\d+$/.test(op))
            return send((await db.load(uid)).models[Number(op.slice(6))] ?? null)
          if (/^observe\/\d+$/.test(op)) {
            const id = Number(op.slice(8))
            const cursor = new URL(req.url, origin).searchParams.get('trace')
            const target = cursor && /^\d{1,15}$/.test(cursor) ? { id, since: Number(cursor) } : id
            return send(
              (await pool.active.get(uid)?.call('observe', uid, target)) || {
                empty: true,
              },
            )
          }
          if (op !== 'me') return send({}, 404)
        } else if (op === 'join' && !uid) {
          const name = String(body.name || '').trim()
          if (!/^[\p{L}\p{N} _-]{2,20}$/u.test(name)) throw Error('Выбери имя от 2 до 20 знаков')
          if (settings.mode === 'paused') throw Error('Приём новых игроков приостановлен')
          uid = randomUUID()
          const secret = await tx(async () => {
            // Public signup ignores even valid legacy codes. Only private
            // sessions may look up or consume a ticket.
            if (settings.mode !== 'open')
              target = (await redeemInvite(String(body.invite || ''), now)).arena
            if (target) pool.catalog.get(target)
            await q('insert into accounts(id,created) values($1,$2)', uid, now)
            await db.save(guest(uid, name))
            await event(uid, 'join', { mobile: !!body.mobile })
            return db.session(uid)
          })
          cookie(secret)
        } else if (op === 'login' || op === 'bind' || op === 'recover') {
          login = String(body.login || '')
            .trim()
            .toLowerCase()
          if (!/^[a-z0-9_-]{3,30}$/.test(login)) throw Error('Логин от 3 до 30 символов латиницей')
          rate('auth:' + login, 10)
          if (op === 'bind') {
            if (!uid || user.login) throw Error('Нужна гостевая колония')
            code = token()
            const pass = await password(body.password)
            cookie(
              await tx(async () => {
                await q(
                  'update accounts set pass=$1,recovery=$2,login=$3 where id=$4',
                  pass,
                  hash(code),
                  login,
                  uid,
                )
                await q('delete from sessions where uid=$1', uid)
                return db.session(uid)
              }),
            )
          } else {
            const [a] = await q('select * from accounts where login=$1 and blocked<=$2', login, now)
            if (op === 'recover') {
              if (!a || hash(String(body.code)) !== a.recovery) throw Error('Неверные данные')
              code = token()
              const pass = await password(body.password)
              cookie(
                await tx(async () => {
                  await q('update accounts set pass=$1,recovery=$2 where id=$3', pass, hash(code), a.id)
                  await q('delete from sessions where uid=$1', a.id)
                  return db.session(a.id)
                }),
              )
            } else {
              if (!(await password(body.password, a?.pass)) || !a) throw Error('Неверные данные')
              cookie(await tx(() => db.session(a.id)))
            }
            uid = a.id
          }
          await checkSockets()
        } else {
          if (!uid) return send({ error: 'Войди в колонию' }, 401)
          if (op === 'revoke') {
            await q('delete from sessions where uid=$1 and token<>$2', uid, sid)
            await checkSockets()
            return send({})
          }
          if (op === 'logout' || op === 'logoutAll' || op === 'remove') {
            if (op === 'remove') {
              if (
                body.confirm !== 'УДАЛИТЬ' ||
                (login &&
                  !(await password(
                    body.password,
                    (await q('select pass from accounts where id=$1', uid))[0].pass,
                  )))
              )
                throw Error('Проверь подтверждение')
              await pool.recallAll(uid)
              await tx(async () => {
                await q('delete from events where uid=$1', uid)
                await q('delete from accounts where id=$1', uid)
              })
            } else if (op === 'logoutAll') await q('delete from sessions where uid=$1', uid)
            else await q('delete from sessions where token=$1', sid)
            cookie('')
            await checkSockets()
            return send({})
          }
          if (op === 'event') {
            if (['monitor', 'lesson', 'skip', 'demo', 'clientError', 'return'].includes(body.kind)) {
              rate(uid + body.kind, 15)
              await event(uid, body.kind)
            }
            return send({})
          }
          if (op === 'invite') {
            if (settings.mode !== 'closed') return send({}, 404)
            rate(uid + 'invite', 6)
            const arena = pool.active.get(uid)
            if (!arena) throw Error('Сначала запусти экспедицию')
            const ticket = token()
            await q('insert into invites values($1,$2,$3)', hash(ticket), arena.id, now + 3600000)
            return send({ link: origin + '/#invite=' + ticket })
          }
          if (op === 'favorite') {
            rate(uid + 'writes', 80)
            return send(await pool.catalog.favorite(uid, body))
          }
          if (op === 'cancel-queue') {
            rate(uid + 'writes', 80)
            if (pool.active.has(uid) && !pool.waiting.has(uid)) throw Error('Рой уже отправлен. Обнови данные')
            await pool.catalog.cancel(uid)
            await pool.catalog.offer()
          } else if (op === 'accept' || (op === 'join' && body.invite)) {
            // Old tabs may still call accept on login. Return the existing
            // profile without changing worlds in an open beta.
            if (settings.mode === 'closed')
              target = (await redeemInvite(String(body.invite || ''), now)).arena
          } else if (op !== 'join' && (op !== 'trial' || proof)) {
            rate(uid + 'writes', 80)
            if (op === 'model') rate(uid + 'models', 12)
            if (!['deploy', 'focus', 'recall', 'tank-repair', 'trial', 'model', 'pin', 'unlock', 'world'].includes(op))
              return send({}, 404)
            const id = req.headers['idempotency-key']
            if (id && !/^[a-zA-Z0-9_-]{8,80}$/.test(id)) throw Error('Неверный идентификатор')
            if (op === 'model') await lib.canPublish(uid)
            if (op === 'deploy') await lib.checkActive(uid, body.version)
            const result = await pool.command(uid, op, proof || body, id)
            baseRelocated = result?.baseRelocated
            if (op === 'model') await lib.migrate(uid)
            if (op === 'trial' && proof)
              await q(
                'insert into version_evaluations select uid,node,$3,$4 from publications where uid=$1 and version=$2 on conflict(node,scenario) do update set result=excluded.result',
                uid,
                proof.version,
                proof.scenario,
                JSON.stringify(proof),
              )
          }
        }
        const profile = await pool.info(uid)
        const invitation = pool.catalog.destination(target)
        if (invitation) invitation.locked = !canVisit(profile, invitation.worldId)
        send({ ...profile, login, code, target, invitation, baseRelocated, onboarding: await course.required(uid), versionNumbers: await lib.versionNumbers(uid) })
      })
    } catch (e) {
      if (!res.headersSent)
        send(
          {
            error:
              e.code === '23505'
                ? 'Имя уже занято'
                : e.code
                  ? 'Ошибка операции'
                  : e.message.slice(0, 160),
          },
          path === '/api/analysis' && Number.isInteger(e.status) ? e.status : 400,
        )
    }
  })
  const ws = new WebSocketServer({ noServer: true, maxPayload: 512 })
  http.on('upgrade', (req, socket, head) =>
    serial(async () => {
      const sid = digest(req),
        u = await auth(sid)
      if (
        !u ||
        !acceptsOrigin(req) ||
        req.url !== '/stream' ||
        [...pool.clients].filter((c) => c.uid === u.id).length >= 6
      )
        return socket.destroy()
      ws.handleUpgrade(req, socket, head, (c) => {
        c.sid = sid
        pool.attach(c, u.id)
      })
    }).catch(() => socket.destroy()),
  )
  async function stop() {
    http.close()
    for (const c of pool.clients) c.terminate()
    await serial(() => pool.stop())
    await db.close()
    process.exit(0)
  }
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  http.listen(port, '127.0.0.1', () => console.log('Emergia ready', origin))
}
