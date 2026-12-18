import type { Spec } from '../brain/net'
import { load, openDB } from '../storage/db'
import { exportModel } from '../storage/codec'
export type Model = { spec: Spec; weights: Record<string, number[]> }
export type Family = { id: string; name: string; fav?: boolean; arch?: boolean; legacy?: boolean }
export type Node = Family & {
  family: string
  num: number
  created: number
  spec: Spec
  training?: { risk: boolean; summary: string }
  origin: string
  note?: string
  active?: boolean
  pub?: number
  parents: string[]
}
export type Catalog = { families: Family[]; nodes: Node[] }
export async function server(data?: unknown) {
  const r = await fetch(
    '/api/library',
    data
      ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }
      : {},
  )
  const result = await r.json()
  if (!r.ok) throw Error(result.error || 'Библиотека недоступна')
  return result
}
export function normalized(m: Model) {
  const copy = structuredClone(m)
  delete copy.spec.removed
  copy.spec.seeded = copy.spec.population = 1
  return JSON.stringify(copy, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  )
}
export function storage(name: string, online: boolean) {
  const db = openDB('tree-' + name)
  async function write(key: string, value: unknown) {
    const tx = (await db).transaction('training', 'readwrite')
    tx.objectStore('training').put(value, key)
    return new Promise<void>((ok, fail) => {
      tx.oncomplete = () => ok()
      tx.onabort = () => fail(tx.error)
    })
  }
  async function read(key: string): Promise<any> {
    const req = (await db).transaction('training').objectStore('training').get(key)
    return new Promise((ok, fail) => {
      req.onsuccess = () => ok(req.result)
      req.onerror = () => fail(req.error)
    })
  }
  async function api(data: any = {}): Promise<any> {
    if (online) {
      if (!data.action) return server()
      const request = { ...data, request: crypto.randomUUID() }
      try {
        return await server(request)
      } catch (error) {
        if (error instanceof TypeError) return server(request)
        throw error
      }
    }
    const cat: Catalog = (await read('catalog')) || { nodes: [], families: [] }
    const node = cat.nodes.find((n) => n.id === data.id)
    let result: any = {}
    switch (data.action) {
      case 'read':
        return read(data.id)
      case 'save': {
        const { model, newName } = data
        const id = crypto.randomUUID(),
          family = node && !newName ? node.family : crypto.randomUUID()
        const siblings = cat.nodes.filter((n) => n.family === family)
        for (const n of siblings)
          if (
            !n.arch &&
            (n.id === node?.id || n.parents.includes(data.id)) &&
            normalized(await read(n.id)) === normalized(model)
          )
            return { id: n.id }
        if (!siblings.length) cat.families.push({ id: family, name: newName || model.spec.name })
        cat.nodes.push({
          id,
          family,
          parents: node ? [node.id] : [],
          num: siblings.length + 1,
          created: Date.now(),
          origin: data.origin,
          training: data.training,
          spec: model.spec,
          name: model.spec.name,
        })
        await write(id, model)
        result = { id }
        break
      }
      case 'family': {
        const f = cat.families.find((x) => x.id === data.family)!
        if (data.name) f.name = data.name
        if (data.fav != null) f.fav = data.fav
        if (data.arch != null) {
          f.arch = data.arch
          for (const n of cat.nodes) if (n.family === f.id) n.arch = f.arch
        }
        break
      }
      case 'meta':
        if (node) {
          if (data.note != null) node.note = data.note
          if (data.arch != null) {
            node.arch = data.arch
            if (!node.arch) cat.families.find((f) => f.id === node.family)!.arch = false
          }
          if (data.fav != null) node.fav = data.fav
        }
        break
      default:
        return cat
    }
    await write('catalog', cat)
    return result
  }
  async function recover(prefix: string) {
    const found = []
    if (!indexedDB.databases)
      throw Error('Для поиска прежних миров открой обновлённый браузер на исходном устройстве')
    for (const info of await indexedDB.databases()) {
      if (!info.name?.startsWith(prefix) || !/^\d+$/.test(info.name.slice(prefix.length))) continue
      const old = await openDB(info.name)
      try {
        const s = await load(old)
        for (const w of s?.runs || [])
          for (const g of w.groups) {
            const model = JSON.parse(exportModel(g.b))
            delete model.spec.removed
            found.push({
              model,
              name: model.spec.name + ' · ' + w.name + (g.b.s.removed ? ' · снят' : ''),
            })
          }
      } finally {
        old.close()
      }
    }
    return found
  }
  return { api, write, read, recover }
}
