import assert from 'node:assert/strict'

export async function checkCamera(root, name) {
  const arena = root.locator('.radar-panel')
  const map = arena.locator('[data-mode=map]')
  const unit = arena.locator('[data-mode=unit]')
  await arena.locator('[data-mode=map][aria-pressed=true]').waitFor()
  await unit.click()
  await arena.locator('[data-mode=unit][aria-pressed=true]').waitFor()
  if (process.env.PREVIEW) await arena.screenshot({ path: '.tools/camera-' + name + '.png' })
  // The detailed hull at the centre has a stroke, shading and a core.
  const colors = await arena.locator('#mon-arena').evaluate((canvas) => {
    const data = canvas
      .getContext('2d')
      .getImageData(canvas.width / 2 - 16, canvas.height / 2 - 16, 32, 32)
    return new Set(new Uint32Array(data.data.buffer)).size
  })
  assert.ok(colors > 12, 'Missing hull in ' + name + ' camera, colours ' + colors)
  await arena.locator('.radar-expand').click()
  assert.equal(await unit.getAttribute('aria-pressed'), 'true')
  await arena.locator('.radar-expand').click()
  await map.click()
  assert.equal(await map.getAttribute('aria-pressed'), 'true')
}
