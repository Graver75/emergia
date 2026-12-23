import { randomUUID, createHash } from 'node:crypto'
import { unpack } from '../src/beta/policy.ts'
import { exportModel } from '../src/storage/codec.ts'
const digest = (x) =>
  createHash('sha256')
    .update(
      JSON.stringify(x, (_, v) =>
        v && typeof v === 'object' && !Array.isArray(v)
          ? Object.fromEntries(
              Object.keys(v)
                .sort()
                .map((k) => [k, v[k]]),
            )
          : v,
      ),
    )
    .digest('hex')
const check = (x, msg = 'Версия недоступна') => {
  if (!x) throw Error(msg)
}
const label = (s) =>
  String(s ?? '')
    .trim()
    .slice(0, 32)
export async function library(db, pool) {
  const { q, tx } = db
  await tx(async () => {
    for (const def of [
      'species(id text primary key,name text,fav boolean default false,arch boolean default false,legacy boolean default false)',
      'model_blobs(hash text,data jsonb,primary key(uid,hash))',
      "species_versions(id text primary key,family text references species on delete cascade,num int,hash text,created bigint,note text default '',arch boolean default false,fav boolean default false,origin text,generation int,experiment text,fitness jsonb,unique(family,num))",
      'version_parents(child text references species_versions on delete cascade,parent text references species_versions on delete cascade,primary key(child,parent))',
      'publications(node text primary key references species_versions on delete cascade,version int,active boolean default true,unique(uid,version))',
      'version_evaluations(node text references species_versions on delete cascade,scenario int,result jsonb,primary key(node,scenario))',
      'training_reports(node text primary key references species_versions on delete cascade,data jsonb)',
      'library_requests(request text,response jsonb,primary key(uid,request))',
    ])
      await q(
        'create table if not exists ' +
          def.replace('(', '(uid text references accounts on delete cascade,'),
      )
  })
  async function list(uid) {
    const families = await q('select id,name,fav,arch,legacy from species where uid=$1', uid)
    const nodes = await q(
      `select (select data from training_reports where node=v.id) training,v.id,family,num,created::float8 created,note,v.arch,v.fav,origin,generation,version pub,active,b.data->'spec' spec,
 coalesce((select jsonb_agg(parent) from version_parents where child=v.id),'[]') parents
 from species_versions v join model_blobs b using(uid,hash) left join publications p on p.node=v.id where v.uid=$1 order by generation,created,num`,
      uid,
    )
    return { families, nodes }
  }
  async function add(uid, model, parent, newName, origin, old = null) {
    const normalized = structuredClone(model)
    normalized.spec.population = normalized.spec.seeded = 1
    delete normalized.spec.removed
    const hash = digest(normalized)
    if (parent && !newName) {
      const [same] = await q(
        'select v.id from species_versions v where uid=$1 and family=$2 and hash=$3 and (id=$4 or exists(select 1 from version_parents where child=v.id and parent=$4)) and not arch',
        uid,
        parent.family,
        hash,
        parent.id,
      )
      if (same) return same.id
    }
    const id = randomUUID(),
      family = !parent || newName ? randomUUID() : parent.family
    if (family !== parent?.family)
      await q(
        'insert into species(uid,id,name,legacy) values($1,$2,$3,$4)',
        uid,
        family,
        label(newName || model.spec.name) || 'Вид',
        old > 0,
      )
    await q(
      'insert into model_blobs values($1,$2,$3) on conflict do nothing',
      uid,
      hash,
      JSON.stringify(model),
    )
    await q(
      'insert into species_versions(uid,id,family,num,hash,created,origin,generation) select $1,$2,$3,coalesce(max(num),0)+1,$4,$5,$6,$7 from species_versions where family=$3',
      uid,
      id,
      family,
      hash,
      Date.now(),
      origin,
      (parent?.generation ?? -1) + 1,
    )
    if (parent) await q('insert into version_parents values($1,$2,$3)', uid, id, parent.id)
    if (old !== null)
      await q('insert into publications(uid,node,version) values($1,$2,$3)', uid, id, old)
    return id
  }
  async function migrate(uid) {
    const missing = await q(
      'select m.* from models m left join publications p using(uid,version) where p.node is null and ($1::text is null or m.uid=$1) order by version',
      uid,
    )
    if (missing.length)
      await tx(async () => {
        for (const r of missing)
          await add(r.uid, r.data, null, null, r.version ? 'legacy' : 'factory', r.version)
      })
  }
  await migrate(null)
  await q(`insert into version_evaluations(uid,node,scenario,result)
 select p.uid,p.node,(r->>'scenario')::int,r from proofs t
 cross join lateral jsonb_array_elements(t.data) r
 join publications p on p.uid=t.uid and p.version=(r->>'version')::int
 where r ? 'scenario' on conflict do nothing`)
  async function node(uid, id) {
    const [v] = await q(
      'select v.*,b.data,p.version pub,p.active from species_versions v join model_blobs b using(uid,hash) left join publications p on v.id=p.node where v.uid=$1 and v.id=$2',
      uid,
      id,
    )
    check(v)
    return v
  }
  async function canPublish(uid) {
    await migrate(uid)
    check(
      +(await q('select count(*) n from publications where uid=$1 and active', uid))[0].n < 32,
      'Лимит 32 активных публикации. Сними одну с публикации.',
    )
  }
  async function command(uid, m, after) {
    await migrate(uid)
    const { action, id, request } = m
    if (action === 'list') return list(uid)
    if (action === 'read') return (await node(uid, id)).data
    check(typeof request === 'string' && /^[\w-]{8,80}$/.test(request), 'Нужен номер операции')
    const [done] = await q(
      'select response from library_requests where uid=$1 and request=$2',
      uid,
      request,
    )
    if (done) return done.response
    const commit = async (result) => {
      await q('insert into library_requests values($1,$2,$3)', uid, request, JSON.stringify(result))
      await after?.(result)
      return result
    }
    const profile = await pool.info(uid)
    const v = id ? await node(uid, id) : null
    if (action === 'publish') {
      check(v && !v.arch)
      const [report] = await q('select data from training_reports where node=$1 and uid=$2', id, uid)
      if (report?.data.risk && m.confirmRisk !== true)
        throw Error('Подтверди публикацию версии с риском потери навыков')
      unpack(v.data, profile.tech)
      if (!v.active) await canPublish(uid)
      if (v.pub != null)
        return tx(async () => {
          await q('update publications set active=true where node=$1', id)
          return commit({ pub: v.pub })
        })
      const pub = profile.versions.length
      await pool.command(uid, 'model', v.data, null, async () => {
        await q('insert into publications(uid,node,version) values($1,$2,$3)', uid, id, pub)
        await commit({ pub })
      })
      return { pub }
    }
    return tx(async () => {
      if (action === 'save') {
        const model = JSON.parse(exportModel(unpack(m.model, profile.tech)))
        model.spec.population = model.spec.seeded = 1
        delete model.spec.removed
        check(!v?.arch)
        const origin = ['training', 'copy', 'import', 'manual'].includes(m.origin) ? m.origin : 'manual'
        const child = await add(uid, model, v, label(m.newName), origin)
        if (child !== v?.id && origin === 'training' && typeof m.training?.summary === 'string') {
          await q(
            'insert into training_reports(uid,node,data) values($1,$2,$3) on conflict do nothing',
            uid,
            child,
            JSON.stringify({
              risk: m.training.risk === true,
              summary: m.training.summary.slice(0, 1200),
            }),
          )
        }
        return commit({ id: child })
      }
      if (action === 'family') {
        const { nodes, families } = await list(uid)
        const f = families.find((x) => x.id === m.family)
        check(f)
        const members = nodes.filter((n) => n.family === f.id)
        if (m.name) check(!members.some((x) => x.pub === 0), 'Заводское имя неизменно')
        if (m.arch === true) check(!members.some((x) => x.active), 'Сначала сними публикации')
        if (m.arch != null)
          await q('update species_versions set arch=$1 where family=$2', !!m.arch, f.id)
        await q(
          'update species set name=$2,fav=$3,arch=$4 where id=$1',
          f.id,
          label(m.name) || f.name,
          m.fav ?? f.fav,
          m.arch ?? f.arch,
        )
      } else {
        check(v)
        if (action === 'unpublish') {
          check(
            v.pub > 0 && !(profile.fleetVersions?.includes(v.pub) ?? profile.slots.some(s => s.version === v.pub)),
            'Сначала отзови группу в экспедиции',
          )
          await q('update publications set active=false where node=$1', id)
        } else if (action === 'merge') {
          const target = await node(uid, m.target)
          check(
            !target.arch &&
              target.family !== v.family &&
              (await q('select legacy from species where id=$1', v.family))[0].legacy,
          )
          await q(
            'update species_versions set family=$2,num=(select max(num)+1 from species_versions where family=$2) where id=$1',
            id,
            target.family,
          )
          await q(
            'delete from species where id=$1 and not exists(select 1 from species_versions where family=$1)',
            v.family,
          )
        } else if (action === 'meta') {
          if (m.arch === true) check(!v.active, 'Сначала сними публикацию')
          await q(
            'update species_versions set note=$2,arch=$3,fav=$4 where id=$1',
            id,
            String(m.note ?? v.note).slice(0, 240),
            m.arch ?? v.arch,
            m.fav ?? v.fav,
          )
          if (m.arch === false) await q('update species set arch=false where id=$1', v.family)
        } else throw Error('Нет команды')
      }
      return commit({ ok: true })
    })
  }
  return {
    command,
    canPublish,
    migrate,
    // Publication ids address models in the simulation. The number visible to
    // the player belongs to the family and can skip unpublished revisions.
    async versionNumbers(uid) {
      const rows = await q(
        'select p.version,v.num from publications p join species_versions v on v.id=p.node where p.uid=$1',
        uid,
      )
      return Object.fromEntries(rows.map(({version,num}) => [version,num]))
    },
    async checkActive(uid, version) {
      await migrate(uid)
      check(
        (await q('select active from publications where uid=$1 and version=$2', uid, version))[0]
          ?.active,
        'Версия снята с публикации',
      )
    },
  }
}
