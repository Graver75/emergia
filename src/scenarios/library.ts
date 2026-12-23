import { normalized, storage, type Catalog, type Model, type Node as Version } from '../ui/speciesStore'
import {
  defaultModels,
  factory,
  fromContext,
  personal,
  toModel,
  type Context,
  type Scene,
} from './scene'

type Source = { version: string; title: string; id?: string; family: string }
type Archive = { scene: Scene; parent?: string; model?: Model }
type Bridge = {
  uid: string
  tech: () => string[] | undefined
  read: (id: string) => Promise<Model>
  save: (
    m: Model,
    id: string | undefined,
    training: { summary: string; risk: boolean },
  ) => Promise<string>
}
const sandbox = 'local'
const fingerprint = ({ spec, weights }: Model) => normalized({ spec, weights })
export async function library(ctx: Context) {
  const tree = (window as any).speciesTree
  const bridge: Bridge | undefined = tree?.scenario
  const copy = ctx.frame?.decisionCopy
  const uid = bridge?.uid || ctx.uid || copy?.uid || ''
  const tech = uid ? (bridge?.tech() ?? ctx.tech ?? copy?.tech ?? []) : undefined
  const store = storage('scenario-' + (uid ? 'colony-' + uid : sandbox), !!uid)
  const models = defaultModels()
  const sources: Source[] = []
  let catalog: Catalog = { families: [], nodes: [] }
  let offline = false
  try {
    if (bridge) catalog = tree.catalog()
    else if (uid) catalog = await store.api()
  } catch {
    offline = true
  }
  const label = (n: Version) => catalog.families.find((f) => f.id === n.family)?.name ?? n.spec.name
  const origin =
    ctx.version ?? copy?.lineage ?? (copy?.version != null ? 'pub:' + copy.version : undefined)
  const node = catalog.nodes.find(
    (n) => n.id === origin || (n.pub != null && ('pub:' + n.pub === origin || n.pub === Number(origin))),
  )
  let parent = node?.id
  if (copy || ctx.model) {
    models[personal] = copy ? toModel(copy.net) : structuredClone(ctx.model!)
    sources.push({
      version: personal,
      title: 'Снимок · ' + models[personal].spec.name + (node ? ' · v' + node.num : ''),
      family: 'Снимок',
    })
  }
  for (const n of catalog.nodes) {
    if (n.arch && n !== node) continue
    sources.push({ version: n.id, title: 'v' + n.num + ' · ' + n.spec.name, family: label(n), id: n.id })
  }
  sources.push({ version: factory, title: 'Заводская сеть', family: 'Курьер' })
  const selected = models[personal] ? personal : (node?.id ?? sources[0].version)
  const read = (id: string) => (bridge ? bridge.read(id) : store.api({ action: 'read', id }))
  async function ensure(id: string) {
    if (models[id]?.spec) return models[id]
    if (!sources.some((s) => s.id === id)) throw Error('Сохранённая версия недоступна. Выбери другую')
    const m = await read(id)
    if (!m?.spec) throw Error('Нет доступа к весам этой версии')
    return (models[id] = m)
  }
  const scene = fromContext(ctx, selected, await ensure(selected))
  if (origin != null && !node && !models[personal]) {
    scene.actors[0].version = String(origin)
    scene.origin = 'Исходная версия недоступна · выбери замену'
  }
  const initialParent = parent,
    initialModel = models[personal]
  const refreshSource = (model?: Model) => {
    delete models[personal]
    if (model) models[personal] = model
    const index = sources.findIndex((s) => s.version === personal)
    if (index >= 0) sources.splice(index, 1)
    if (model)
      sources.unshift({ version: personal, title: 'Снимок · ' + model.spec.name, family: 'Снимок' })
  }
  async function restore(data?: Archive) {
    const target = data?.scene ?? scene
    parent = data?.parent ?? (data ? undefined : initialParent)
    refreshSource(data ? data.model : initialModel)
    await Promise.all(target.actors.map((a) => ensure(a.version).catch(() => undefined)))
    return structuredClone(target)
  }
  async function save(s: Scene) {
    const scenes: Archive[] = (await store.read('scenarios')) ?? []
    const archive = {
      scene: s,
      parent,
      model: s.actors.some((a) => a.version === personal) ? models[personal] : undefined,
    }
    await store.write('scenarios', [archive, ...scenes.filter((r) => r.scene.id !== s.id)])
  }
  async function list(): Promise<Archive[]> {
    return (await store.read('scenarios')) ?? []
  }
  async function saveVersion(s: Scene, model: Model, summary: string, risk: boolean) {
    const id = s.actors[0].version
    let origin = id === personal ? parent : id === factory ? undefined : id
    if (fingerprint(model) === fingerprint(models[id]))
      throw Error('Веса не изменились. Покажи другой маршрут перед сохранением версии.')
    if (origin && !catalog.nodes.some((n) => n.id === origin))
      throw Error('Исходная версия недоступна. Проверь каталог')
    if (
      risk &&
      !confirm(
        'Устойчивого улучшения нет или возможна потеря навыков. Сохранить результат отдельной версией?',
      )
    )
      throw Error('Сохранение отменено')
    const commit = async (m: Model, id?: string, training?: { summary: string; risk: boolean }) => {
      if (bridge)
        return bridge.save(m, id, training ?? { summary: 'Исходная сеть сценария', risk: false })
      if (!uid) throw Error('Открой лабораторию, чтобы сохранить версию')
      const r = await store.api({ action: 'save', model: m, id, origin: 'training', training })
      return r.id as string
    }
    // A snapshot without a saved parent needs a persistent root first.
    if (!origin) {
      const saved = catalog.nodes.find((n) => n.pub === 0 && !n.arch)
      origin =
        saved && fingerprint(await ensure(saved.id)) === fingerprint(models[id])
          ? saved.id
          : await commit(models[id])
    }
    const saved = await commit(model, origin, { summary, risk })
    if (saved === origin) throw Error('Такие веса уже есть у исходной версии.')
    return saved
  }
  return { scene, models, sources, restore, save, list, saveVersion, ensure, tech, offline }
}
