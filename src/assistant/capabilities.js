// The chat menu and the model use the same research gates.
export function capabilities(tech, analysis = true) {
  if (!tech.includes('diagnose')) return []
  return [
    ['design', 'Конструкция', 'Объясню входы и команды. В конструкторе помогу изменить схему.'],
    ['episode', 'Разбор эпизода', tech.includes('intervention')
      ? 'Покажу события и помогу проверить влияние входа, нейрона или связи.'
      : 'Покажу события и помогу проверить, как сигнал меняет решение.'],
    ['stats', 'Итоги экспедиций', 'Покажу доставки и результаты опубликованной версии.'],
    ['research', 'Исследования', 'Объясню, как технологии помогают юниту решать задачу.'],
    ['kit', 'Аудит схемы', 'Проверю, хватает ли сигналов для сбора и возврата.', 'mentorKit'],
    ['fleet', 'Расчёт роя', 'Покажу, сколько юнитов поместится и что ограничивает рой.', 'mentorFleet'],
    ['skills', 'Проверка навыков', 'Проверю копию сети без изменения весов.', 'skills'],
    ['map', 'Учебные карты', 'Помогу подготовить урок для схемы или копии сети.', 'mentorMaps'],
    ['analysis', 'Карта влияния', 'Покажу, как нейроны влияют на команды.', 'neuroMap'],
  ].filter(([id, , , gate]) => (!gate || tech.includes(gate)) && (id !== 'analysis' || analysis))
}

export function asksCapabilities(text) {
  const q = text.toLowerCase().replace(/ё/g, 'е').replace(/[^а-яa-z0-9]+/g, ' ').trim()
  return /^(?:(?:привет|ассистент|скажи|расскажи|пожалуйста) )*(?:(?:а )?что (?:ты |ассистент )?(?:умеешь|умеет|можешь)(?: делать)?|(?:чем|как) (?:ты )?можешь (?:мне )?помочь|(?:какие )?(?:у тебя |твои )?возможности(?: у тебя| ассистента)?|что (?:мне )?доступно|помощь|help)(?: сейчас| мне| пожалуйста)*$/.test(q)
}

export function lessonGoals(tech) {
  if (!tech.includes('mentorMaps')) return []
  const goals = ['delivery']
  if (tech.includes('mentorResources') && tech.includes('density')) goals.push('pickup')
  if (tech.includes('mentorWalls') && tech.includes('walls')) goals.push('wall')
  if (['mentorResources', 'procedural', 'walls', 'density', 'geometry'].every(k => tech.includes(k))) goals.push('ore')
  return goals
}
