import './courseFeedback.css'
import { cosIcon } from './cosmos'
import { missedLabel } from '../assistant/checks'

const amount = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
function duration(n) {
  if (n < 60) return amount.format(n) + ' с'
  const seconds = Math.floor(n % 60)
  return Math.floor(n / 60) + ' мин' + (seconds ? ' ' + seconds + ' с' : '')
}

function block(cls, text) {
  const node = document.createElement('div')
  node.className = cls
  if (text != null) node.textContent = text
  return node
}
function note(icon, text, caution = false) {
  const row = block('mpFinding' + (caution ? ' caution' : ''))
  row.innerHTML = cosIcon(icon, 15)
  row.append(block('', text))
  return row
}

// Compare successful trials of this skill only. Practice counters accumulate over
// the whole session, while a trial stops the moment it reaches the target.
function findings(run) {
  const review = run.review
  if (!review) return [note('aim', 'Проверь навык на новых картах. Юнит поедет сам, без обучения.')]
  if (review.status === 'running' || review.status === 'error') return []
  if (run.outdated)
    return [note('history', 'Практика продолжилась после проверки. Проверь текущую сеть ещё раз.', true)]
  const trials = review.skills.find((s) => s.index === run.index)?.trials
  if (!trials?.length) return []

  const rows = []
  const won = trials.filter((t) => t.passed).sort((a, b) => a.seconds - b.seconds)
  const best = won[0],
    last = won.at(-1)
  const angle = (t) => t.seed == null ? t.turn * 90 + '°' : 'карта №' + (trials.indexOf(t)+1)
  if (won.length > 1 && best.seconds === last.seconds)
    rows.push(note('clock', 'Одинаковое время во всех успешных заездах · ' + duration(best.seconds)))
  else if (best) {
    const diff = last.seconds - best.seconds
    rows.push(
      note(
        'clock',
          (won.length === 1 ? 'Успешный заезд · ' : 'Быстрее всего · ') +
          angle(best) +
          ' за ' +
          duration(best.seconds) +
          (diff ? '. ' + angle(last) + ' · на ' + duration(diff) + ' дольше.' : '.'),
      ),
    )
  }
  const missed = trials.filter((t) => !t.passed)
  if (missed.length) {
    const issue = missed.find((t) => missed.some((u) => u !== t && u.missed === t.missed)) || missed[0]
    const angles = missed.filter((t) => t.missed === issue.missed).map(angle)
    rows.push(note('aim', 'Повтори · ' + angles.join(', ') + ' · ' + (issue.reason || missedLabel(issue.missed)), true))
  }
  const full = trials.reduce((n, t) => n + t.fullContacts, 0)
  const idle = trials.reduce((n, t) => n + t.idle, 0)
  const time = trials.reduce((n, t) => n + t.seconds, 0)
  const costs = []
  if (full) costs.push('Попытки подбора при полном мешке ×' + amount.format(full))
  if (idle) costs.push('Простой ' + duration(idle) + ' из ' + duration(time))
  if (costs.length) rows.push(note('pulse', costs.join(' · '), full > 0 || idle > time * 0.2))
  return rows
}

export function courseFeedback(run, stage) {
  const card = block('mpFeedback')
  const head = block('mpFeedbackHead')
  const seal = block('mpSeal')
  seal.innerHTML = cosIcon(run.passed ? 'check' : 'chart', 16)
  head.append(seal, block('', run.passed ? 'Цель на учебной карте достигнута' : 'Итоги практики'))
  const stats = block('mpPracticeStats')
  const updates = []
  function metric(label, render) {
    const tile = block('mpStat')
    const value = block('mpStatValue')
    tile.append(value, block('', label))
    stats.append(tile)
    updates.push((active) => {
      const next = render(active)
      if (value.textContent !== next) value.textContent = next
    })
  }
  metric('в симуляции', (r) => duration(r.seconds))
  if (run.progress?.steps.length)
    metric('шагов маршрута', (r) => r.progress.index + ' / ' + r.progress.steps.length)
  if (stage.goal === 'mining' && stage.escort?.mode !== 'follow')
    metric('распилено', (r) => amount.format(r.cuts))
  if (stage.goal === 'pickup' || stage.returnHome || (stage.escort && stage.escort.mode !== 'follow'))
    metric('собрано', (r) => amount.format(r.picked) + ' ◆')
  if (stage.goal === 'delivery' || stage.returnHome)
    metric(stage.returnHome ? 'полным мешком' : 'доставлено', (r) => amount.format(r.delivered) + ' ◆')
  if (run.demonstrations != null) metric('показов', (r) => amount.format(r.demonstrations))
  card.refresh = (active) => updates.forEach((update) => update(active))
  card.refresh(run)
  card.append(head, stats, ...findings(run))
  return card
}
