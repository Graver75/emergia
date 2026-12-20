import { series, replay } from './series'
let stop = false
onmessage = ({ data }) => {
  if (data.op === 'pause') {
    stop = true
    return
  }
  const { job } = data
  let sequence = 0
  const send = (payload) => postMessage({ ...payload, id: job.id, sequence: ++sequence })
  let last = 0,
    n = job.report?.rows.length || 0,
    m = job.report?.effects.length || 0,
    current
  const flush = () => {
    if (!current) return
    const { stage, done, report } = current
    const { rows, effects, valid, skipped } = report
    send({ stage, done, rows: rows.slice(n), effects: effects.slice(m), valid, skipped })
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
        send({ paused: true })
        return
      }
      const until = performance.now() + 12
      do {
        const res = it.next()
        if (res.done) {
          if (data.op === 'replay') send({ pair: res.value })
          else {
            flush()
            send({ finished: res.value.finished, pairs: res.value.pairs })
          }
          return
        }
      } while (performance.now() < until)
      setTimeout(advance, 0)
    } catch (e) {
      send({ error: e.message || 'Ошибка эксперимента' })
    }
  }
  advance()
}
