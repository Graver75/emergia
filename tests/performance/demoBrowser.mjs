import { launch } from '../integration/launch.mjs'
import { writeFile } from 'node:fs/promises'
const { browser, url, close } = await launch()
const session = await browser.newBrowserCDPSession()
async function cpu() {
  const { processInfo } = await session.send('SystemInfo.getProcessInfo')
  return processInfo.reduce((s, p) => s + p.cpuTime, 0)
}
const reports = []
try {
  for (const [count, mobile] of [
    [4, false],
    [12, false],
    [50, false],
    [100, false],
    [12, true],
  ]) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 800 },
      isMobile: mobile,
      hasTouch: mobile,
    })
    if (mobile) {
      const cdp = await page.context().newCDPSession(page)
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 })
    }
    page.on('pageerror', console.error)
    await page.goto(url)
    await page.locator('#toggle:enabled').waitFor({ timeout: 15000 })
    await page.evaluate((n) => {
      const ingest = window.arena.ingest
      window.arena.ingest = (s) => {
        window.current = s
        const d = s.species[0].demo
        if (d.cost && window.lastLesson !== d.version) {
          window.lastLesson = d.version
          window.lessons.push(d.cost)
        }
        if (
          window.sent &&
          s.telemetry?.actions.some((a) => a.key === 'fx' && a.value === window.direction)
        ) {
          window.delays.push(performance.now() - window.sent)
          window.sent = 0
        }
        if (s.updates > window.lastPPO) {
          window.times.push(s.updateMs)
          window.lastPPO = s.updates
        }
        ingest(s)
      }
      window.times = []
      window.delays = []
      window.lessons = []
      window.direction = 1
      window.lastPPO = 0
      window.frames = 0
      function frame() {
        window.frames++
        requestAnimationFrame(frame)
      }
      requestAnimationFrame(frame)
      const send = window.worldSend
      if (n !== 12) {
        for (let i = 0; i < 3; i++) {
          const value = Math.max(0, Math.min(20, n - i * 20))
          send({ op: 'cap', index: i, value })
          send({ op: 'quota', index: i, value })
        }
        for (let i = 60; i < n; i += 20)
          send({ op: 'reference', action: 'release', id: 'material-hunter' })
        for (let i = 3; i < Math.ceil(n / 20); i++)
          send({ op: 'quota', index: i, value: Math.min(20, n - 20 * i) })
      }
      send({ op: 'start' })
    }, count)
    await page.waitForFunction((n) => window.current?.tanks.length === n, count, { timeout: 10000 })
    await page.evaluate(() => {
      const id = window.current.tanks[0].id
      window.worldSend({ op: 'lesson', immortal: true })
      window.worldSend({ op: 'teach', id, on: true })
      setInterval(() => {
        window.direction *= -1
        window.sent = performance.now()
        window.worldSend({ op: 'control', control: { fx: window.direction, fy: 0 } })
      }, 350)
    })
    await page.waitForTimeout(1000)
    const reader = () =>
      page.evaluate(() => ({
        now: performance.now(),
        frames: window.frames,
        ticks: window.current.ticks,
        updates: window.current.updates,
        times: window.times,
        delays: window.delays,
        lessons: window.lessons,
        heap: performance.memory.usedJSHeapSize,
      }))
    const start = await reader(),
      initial = await cpu()
    await page.waitForTimeout(18000)
    const end = await reader(),
      final = await cpu(),
      sec = (end.now - start.now) / 1000
    const row = {
      count,
      latencyP95ms: end.delays.sort((a, b) => a - b)[Math.floor(end.delays.length * 0.95)],
      learnMs: end.lessons.reduce((s, x) => s + x.learn, 0) / end.lessons.length,
      syncMs: end.lessons.reduce((s, x) => s + x.sync, 0) / end.lessons.length,
      mobile,
      seconds: +sec.toFixed(1),
      fps: +((end.frames - start.frames) / sec).toFixed(1),
      stepsSec: +((end.ticks - start.ticks) / sec).toFixed(1),
      updates: end.updates - start.updates,
      meanSampledUpdateMs: end.times.length
        ? +(end.times.reduce((s, v) => s + v, 0) / end.times.length).toFixed(2)
        : null,
      mainHeapMiB: +(end.heap / 1048576).toFixed(1),
      cpuCores: +((final - initial) / sec).toFixed(2),
    }
    reports.push(row)
    console.log(JSON.stringify(row))
    await page.close()
    await writeFile(
      'tests/performance/demoBrowser.json',
      JSON.stringify({ browser: browser.version(), reports }, null, 2),
    )
  }
} finally {
  await close()
}
