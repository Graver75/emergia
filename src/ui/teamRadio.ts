type Unit = { id: number; hp: number; load: number }
export type RadioState = {
  hasBase: boolean
  bank?: number
  delivered?: number
  units: Unit[]
}

const amount = (n: number) => Number(n.toFixed(2)).toLocaleString('ru-RU')
const name = (u: Unit) => 'Юнит №' + u.id
const baseReport = (s: RadioState) =>
  !s.hasBase
    ? 'На этой карте нет базы.'
    : s.bank != null
      ? 'На складе ' + amount(s.bank) + ' ◆. Всего доставлено ' + amount(s.delivered ?? 0) + ' ◆.'
      : 'В лаборатории доставлено ' + amount(s.delivered ?? 0) + ' ◆.'
const cargoReport = (s: RadioState) => {
  const count = s.units.filter((u) => u.load > 0).length
  const total = s.units.reduce((sum, u) => sum + u.load, 0)
  return count
    ? 'С грузом ' + count + ' из ' + s.units.length + '. Везём ' + amount(total) + ' ед.'
    : 'Сейчас все грузовые отсеки пусты.'
}
const statusReport = (s: RadioState) => {
  const low = s.units.filter((u) => u.hp < 40)
  return (
    'На связи ' +
    s.units.length +
    '. ' +
    (low.length
      ? 'Здоровье ниже 40% у ' + low.map((u) => '№' + u.id).join(', ') + '.'
      : 'Тяжёлых повреждений нет.')
  )
}

export function radioReports(before: RadioState, after: RadioState) {
  const messages: { author: string; text: string }[] = []
  const old = new Map(before.units.map((u) => [u.id, u]))
  for (const u of after.units) {
    const was = old.get(u.id)
    old.delete(u.id)
    if (!was) messages.push({ author: name(u), text: 'На связи. Готов к работе.' })
    else if (u.hp < 40 && was.hp >= 40)
      messages.push({ author: name(u), text: 'Сильные повреждения! Здоровье ' + Math.ceil(u.hp) + '%.' })
    else if (u.load >= 11.999 && was.load < 11.999)
      messages.push({ author: name(u), text: 'Отсек полон. Везу 12 из 12.' })
    else if (u.load > 0 && was.load === 0)
      messages.push({ author: name(u), text: 'Забрал груз. В отсеке ' + amount(u.load) + ' из 12.' })
  }
  for (const u of old.values()) messages.push({ author: 'Команда', text: name(u) + ' вышел из эфира.' })
  if (after.hasBase && after.delivered != null && before.delivered != null) {
    const delta = after.delivered - before.delivered
    if (delta >= 0.005)
      messages.push({
        author: 'База',
        text: 'Принято ' + amount(delta) + ' ◆. Всего доставлено ' + amount(after.delivered) + ' ◆.',
      })
  }
  return messages
}

export function teamRadio(panel: HTMLElement) {
  const list = panel.querySelector<HTMLElement>('.eye-radio-log')!
  const count = panel.querySelector<HTMLElement>('.eye-radio-count')!
  let state: RadioState | undefined
  function say(author: string, text: string, force = false) {
    const follow = force || list.hidden || list.scrollHeight - list.clientHeight - list.scrollTop < 35
    const row = document.createElement('div')
    const who = document.createElement('b'),
      body = document.createElement('span')
    who.textContent = author
    body.textContent = text
    row.dataset.role = author === 'База' ? 'base' : author === 'Вы' ? 'me' : 'unit'
    row.append(who, body)
    list.append(row)
    if (list.childElementCount > 60) list.firstElementChild?.remove()
    if (follow) list.scrollTop = list.scrollHeight
  }
  const questions = [
    ['Команда', 'Как состояние команды?', statusReport],
    ['Груз', 'Сколько груза в пути?', cargoReport],
    ['База', 'База, что с доставками?', baseReport],
  ] as const
  const actions = panel.querySelector('.eye-requests')!
  for (const [label, question, answer] of questions) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    button.title = question
    button.onclick = () => {
      if (!state) return
      say('Вы', question, true)
      say(label === 'База' ? 'База' : 'Команда', answer(state), true)
    }
    actions.append(button)
  }
  return {
    reset() {
      state = undefined
      list.replaceChildren()
      count.textContent = ''
    },
    update(next: RadioState | undefined) {
      if (!next) return
      const label = 'На связи · ' + next.units.length
      if (count.textContent !== label) count.textContent = label
      if (!state) {
        say('База', baseReport(next))
        say('Команда', statusReport(next))
      } else {
        for (const report of radioReports(state, next)) say(report.author, report.text)
      }
      state = next
    },
  }
}
