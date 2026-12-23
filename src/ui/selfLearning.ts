import type { Snapshot } from '../protocol/snapshot'
import { symmetry } from '../training/symmetry'

type Species = Snapshot['species'][number]
type Setting = keyof Species['selfLearning']
type Counter = keyof Species['selfStats']
const methods = [
  ['successes', 'Повтор успешного опыта', 'Закреплять действия, которые принесли награду.', 'successes'],
  ['mistakes', 'Разбор ошибок', 'Реже выбирать действия, за которые юнит получил штраф.', 'mistakes'],
  ['rare', 'Приоритет редких событий', 'Чаще учитывать редкие награды и штрафы.', 'rare'],
  ['share', 'Обмен опытом', 'Учиться на решениях других автономных юнитов этого вида.', 'shared'],
] as const

function status(s: Snapshot, group: Species, selected: number) {
  if (s.mode !== 'train') return 'Для самообучения выберите в настройках «Обучение PPO».'
  if (!group.selfLearning.enabled) return 'Выключено · Обычное обучение PPO'
  if (!s.rewardsEnabled) return 'Включите награды и штрафы во всём мире.'
  if (!selected) return 'Выберите хотя бы один доступный метод.'
  if (s.paused) return 'Включено · Мир на паузе. Нажмите «Старт».'
  if (!group.rows.some((row) => row.tankId !== s.teacher)) return 'Ждём автономного юнита этого вида.'
  if (selected === 1 && group.selfLearning.share && !group.selfStats.shared)
    return 'Ждём примеры от других автономных юнитов этого вида.'
  return group.selfStats.updates ? 'Включено · Обучение идёт' : 'Включено · Собираем первые примеры'
}

export function addSelfLearning(host: HTMLElement, group: Species, open: boolean) {
  const { index } = group
  const panel = document.createElement('section')
  panel.className = 'self-learning'
  panel.innerHTML = `
    <label class="self-master">
      <span><b>Ускоренное самообучение</b><small>По наградам и штрафам, без показа.</small></span>
      <span class="switch"><input type="checkbox" role="switch" data-self="enabled"
        aria-label="Ускоренное самообучение" aria-describedby="selfState"><i></i></span>
    </label>
    <small id="selfState" role="status"></small>
    <details>
      <summary>Методы <span>Повторов <b data-self-count="updates"></b></span></summary>
      <div class="self-symmetry">
        <div>Преобразования примеров <b data-self-count="transforms"></b></div>
        <label><input type="checkbox" data-self="rotate" aria-label="Повороты">
          <span>Повороты<small></small></span></label>
        <label><input type="checkbox" data-self="mirror" aria-label="Зеркальные отражения">
          <span>Зеркальные отражения<small></small></span></label>
      </div>
      ${methods
        .map(
          ([key, title, description, counter]) => `
        <label><input type="checkbox" data-self="${key}" aria-label="${title}" aria-describedby="self-${key}-hint">
          <span>${title}<small id="self-${key}-hint">${description}</small></span>
          <b data-self-count="${counter}"></b>
        </label>`,
        )
        .join('')}
      <small class="self-note">При смене методов или наград счётчики обнуляются. Один повтор может учитываться в нескольких строках.</small>
    </details>`
  const details = panel.querySelector('details')!
  details.open = open
  const rules = symmetry(group.body)
  const inputs = Array.from(panel.querySelectorAll<HTMLInputElement>('[data-self]'))
  for (const input of inputs) {
    const key = input.dataset.self as Setting
    if (key === 'rotate' || key === 'mirror') {
      const rotate = key === 'rotate'
      const locked = window.colonyLimits && !window.colonyLimits.ids.includes(key)
      const reason = rotate ? rules.rotationBlock : rules.mirrorBlock
      const hint = input.parentElement!.querySelector('small')!
      input.disabled = !!(reason || locked)
      input.checked = !reason
      hint.id = 'self-' + key + '-hint'
      input.setAttribute('aria-describedby', hint.id)
      const effect = !rotate
        ? 'Меняют лево и право.'
        : rules.rotation === 'quarter'
          ? 'С шагом 90°.'
          : rules.rotation === 'half'
            ? 'Только на 180°.'
            : 'На любой угол.'
      hint.textContent =
        reason ||
        (locked
          ? 'Авто. Настройка после исследования «' + (rotate ? 'Повороты' : 'Симметрия') + '».'
          : effect)
    }
    input.onchange = () => {
      if (key === 'enabled' && input.checked && !details.open) {
        details.open = true
        panel.scrollIntoView({ block: 'nearest' })
      }
      window.arena.send({ op: 'selfLearning', index, settings: { [key]: input.checked } })
    }
  }
  const state = panel.querySelector('#selfState')!
  const counters = panel.querySelectorAll<HTMLElement>('[data-self-count]')
  host.append(panel)
  return (s: Snapshot, species: Species) => {
    let selected = 0
    for (const input of inputs) {
      const key = input.dataset.self as Setting
      if (!input.disabled && input.checked !== species.selfLearning[key])
        input.checked = species.selfLearning[key]
      if (key !== 'enabled' && input.checked) selected++
    }
    const text = status(s, species, selected)
    if (state.textContent !== text) state.textContent = text
    for (const counter of counters) {
      const value = String(species.selfStats[counter.dataset.selfCount as Counter])
      if (counter.textContent !== value) counter.textContent = value
    }
  }
}
