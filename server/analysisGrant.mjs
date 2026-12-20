import { required } from '../src/analysis/results.js'
import { byId, ready } from '../src/beta/tree.ts'

// Owner playtest only. Neither the recipient nor the research list comes from the client.
const colony = 'crocs'
const ids = [required.express, required.standard, required.deep]

function plan(tech) {
  const next = [...tech]
  const nodes = ids.map((id) => byId.get(id))
  if (nodes.some((node) => !node)) throw Error('Анализ отключён')
  for (const node of nodes) {
    if (next.includes(node.id)) continue
    if (!ready(node, next, [])) throw Error('Сначала откройте «Влияние нейронов» и «Контроль навыков»')
    next.push(node.id)
  }
  return next.slice(tech.length)
}

export function applyAnalysisGrant(player) {
  if (player.name !== colony) throw Error('Другая колония')
  const added = plan(player.tech)
  if (!added.length) return
  player.tech.push(...added)
  if (added.includes(player.pin)) delete player.pin
  player.revision += added.length
}

export async function analysisAccess(q, pool, request) {
  const [target] = await q(
    'select c.uid, r.data tech from colonies c join research r using(uid) ' +
      'join accounts a on a.id=c.uid where c.name=$1 and a.login is not null',
    colony,
  )
  if (!target || !ids.every((id) => byId.has(id))) {
    if (request) throw Error('Выдача недоступна')
    return null
  }
  if (request) {
    if (request.colony !== colony || Object.keys(request).length !== 2)
      throw Error('Подтвердите целевую колонию')
    if (plan(target.tech).length) {
      // The room command also persists the profile and audit event in one transaction.
      await pool.command(target.uid, 'grantAnalysis', {})
      target.tech = (await pool.info(target.uid)).tech
    }
  }
  return {
    colony,
    nodes: ids.map((id) => ({ name: byId.get(id).name, open: target.tech.includes(id) })),
  }
}
