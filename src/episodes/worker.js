import { simulation, trial } from './replay'
let clip, settings, sim, model, control, timer, paused
function compare() {
  const before = trial(clip, settings)
  postMessage({ stage: 'pair' })
  const after = trial(clip, settings, model)
  postMessage({
    stage: 'result',
    before,
    after,
    model,
    items: sim?.examples,
    count: sim?.examples.length || 0,
  })
}
function finish() {
  clearInterval(timer)
  timer = null
  postMessage({ stage: 'learn', done: 0 })
  model = sim.train(settings, (done) => postMessage({ stage: 'learn', done }))
  compare()
}
function run(fn) {
  try {
    fn()
  } catch (e) {
    clearInterval(timer)
    postMessage({ stage: 'error', message: e.message })
  }
}
onmessage = ({ data: m }) =>
  run(() => {
    if (m.op === 'keys') {
      control = m.control
      return
    }
    if (m.op === 'pause') {
      paused = !paused
      return
    }
    if (m.op === 'finish') {
      if (timer) finish()
      return
    }
    clearInterval(timer)
    clip = m.clip
    settings = m.settings
    model = m.model
    if (m.op === 'compare') return compare()
    sim = simulation(clip, settings.start, model, settings.only)
    paused = true
    control = { fx: 0, fy: 0 }
    postMessage({ stage: 'ready' })
    timer = setInterval(
      () =>
        run(() => {
          if (paused) return
          for (let n = 0; n < 3; n++) {
            const s = sim.next(control)
            if (!s || s.k >= settings.end || !s.alive) return finish()
            if (n === 2) postMessage({ stage: 'show', frame: sim.view(s), count: sim.examples.length })
          }
        }),
      50,
    )
  })
