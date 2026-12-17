import { build } from 'esbuild'
import { build as buildClient } from 'vite'
import { spawn } from 'node:child_process'
const isolated = process.argv.includes('--stage5')
const url = 'http://localhost:4181/' + (process.argv.includes('--sandbox') ? 'index.html?sandbox' : '')
function openGame() {
  console.log(url)
  if (process.argv.includes('--open') && process.platform === 'win32')
    spawn('explorer.exe', [url], { windowsHide: true }).on('error', () => console.log(url))
}
let reuse = false
if (isolated) {
  const running = await fetch('http://localhost:4181/', { signal: AbortSignal.timeout(3000) }).catch(
    () => null,
  )
  if (running) {
    if (!running.ok || !(await running.text()).includes('id="mapTools"')) throw Error('Порт 4181 занят')
    openGame()
    reuse = true
  } else {
    Object.assign(process.env, {
      HOST: 'localhost',
      PORT: '4181',
      PGDATA_BETA: '.tools/colony-stage5',
      BETA_DIST: '.tools/treedist',
      DATABASE_URL: '',
      INVITE: '',
      PUBLIC_ORIGIN: '',
    })
  }
}
if (!reuse) {
  await buildClient(isolated ? { build: { outDir: process.env.BETA_DIST } } : {})
  await build({
    entryPoints: ['server/main.mjs'],
    bundle: true,
    format: 'esm',
    platform: 'node',
    packages: 'external',
    outfile: isolated ? '.tools/tree-server.mjs' : '.tools/server.mjs',
  })
  await import(isolated ? '../.tools/tree-server.mjs' : '../.tools/server.mjs')
  if (isolated && process.argv.includes('--open')) openGame()
}
