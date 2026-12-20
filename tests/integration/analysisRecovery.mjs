import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { build } from 'esbuild'
const scripts = new Map(
  await Promise.all(
    ['src/analysis/controller.js', 'src/beta/policy.ts', 'src/analysis/worker.js'].map(async (entry) => {
      const result = await build({
        entryPoints: [entry],
        write: false,
        loader: { '.css': 'empty' },
        bundle: true,
        format: 'esm',
        platform: 'browser',
      })
      return ['/' + entry, result.outputFiles[0].contents]
    }),
  ),
)
const server = createServer((req, res) => {
  if (req.url === '/analysis-fixture') {
    res.writeHead(200, { 'Content-Type': 'text/html' })
    res.end('<!doctype html><meta charset=utf-8>')
  } else if (scripts.has(req.url)) {
    res.writeHead(200, { 'Content-Type': 'text/javascript' })
    res.end(scripts.get(req.url))
  } else {
    res.writeHead(404)
    res.end()
  }
})
let browser
try {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const url = 'http://127.0.0.1:' + server.address().port + '/analysis-fixture'
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined })
  const errors = []
  async function tab(context, quota = false) {
    const page = await context.newPage()
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.error(e.message)
    })
    await page.addInitScript((disableWrites) => {
      window.spawned = 0
      window.Worker = class extends Worker {
        constructor(...args) {
          super(...args)
          window.spawned++
        }
      }
      if (disableWrites) {
        const put = IDBObjectStore.prototype.put
        IDBObjectStore.prototype.put = function (...args) {
          const req = put.apply(this, args)
          if (this.transaction.db.name === 'emergia-neuron-analysis' && this.name === 'jobs')
            this.transaction.abort()
          return req
        }
      }
    }, quota)
    return page
  }
  async function init(page, goal, mode = 'standard') {
    await page.goto(url)
    return page.evaluate(
      async (opts) => {
        const [api, { starter }] = await Promise.all([
          import('/src/analysis/controller.js'),
          import('/src/beta/policy.ts'),
        ])
        window.api = api
        window.job = await api.prepare({ model: starter, online: false }, opts)
        return job.status
      },
      { goal, mode },
    )
  }
  const start = (p) =>
    p.evaluate(() => {
      window.finished = api.run(job)
    })
  const finish = (p) =>
    p.evaluate(async () => {
      await Promise.race([
        window.finished,
        new Promise((_, fail) =>
          setTimeout(
            () => fail(Error(JSON.stringify([job.status, job.stage, job.done, job.total, spawned]))),
            15000,
          ),
        ),
      ])
      const { effects, rows, valid, skipped, pairs } = job.report
      return {
        measurements: { effects, rows, valid, skipped, pairs },
        id: job.id,
        status: job.status,
        workers: spawned,
        storageError: job.storageError,
      }
    })
  const context = await browser.newContext()
  const [a, b] = await Promise.all([tab(context), tab(context)])
  await Promise.all([init(a, 'home'), init(b, 'home')])
  console.log('Both tabs prepared')
  await start(a)
  await a.waitForFunction(() => job.status === 'running')
  await start(b)
  await b.waitForFunction(() => !!job.waiter)
  console.log('Second tab waiting')
  const [first, other] = await Promise.all([finish(a), finish(b)])
  assert.equal(first.status, 'done')
  assert.equal(other.status, 'done')
  assert.equal(first.workers, 1)
  assert.equal(other.workers, 0)
  assert.equal(first.id, other.id)
  assert.deepEqual(first.measurements, other.measurements)
  console.log('Concurrent tabs shared one calculation')
  await init(a, 'collect')
  await start(a)
  await a.waitForFunction(() => job.done > 0 && job.status === 'running')
  await a.evaluate(() => api.pause(job))
  const paused = await finish(a)
  assert.equal(paused.status, 'paused')
  assert.equal(await init(a, 'collect'), 'paused')
  const fresh = await tab(await browser.newContext())
  await init(fresh, 'collect')
  await Promise.all([start(a), start(fresh)])
  const [resumed, clean] = await Promise.all([finish(a), finish(fresh)])
  assert.equal(resumed.status, 'done')
  assert.equal(resumed.id, paused.id)
  assert.deepEqual(resumed.measurements, clean.measurements)
  console.log('Resumed measurements exactly match uninterrupted run')
  const full = await tab(await browser.newContext(), true)
  await init(full, 'collect', 'express')
  await start(full)
  const limited = await finish(full)
  assert.equal(limited.status, 'done')
  assert.equal(limited.storageError, true)
  assert.ok(limited.measurements.effects.length)
  console.log('Storage write failure did not lose in-memory report')
  let attempted = 0
  await full.route('**/api/me', (r) => r.fulfill({ json: { uid: 'different' } }))
  await full.route('**/api/analysis', (r) => {
    attempted++
    return r.abort()
  })
  const failure = await full.evaluate(async () => {
    const candidate = {
      ...job,
      node: 'version',
      source: { uid: 'original' },
      report: { ...job.report, node: 'version' },
    }
    await api.upload(candidate)
    return candidate.syncError
  })
  assert.equal(attempted, 0)
  assert.match(failure, /Профиль сменился/)
  assert.deepEqual(errors, [])
  console.log('No upload after account change')
} finally {
  await browser?.close()
  server.close()
}
