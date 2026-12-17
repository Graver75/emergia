// Serve only the static build. Bind to a stable local origin for IndexedDB.
import { createServer } from 'node:http'
import { readFile, readdir } from 'node:fs/promises'
import { extname } from 'node:path'
import { spawn } from 'node:child_process'
const dist = new URL('../dist/', import.meta.url)
const types = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
}
const files = new Map()
for (const path of [
  'index.html',
  ...(await readdir(new URL('assets/', dist))).map((x) => 'assets/' + x),
]) {
  const type = types[extname(path)]
  if (type) files.set('/' + path, { type, body: await readFile(new URL(path, dist)) })
}
const server = createServer((req, res) => {
  const path = req.url.split('?')[0]
  const file = files.get(path === '/' ? '/index.html' : path)
  if (!file) {
    res.writeHead(404)
    res.end()
    return
  }
  res.writeHead(200, { 'Content-Type': file.type, 'Cache-Control': 'no-store' })
  res.end(file.body)
})
const url = 'http://127.0.0.1:4173/'
server.on('error', (e) => {
  console.error(
    e.code === 'EADDRINUSE' ? 'Порт 4173 занят. Проверьте уже открытое окно сервера.' : e.message,
  )
  process.exitCode = 1
})
server.listen(4173, '127.0.0.1', () => {
  console.log('Diep Evolve   ' + url + '   Ctrl+C для остановки')
  if (process.argv.includes('--open') && process.platform === 'win32')
    spawn('explorer.exe', [url], { windowsHide: true }).on('error', () => console.log(url))
})
