import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

const exec = promisify(execFile)
const docker = async (args, options = {}) =>
  (await exec('docker', args, { windowsHide: true, timeout: 60000, ...options })).stdout.trim()

// Never accept a database URL from the caller. Limit the disposable database
// to the loopback interface and keep its entire cluster on a RAM disk.
export async function testPostgres() {
  const name = 'emergia-check-' + randomUUID()
  const password = randomUUID()
  const image = 'public.ecr.aws/docker/library/postgres:16-alpine'
  const id = await docker(
    [
      'run',
      '--rm',
      '--detach',
      '--pull=never',
      '--name',
      name,
      '--tmpfs',
      '/var/lib/postgresql/data:rw,size=512m',
      '--publish',
      '127.0.0.1::5432',
      '--env',
      'POSTGRES_PASSWORD',
      image,
    ],
    { env: { ...process.env, POSTGRES_PASSWORD: password } },
  )
  const cmd = (...args) => docker(['exec', id, ...args])
  const close = () => docker(['stop', '--time', '5', id])
  try {
    const endpoint = await docker(['port', id, '5432/tcp'])
    if (!/^127\.0\.0\.1:\d+$/.test(endpoint)) throw Error('Use a loopback port only')
    for (let i = 0; ; i++) {
      try {
        await cmd('pg_isready', '-h', '127.0.0.1', '-U', 'postgres')
        break
      } catch (e) {
        if (i > 50) throw e
        await delay(200)
      }
    }
    const database = (db) => 'postgresql://postgres:' + password + '@' + endpoint + '/' + db
    return {
      url: database('postgres'),
      async restore() {
        const file = '/tmp/colony.dump'
        await cmd('pg_dump', '-U', 'postgres', '-Fc', '-f', file, 'postgres')
        await cmd('createdb', '-U', 'postgres', 'restored')
        await cmd('pg_restore', '-U', 'postgres', '--exit-on-error', '-d', 'restored', file)
        return { url: database('restored'), size: Number(await cmd('stat', '-c', '%s', file)) }
      },
      close,
    }
  } catch (e) {
    await close()
    throw e
  }
}
