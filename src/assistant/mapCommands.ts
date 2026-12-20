import { kinds, mapTools, checkLayout } from './lessonMap'
import { budget } from '../beta/policy'
type Item = Parameters<typeof checkLayout>[0][number]
type Plan = { loaded: boolean; distance: number; layout?: Item[] }
export const mapTool = {
  type: 'function',
  function: {
    name: 'buildMap',
    description: 'Собрать и проверить учебную карту одной пачкой команд',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['commands'],
      properties: {
        commands: { type: 'array', items: { type: 'string' }, maxItems: 40 },
        edit: { type: 'boolean' },
        loaded: { type: 'boolean' },
        more: { type: 'boolean' },
      },
    },
  },
}
export function wantsMap(text: string, previous: boolean) {
  return (
    !/объясни|почему|можно ли|как мне|как (создать|сделать)/i.test(text) &&
    /сделай|создай|подготовь|поставь|построй|добавь|нарисуй|собери|убери|удали|перемести|перенеси|сдвинь|размести|расставь|составь/i.test(
      text,
    ) &&
    (/карт|полигон|расставь|поставь стен|размести|спавн/i.test(text) ||
      (previous && /стен|старт|точк|материал|руд|текстур|баз|лёд|песок|мох|объект/i.test(text)))
  )
}
export function compactMap(plan?: Plan) {
  return (
    plan?.layout
      ?.map((p, i) => [i + 1, p.kind, p.x, p.y, p.size ?? 1, p.vertical ? 'v' : 'h'].join(' '))
      .join('\n') ?? ''
  )
}
export function mapPrompt(ids: string[], plan?: Plan) {
  const available = Object.entries(mapTools).flatMap(([k, v]) => (ids.includes(k) ? v : []))
  return [
    'Составь учебную карту через buildMap за один вызов. Только команды. Если карта уже есть и просят правку, edit=true. loaded=true для полного мешка. more=true только если необходим ещё один шаг. При ошибке исправь и повтори всю пачку.',
    'Доступны ' +
      available.join(' ') +
      '. Центр 0 0, вправо +X, ВНИЗ +Y, целые ±720. База home по умолчанию в центре. До ' +
      budget(ids).count +
      ' spawn. Оставь зазоры 80 между базой, стартами, стенами. Руда ore, материал material, текстуры ice sand moss.',
    'Строка KIND X Y [N] [v]. N=1..12 длина ряда горизонтально (v вертикально) или радиус текстуры. Шаг стены 32, ресурсов 16. pair KIND X Y [N] [v] зеркально по X. ring KIND X Y R COUNT по окружности. corridor X Y N GAP [v] две стены. move ID X Y, copy ID X Y, del ID. До 40 объектов. Пример ["pair spawn 240 0","wall 0 160 4","material 0 -160 3"].',
    plan?.layout ? 'Предыдущая схема, груз ' + plan.loaded + '\n' + compactMap(plan) : '',
  ].join('\n')
}
export function compileMap(
  input: { commands: string[]; loaded?: boolean; edit?: boolean; more?: boolean },
  ids: string[],
  previous?: Plan,
) {
  if (
    !input ||
    !Array.isArray(input.commands) ||
    !input.commands.length ||
    input.commands.length > 40 ||
    ['loaded', 'edit', 'more'].some(
      (k) => k in input && typeof input[k as keyof typeof input] !== 'boolean',
    )
  )
    throw Error('Проверь пакет команд')
  if (input.edit && !previous?.layout) throw Error('Нет предыдущей схемы, создай новую')
  const items: (Item | null)[] = input.edit ? structuredClone(previous!.layout!) : []
  const add = (kind: Item['kind'], x: number, y: number, size = 1, vertical = false) => {
    if (items.length >= 40) throw Error('Лимит 40 объектов')
    items.push({ kind, x, y, size, vertical })
  }
  for (const [i, raw] of input.commands.entries()) {
    const fail = (): never => {
      throw Error('Проверь команду ' + (i + 1))
    }
    if (typeof raw !== 'string' || raw.length > 100) fail()
    const parts = raw.trim().toLowerCase().split(/\s+/)
    const vertical = parts.at(-1) === 'v'
    if (vertical || parts.at(-1) === 'h') parts.pop()
    const op = parts.shift()
    const kind = (op === 'pair' || op === 'ring' ? parts.shift() : op) as Item['kind']
    if (!parts.every((x) => /^-?\d{1,4}$/.test(x))) fail()
    const [x, y, a = 1, b = 0] = parts.map(Number)
    if (op === 'move' || op === 'copy' || op === 'del') {
      const item = items[x - 1]
      if (!item || parts.length !== (op === 'del' ? 1 : 3)) return fail()
      if (op === 'del') items[x - 1] = null
      else if (op === 'move') items[x - 1] = { ...item, x: y, y: a }
      else add(item.kind, y, a, item.size, item.vertical)
    } else if (op === 'corridor') {
      if (parts.length !== 4 || b < 96 || b > 1200) fail()
      for (const d of [-1, 1])
        add(
          'wall',
          x + (vertical ? d : 0) * Math.round(b / 2),
          y + (vertical ? 0 : d) * Math.round(b / 2),
          a,
          vertical,
        )
    } else if (op === 'ring') {
      if (!kinds.includes(kind) || parts.length !== 4 || a < 32 || b < 2 || b > 40) fail()
      for (let j = 0; j < b; j++)
        add(
          kind,
          x + Math.round(a * Math.cos((2 * Math.PI * j) / b)),
          y + Math.round(a * Math.sin((2 * Math.PI * j) / b)),
        )
    } else {
      if (!kinds.includes(kind) || parts.length < 2 || parts.length > 3) fail()
      add(kind, x, y, a, vertical)
      if (op === 'pair' && x !== 0) add(kind, -x, y, a, vertical)
    }
  }
  const layout = checkLayout(
    items.filter((p): p is Item => p !== null),
    ids,
  )
  return {
    goal: 'delivery',
    loaded: input.loaded ?? (input.edit ? previous?.loaded : false) ?? false,
    distance: input.edit ? (previous?.distance ?? 120) : 120,
    layout,
  }
}
