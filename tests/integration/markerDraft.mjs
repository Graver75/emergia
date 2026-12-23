// Build the same two-layer marker tracker from a blank sandbox design.
export async function markerDraft(p) {
  const editor = p.locator('#editor')
  await editor.locator('.species-settings .field input').fill('Слежение за маркером')
  await editor.locator('.pop input').fill('4')
  await editor.locator('[data-parameter=core]').fill('2500')
  const addNeuron = editor.getByRole('button', { name: 'Добавить нейрон', exact: true })
  for (let i = 0; i < 4; i++) await addNeuron.click()
  await editor.locator('.layer-add').click()
  await editor.locator('#signals-ring .signal-clear').click()
  await editor.locator('.sensor-select[data-sensor=body]').click()
  await editor.locator('#signals-body .wire[data-index="58"]').click()
  await editor.locator('#signals-body .wire[data-index="59"]').click()
  await editor.locator('.sensor-select[data-sensor=marker]').click()
  await editor.locator('#signals-marker .signal-all').click()
  await editor.getByRole('button', { name: 'Следовать', exact: true }).click()
}
