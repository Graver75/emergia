import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
const times = [0, 30, 60, 120, 180, 420, 1020]
let seed = 47
const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
function avg(a) {
  return a.reduce((n, x) => n + x, 0) / a.length
}
function ci(a) {
  const d = Array.from({ length: 5000 }, () =>
    avg(a.map(() => a[Math.floor(random() * a.length)])),
  ).sort((a, b) => a - b)
  return { mean: avg(a), lower: d[125], upper: d[4874] }
}
const rows = []
for (const file of ['learning', 'free']) {
  const records = readFileSync('tests/performance/' + file + '.jsonl', 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((x) => JSON.parse(x))
  for (const task of ['material', 'marker']) {
    const results = {}
    const marker = task === 'marker'
    const target = file === 'free' ? (marker ? 400 : 2) : marker ? 220 : 30
    const success = (v) => (marker ? v <= target : v >= target)
    const methods = ['random', 'PPO', 'demo', 'combined']
    const series = {}
    for (const method of methods) {
      const set = records
        .filter((x) => x.method === method && x.task === task)
        .sort((a, b) => a.seed - b.seed)
      assert.equal(set.length, 20)
      set.forEach((v, i) => assert.equal(v.seed, i + 1))
      const data = set.map((r) => r.scores.map((s) => s.metric ?? s))
      const first = data.map((v) => v.findIndex(success))
      series[method] = { data, first }
      results[method] = {
        mean: times.map((_, i) => avg(data.map((a) => a[i]))),
        solved: times.map((_, i) => data.filter((a) => success(a[i])).length),
        attained: first.filter((i) => i >= 0).length,
        secondsAtFirstCheckCapped: avg(first.map((i) => times[i] ?? 1020)),
        meanRuntimeMs: avg(set.map((r) => r.millis.at(-1))),
        alive:
          file === 'free' ? times.map((_, i) => set.filter((r) => r.scores[i].alive).length) : undefined,
      }
    }
    const paired = (f) => ci(series.PPO.data.map((a, j) => f(a, series.combined.data[j], j)))
    rows.push({
      file,
      task,
      target,
      times,
      results,
      improvementAt120: paired((a, b) => (marker ? -1 : 1) * (b[3] - a[3])),
      improvementAt1020: paired((a, b) => (marker ? -1 : 1) * (b[6] - a[6])),
      secondsSavedCapped: paired(
        (a, b, j) => (times[series.PPO.first[j]] ?? 1020) - (times[series.combined.first[j]] ?? 1020),
      ),
    })
  }
}
writeFileSync(
  'tests/performance/learning-summary.json',
  JSON.stringify(rows, (k, v) => (typeof v === 'number' ? +v.toFixed(3) : v), 2),
)
for (const row of rows)
  console.log(
    row.file,
    row.task,
    JSON.stringify([row.improvementAt120, row.improvementAt1020, row.secondsSavedCapped]),
    row.results.PPO.attained,
    row.results.combined.attained,
  )
