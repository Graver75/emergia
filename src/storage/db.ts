import { type Session } from '../protocol/session'
import { restore, verify, upgrade } from './codec'
const store = 'training'
export function openDB(name = 'diep-local') {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(name, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(store)
    req.onerror = () => reject(req.error)
    req.onsuccess = () => resolve(req.result)
  })
}
function read(db: IDBDatabase, key: string) {
  return new Promise<Session | undefined>((resolve, reject) => {
    const req = db.transaction(store).objectStore(store).get(key)
    req.onsuccess = () => resolve([1, 2].includes(req.result?.version) ? req.result.state : undefined)
    req.onerror = () => reject(req.error)
  })
}
export async function load(db: IDBDatabase) {
  for (const key of ['current', 'backup']) {
    const state = await read(db, key)
    if (!state) continue
    try {
      restore(state)
      if (key === 'backup') state.notice = 'Восстановлена резервная копия'
      return state
    } catch {
      continue
    }
  }
}
export function save(db: IDBDatabase, s: Session) {
  verify(s)
  const data = { version: 2, state: structuredClone(s) }
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(store, 'readwrite'),
      table = tx.objectStore(store)
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    const old = table.get('current')
    old.onsuccess = () => {
      if ([1, 2].includes(old.result?.version)) {
        try {
          verify(upgrade(old.result.state))
          table.put(old.result, 'backup')
        } catch {
          /* Retain the last good backup. */
        }
      }
      table.put(data, 'current')
    }
  })
}
