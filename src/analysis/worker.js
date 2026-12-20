import { series, replay } from './series'
let stop = false
onmessage = ({ data }) => {
  if (data.op === 'pause') {
    stop = true
    return
  }
  const { job } = data
  let last = 0,
    n = job.report?.rows.length || 0,
    m = job.report?.effects.length || 0,
    current
  const flush = () => {
    if (!current) return
    const { stage, done, report } = current
    const { rows, effects, valid, skipped } = report
    postMessage({ stage, done, rows: rows.slice(n), effects: effects.slice(m), valid, skipped })
    n = rows.length
    m = effects.length
    last = performance.now()
  }
  const notify = (stage, done, report) => {
    current = { stage, done, report }
    if (performance.now() - last > 250) flush()
  }
  const it = data.op === 'replay' ? replay(job, data.key, data.scenario) : series(job, notify)
  function advance() {
    try {
      if (stop) {
        flush()
        postMessage({ paused: true })
        return
      }
      const until = performance.now() + 12
      do {
        const res = it.next()
        if (res.done) {
          if (data.op === 'replay') postMessage({ pair: res.value })
          else {
            flush()
            postMessage({ finished: res.value.finished, pairs: res.value.pairs })
          }
          return
        }
      } while (performance.now() < until)
      setTimeout(advance, 0)
    } catch (e) {
      postMessage({ error: e.message || 'Ошибка эксперимента' })
    }
  }
  advance()
}
