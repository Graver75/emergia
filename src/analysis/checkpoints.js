let database
function db() {
  if (!database)
    database = new Promise((ok, fail) => {
      const open = indexedDB.open('emergia-neuron-analysis', 1)
      open.onupgradeneeded = () => {
        const store = open.result.createObjectStore('jobs', { keyPath: 'key' })
        store.createIndex('owner', 'owner')
        open.result.createObjectStore('parts')
      }
      open.onsuccess = () => ok(open.result)
      open.onerror = () => fail(open.error)
    })
  return database
}
const read = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
const range = (id) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER])
export async function saved(owner) {
  const tx = (await db()).transaction('jobs')
  return read(tx.objectStore('jobs').index('owner').getAll(owner))
}
export async function progressOf(key) {
  const tx = (await db()).transaction('jobs')
  return read(tx.objectStore('jobs').get(key))
}
export async function restore(key) {
  const tx = (await db()).transaction(['jobs', 'parts'])
  const row = await read(tx.objectStore('jobs').get(key))
  if (!row) return
  const parts = await read(tx.objectStore('parts').getAll(range(row.id)))
  return {
    ...row,
    report: {
      ...row.header,
      effects: parts.flatMap((x) => x.effects),
      rows: parts.flatMap((x) => x.rows),
    },
  }
}
export async function persist(job) {
  const store = await db()
  const { effects, rows, ...header } = job.report
  const old = job.savedCounts || [0, 0, 0]
  const data = { effects: effects.slice(old[0]), rows: rows.slice(old[1]) }
  const changed = data.effects.length || data.rows.length
  const next = [effects.length, rows.length, old[2] + (changed ? 1 : 0)]
  const { key, owner, id, created, done, total, status, sync, focus } = job
  const tx = store.transaction(['jobs', 'parts'], 'readwrite')
  const complete = new Promise((ok, fail) => {
    tx.oncomplete = ok
    tx.onabort = () => fail(tx.error || Error('Не удалось сохранить расчёт'))
  })
  if (changed) tx.objectStore('parts').put(data, [id, next[2]])
  tx.objectStore('jobs').put({
    key,
    owner,
    id,
    created,
    done,
    total,
    status,
    sync,
    focus,
    header,
    savedCounts: next,
  })
  await complete
  job.savedCounts = next
}
export async function discard(key, id) {
  const tx = (await db()).transaction(['jobs', 'parts'], 'readwrite')
  const store = tx.objectStore('jobs')
  if ((await read(store.get(key)))?.id === id) store.delete(key)
  tx.objectStore('parts').delete(range(id))
}
