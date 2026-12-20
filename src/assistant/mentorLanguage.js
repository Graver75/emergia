// Public terms for player-facing text. Raw reports and model files retain their identifiers.
const targets = { home: 'своя база', marker: 'метка Оператора', scout: 'сообщение разведчика' }
export function navigation(spec) {
  if (![95, 96].every((id) => spec.wires.includes(id)))
    return 'направление к точке подключено не полностью'
  return targets[spec.kit?.source ?? 'home'] ?? 'неизвестно'
}
export function playerText(text, question = '') {
  if (
    /техническ|идентификатор|служебн|исходный код|имена полей|что значит\s+[\x60«"]?home/i.test(question)
  )
    return text
  return text
    .split(/(\x60{3}[\s\S]*?\x60{3})/)
    .map((part, i) =>
      i % 2
        ? part
        : part
            .replace(
              /(?:на\s+\x60?local\x60?\s+)?(?:нажмите|нажми|выберите|выбери)\s+[«"\x60]?Предложить конструкцию[»"\x60]?/gi,
              'попроси Ассистента предложить изменения для копии сети',
            )
            .replace(/без\s+\x60?local\x60?\s+или\s+\x60?blueprint\x60?/gi, 'без копии сети или схемы')
            .replace(/\b(local|blueprint)\b/g, (k, offset, source) =>
              source[offset - 1] === '\x60' || source[offset + k.length] === '\x60'
                ? k
                : k === 'local'
                  ? 'копия сети'
                  : 'схема',
            )
            .replace(
              /дополнительный груз не (?:поместится|помещается)/gi,
              'в мешке уже нет места для материала',
            )
            .replace(
              /направление на базу с источником\s+[\x60«"]?home\b[\x60»"]?/gi,
              'направление на свою базу',
            )
            .replace(
              /с источником\s+[\x60«"]?(home|marker|scout)\b[\x60»"]?/gi,
              (_, k) => 'с целью «' + targets[k.toLowerCase()] + '»',
            )
            .replace(
              /\b(?:source|kit\.source)\s*[:=]\s*[\x60"]?(home|marker|scout)\b[\x60"]?/gi,
              (_, k) => 'цель — ' + targets[k.toLowerCase()],
            )
            .replace(
              /\x60(home|marker|scout|blueprint|local|version|episode|tech|fx|fy|inspectSpecies|compareFrozen|episodeSummary|expeditionStats|proposeDesign|planLesson|measureSignal|researchPath|previewWorld)\x60/gi,
              (_, k) =>
                ({
                  local: 'копия сети',
                  version: 'сохранённая версия',
                  episode: 'эпизод',
                  tech: 'исследование',
                  inspectspecies: 'архитектура',
                  comparefrozen: 'проверка навыков',
                  episodesummary: 'события',
                  expeditionstats: 'итоги экспедиций',
                  proposedesign: 'изменение конструкции',
                  planlesson: 'подготовка урока',
                  measuresignal: 'влияние на решение',
                  researchpath: 'путь исследования',
                  previewworld: 'учебный мир',
                  blueprint: 'схема',
                  fx: 'тяга X',
                  fy: 'тяга Y',
                  ...targets,
                })[k.toLowerCase()],
            )
            .replace(/в приложениях нет записи эпизода/gi, 'к вопросу не прикреплена запись эпизода'),
    )
    .join('')
}
export function returnChecks(question, refs) {
  if (
    !/домой|на баз[уе]|к базе|возвра|верн[её]|вернул|возит|дов[её]з|разгруз|полн.{0,12}меш|меш.{0,12}полн/i.test(
      question,
    )
  )
    return []
  return refs.flatMap((r) => {
    const v = r.check?.Возврат
    return ['version', 'local'].includes(r.type) &&
      Number.isInteger(v?.n) &&
      v.n > 0 &&
      Number.isInteger(v.score) &&
      v.score >= 0 &&
      v.score <= v.n
      ? [{ label: r.label, score: v.score, n: v.n }]
      : []
  })
}
