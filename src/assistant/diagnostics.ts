import { hasMaterial, isBase } from '../analysis/probes'
import type { Goal, Rule } from '../analysis/goals'

// The only values leaving the page are measurements and an editable description of the scene.
type Datum = Record<string, any>
function label(value: unknown, length = 200) {
  return typeof value === 'string' ? value.trim().slice(0, length) : ''
}
const compactGoal = (goal?: Goal) => ({
  mode: goal?.mode ?? 'all',
  rules: (goal?.rules ?? []).map(({ kind, target, required, seconds }: Rule) => ({
    kind,
    target,
    required,
    seconds,
  })),
})
export function compactReport(ctx: Datum) {
  const { report: r, frame } = ctx
  const goal = r.goal ?? ctx.goal
  return {
    format: 1,
    title: label(r.title || ctx.title),
    summary: label(r.summary, 1000),
    source: label(r.source, 80),
    decision: r.decision ?? frame?.decisionCopy?.decision,
    tick: r.tick ?? frame?.decisionCopy?.tick,
    version: r.version ?? ctx.version,
    goal: compactGoal(goal),
    findings: r.findings.slice(0, 60).map((f: Datum) => ({
      id: label(f.id, 100),
      title: label(f.title),
      text: label(f.text, 800),
      level: f.level,
      severity: f.severity,
      evidence: f.evidence.slice(0, 10).map((v: string) => label(v, 280)),
      next: label(f.next, 400),
    })),
  }
}

async function request<T>(body: Datum): Promise<T> {
  const response = await fetch('/api/diagnostics', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await response.json()
  if (!response.ok || data?.error) throw Error(data.error || 'Отчёт недоступен')
  return data
}
type Metadata = { id: string; created: number }
export function saveDiagnosticReport(ctx: Datum) {
  return request<Metadata>({ action: 'save', report: compactReport(ctx), owner: ctx.uid })
}
export function listDiagnosticReports() {
  return request<(Metadata & { title: string; decision?: number; version?: string | number })[]>({
    action: 'list',
  })
}
export function readDiagnosticReport(id: string) {
  return request<ReturnType<typeof compactReport>>({ action: 'read', id })
}
export function deleteDiagnosticReport(id: string) {
  return request<{ id: string }>({ action: 'delete', id })
}

// Use only the selected unit's decisions. Drop spatial coordinates and all
// sensor arrays before supplying grouped data to the assistant.
export function similarDecisions(frame: Datum) {
  const trace = frame?.decisionCopy?.telemetry
  const history: Datum[] = trace?.history ?? []
  const active = trace?.current
  if (!active || !history.length) return undefined
  const seen = new Set<number>()
  const rows = history
    .filter((s) => {
      if (s.tick > active.tick || seen.has(s.tick)) return false
      seen.add(s.tick)
      return true
    })
    .sort((a, b) => a.tick - b.tick)
  if (!rows.length) return undefined
  // Compare *other* decisions with similar cargo, module availability and
  // sensor readings. A frame repeated by the renderer is not a second example.
  const similar = rows.filter((s) => {
    if (
      s.tick === active.tick ||
      Math.abs(s.material - active.material) > 1 ||
      s.spores !== active.spores ||
      Boolean(s.boostTicks) !== Boolean(active.boostTicks) ||
      s.inputs.length !== active.inputs.length
    )
      return false
    return s.inputs.every((v: number, i: number) => Math.abs(v - active.inputs[i]) <= 0.2)
  })
  const weak = (s: Datum) => Math.hypot(s.fx, s.fy) < 0.1
  const sample = (s?: Datum) =>
    s && {
      decision: s.decision,
      tick: s.tick,
      thrust: Math.hypot(s.fx, s.fy),
    }
  return {
    seen: rows.length,
    matches: similar.length,
    weak: similar.filter(weak).length,
    start: rows[0].tick,
    end: rows[rows.length - 1].tick,
    gaps: !!trace.gap || rows.some((s, i) => i > 0 && rows[i - 1].decision + 1 !== s.decision),
    same: sample(similar.find((s) => weak(s) === weak(active))),
    different: sample(similar.find((s) => weak(s) !== weak(active))),
  }
}

const initialKeys = [
  'material',
  'spores',
  'hp',
  'angle',
  'vx',
  'vy',
  'boostTicks',
  'drillHeat',
  'gunHeat',
  'drillLocked',
  'gunLocked',
  'gunCooldown',
]
export function diagnosticRef(ctx: Datum, id: string) {
  const report = compactReport(ctx)
  const frame = ctx.frame
  const source = frame?.decisionCopy?.telemetry?.current
  const initial = { ...source, ...ctx.lesson?.initial }
  const fields = Object.fromEntries(
    initialKeys.filter((k) => initial[k] != null).map((k) => [k, initial[k]]),
  )
  const layout = ctx.lesson?.layout?.map(({ kind, x, y, size, vertical }: Datum) => ({
    kind,
    x,
    y,
    size,
    vertical,
  }))
  const net = frame?.decisionCopy?.net
  const spec = net?.s
  const available: string[] = []
  if (spec) {
    if (hasMaterial(net)) available.push('material')
    if (isBase(net)) available.push('base')
    if (available.length === 2) available.push('both')
    if (spec.wires.includes(124)) available.push('boost')
    if (spec.activations?.[0] === 'gru') available.push('memory')
  }
  return {
    type: 'diagnostic',
    id,
    label: label(
      'Разбор · ' +
        (ctx.title || report.title) +
        (report.decision == null ? '' : ' · №' + report.decision),
    ),
    diagnostic: {
      report: { ...report, findings: report.findings.slice(0, 12) },
      history: similarDecisions(frame),
      wires: Array.from(spec?.wires ?? []),
      ...(spec?.routes?.length ? {routes:spec.routes}:{}),
      hidden: Array.from(spec?.hidden ?? []),
      outputs: Array.from(spec?.outputs ?? []),
      available,
      lesson: {
        initial: fields,
        ...(layout?.length ? { layout } : {}),
        ...(ctx.lesson?.goal ? { goal: compactGoal(ctx.lesson.goal) } : {}),
      },
    },
  }
}

export async function resolveProbes(task: Datum, contexts: Map<string, Datum>) {
  const results = []
  for (const { name, args, report } of task.reports ?? []) {
    if (name !== 'probeDecision' || !report.pending) continue
    const ctx = contexts.get(task.refs[args.ref]?.id)
    if (!ctx?.probe) {
      results.push(null)
      continue
    }
    const { ref, ...options } = args
    const key = JSON.stringify(options, Object.keys(options).sort())
    const cache = (ctx.probes ??= new Map())
    try {
      if (!cache.has(key)) {
        const { before, after, label: title } = await ctx.probe(options)
        const vector = ({ x, y, thrust, boost }: Datum) => ({ x, y, thrust, boost })
        cache.set(key, { before: vector(before), after: vector(after), label: label(title) })
      }
      results.push(cache.get(key))
    } catch {
      results.push(null)
    }
  }
  return results.length ? results : undefined
}
