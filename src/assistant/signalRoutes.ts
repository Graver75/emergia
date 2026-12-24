import { gateSignals } from '../brain/routes'

export function routeSchema(wires?: number[], layers = 6) {
  return {
    type: 'array',
    description: 'Меняй пути только указанных входов. to:[0] без условия возвращает обычную связь. Пустой список сбрасывает все пути.',
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['wire', 'to'],
      properties: {
        wire: { type: 'integer', minimum: 0, ...(wires ? { enum: wires } : {}) },
        to: { type: 'array', minItems: 1, uniqueItems: true, items: { type: 'integer', minimum: -1, maximum: layers - 1 } },
        gate: { type: 'integer', enum: gateSignals.filter(i => !wires || wires.includes(i)) },
        invert: { type: 'boolean' },
      },
    },
  }
}

export const routeHelp =
  'Маршруты входов задавай только по запросу или при явной необходимости. Пример для двух слоёв [{wire:95,to:[0,1,-1],gate:147}]. ' +
  'wire — номер входа. to — один или несколько существующих слоёв от нуля, -1 — ко всем командам напрямую. Оставь вход в слое 0. ' +
  'gate — другой двоичный вход. При 1 передаём сигнал по всем его путям, иначе ноль. invert=true меняет условие на 0. ' +
  'Условие проверяет показание датчика до обработки. 147 — мешок полон, 148 — затор (нужен лидар). 87 — есть метка, 125 — оператор на связи. ' +
  'При переносе новые связи стартуют с нулевым весом. Удаление прежнего пути и смена условия могут сразу изменить поведение. Путь не гарантирует навык.'
