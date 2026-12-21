const plural = new Intl.PluralRules('ru')
export function unitCount(n: number) {
  const form = plural.select(n)
  return n + ' ' + (form === 'one' ? 'юнит' : form === 'few' ? 'юнита' : 'юнитов')
}
