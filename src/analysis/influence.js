// The probe compares the same sensor readings with and without a single unit.
// Counts are projections of the change in thrust, not the outcome of a trip.
const directions = {
  home: [16, 'к базе'],
  collect: [19, 'к материалу'],
  marker: [25, 'к метке'],
  detour: [25, 'к метке'],
}

export function explainCommand(effect, goal) {
  if (!effect?.[1]) return 'Не хватило решений для сравнения.'
  if (effect[4] === 0) return 'Отключение не изменило команды в проверенных решениях.'
  const link = effect[0].startsWith('l')
  const direction = directions[goal]
  if (direction) {
    const [offset, label] = direction
    const [total, stronger, weaker] = effect.slice(offset, offset + 3)
    if (total && (stronger || weaker)) {
      const first = weaker >= stronger ? 'ослабла' : 'усилилась'
      const other = weaker >= stronger ? 'усилилась' : 'ослабла'
      const rest = Math.min(weaker, stronger)
      return (
        (link ? 'Без связи тяга ' : 'Без нейрона тяга ') +
        label +
        ' ' +
        first +
        ' в ' +
        Math.max(weaker, stronger) +
        ' из ' +
        total +
        ' случаев' +
        (rest ? ', ' + other + ' в ' + rest : '') +
        '.'
      )
    }
  }
  return link
    ? 'Когда отключаем эту связь на копии сети, танчик меняет команды.'
    : 'Когда отключаем этот нейрон на копии сети, танчик меняет команды.'
}

// Show just one concrete decision, separate from the average used for the bars.
export function peakExample(effect) {
  if (!effect?.[1] || !effect[4]) return
  const [before, after] = effect.slice(6, 8)
  const changes = before.map((v, i) => Math.abs(after[i] - v))
  const max = Math.max(...changes)
  if (!max) return
  const i = changes.indexOf(max)
  const label = ['Тяга X', 'Тяга Y', 'Поворот', 'Огонь', 'Деление', 'Снаряд'][i] || 'Модуль ' + (i - 5)
  const format = (n) => {
    if (i >= 3) return n ? 'вкл' : 'выкл'
    const arrow = i === 0 ? (n < 0 ? '←' : '→') : i === 1 ? (n < 0 ? '↑' : '↓') : ''
    return (
      (n && arrow ? arrow + ' ' : '') +
      (n > 0 ? '+' : '') +
      n.toLocaleString('ru-RU', { maximumFractionDigits: max < 0.01 || Math.abs(n) < 0.01 ? 5 : 2 })
    )
  }
  return { label, before: format(before[i]), after: format(after[i]) }
}

export function skillMark(skills) {
  const helps = skills.some((s) => s.delta > 0)
  const hurts = skills.some((s) => s.delta < 0)
  return helps && hurts ? '±' : helps ? '+' : hurts ? '−' : skills.length ? '=' : ''
}

export function explainRuns(skills) {
  return skills
    .map(
      (s) =>
        (s.source === 'tests' ? 'Успехи в испытаниях' : 'Успехи в эпизодах') +
        ' · с нейроном ' +
        s.with +
        ' из ' +
        s.count +
        ', без него ' +
        s.without +
        ' из ' +
        s.count +
        '.',
    )
    .join(' ')
}
