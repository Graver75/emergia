import { gzip } from 'node:zlib'
import { promisify } from 'node:util'
const compress = promisify(gzip)
const clean = (s, max) =>
  String(s ?? '')
    .trim()
    .slice(0, max)
export async function episodes({ q }, pool, lib) {
  await q(
    'create table if not exists episodes(uid text references accounts on delete cascade,id text,created bigint,meta jsonb,tape bytea,primary key(uid,id))',
  )
  return async (uid, m) => {
    const { id, action } = m
    const call = (name) => pool.active.get(uid)?.call(name, uid, { tank: m.tank })
    if (action === 'fallen') return (await call('fallen')) ?? []
    if (action === 'list') {
      const rows = await q(
        "select id,created::float8 created,meta - 'rocks' as meta,octet_length(tape) bytes from episodes where uid=$1 order by created desc",
        uid,
      )
      const versions = new Map(
        (await q('select id,family,num from species_versions where uid=$1', uid)).map((x) => [x.id, x]),
      )
      for (const { meta } of rows) {
        const node = versions.get(meta.parent)
        meta.family = node?.family
        meta.num = node?.num
        if (meta.exam) meta.exam.family = meta.family
      }
      return rows
    }
    if (typeof id !== 'string' || !/^[-\w]{8,64}$/.test(id)) throw Error('Неверный номер записи')
    const [row] = await q(
      "select meta - 'rocks' as meta, (select num from species_versions v where v.uid=$1 and v.id=episodes.meta->>'parent') as num" +
        (action === 'read' ? ',tape' : '') +
        ' from episodes where uid=$1 and id=$2',
      uid,
      id,
    )
    if (row) row.meta.num = row.num
    if (action === 'save') {
      if (row) return row.meta
      const [quota] = await q(
        'select count(*) n,sum(octet_length(tape)) bytes from episodes where uid=$1',
        uid,
      )
      if (+quota.n >= 30) throw Error('В архиве 30 эпизодов. Освободи место в «Эпизодах».')
      if (m.decisionTick != null && m.arena != null && pool.active.get(uid)?.id !== m.arena)
        throw Error('Открыта другая экспедиция.')
      const clip = await call('clip')
      if (!clip) throw Error('Экспедиция завершена')
      const { tank, start, end, dead, world } = clip
      const version = clip.actors[tank].version
      // A diagnostic may have been open longer than the rolling recorder.
      // Never spend a player's archive slot on a clip without the decision.
      if (m.decisionTick != null && (
        !Number.isSafeInteger(m.decisionTick) || m.decisionTick < start || m.decisionTick > end ||
        m.version !== version ||
        !clip.frames.some(f => f.k === m.decisionTick && f.commands.some(row => row[0] === tank && row[2]))
      )) throw Error('Выбранного решения уже нет в записи. Выбери новый момент.')
      const node = (await lib.command(uid, { action: 'list' })).nodes.find((x) => x.pub === version)
      const parent = node?.id
      if (!parent) throw Error('Не найдена версия вида')
      const path = clip.frames
        .filter((f) => f.k >= start)
        .flatMap((f) => f.poses.filter((t) => t[0] === tank))
      let idle = 0,
        stuck,
        delivery,
        hit,
        prev
      for (const [i, t] of path.entries()) {
        idle = t[6] < 3 ? idle + 1 : 0
        if (idle === 30) stuck = i - 29
        if (prev && (prev[4] || prev[8]) && !(t[4] || t[8]) && t[5] > 0) delivery = i
        if (prev && prev[5] - t[5] >= 1) hit = i
        prev = t
      }
      const at = dead ? path.length : (stuck ?? hit ?? delivery)
      const title = dead
        ? 'Гибель юнита'
        : stuck != null
          ? path[stuck][4] || path[stuck][8]
            ? 'Остановка с грузом'
            : 'Возможное застревание'
          : hit != null
            ? 'Получен урон'
            : delivery != null
              ? 'Доставка'
              : 'Поиск материала'
      const meta = {
        title,
        kind: title,
        goal:
          dead || (hit != null && stuck == null)
            ? 'survive'
            : stuck != null
              ? 'escape'
              : delivery != null
                ? 'home'
                : 'free',
        at: Math.max(0, Math.min(end - start, (at ?? 0) * 6 - 180)),
        parent,
        family: node.family,
        num: node.num,
        version,
        name: clip.models[version].spec.name,
        seconds: (end - start + 1) / 60,
        tank,
        side: world.side,
        path: path.filter((_, i) => i % 5 === 0).map((t) => t.slice(1, 3)),
      }
      const tape = await compress(
        JSON.stringify(clip, (_, v) => (ArrayBuffer.isView(v) ? Array.from(v) : v)),
        { level: 3 },
      )
      if (+quota.bytes + tape.length > 104857600) throw Error('Недостаточно места в архиве (100 МБ)')
      await q(
        'insert into episodes values($1,$2,$3,$4,$5)',
        uid,
        id,
        Date.now(),
        JSON.stringify(meta),
        tape,
      )
      return meta
    }
    if (!row) throw Error('Запись недоступна')
    if (action === 'read') return { data: Buffer.from(row.tape).toString('base64') }
    if (action === 'delete' && row.meta.exam && !m.removeExam)
      throw Error('Подтверди удаление обязательной проверки')
    if (action === 'delete') {
      await q('delete from episodes where uid=$1 and id=$2', uid, id)
      return {}
    }
    const meta = row.meta
    if (action === 'exam') {
      if (!(await pool.info(uid)).tech.includes('exams'))
        throw Error('Нужно исследование обязательных проверок')
      if (m.remove) delete meta.exam
      else {
        const { goal, start, end, target } = m
        if (
          !['escape', 'home', 'collect', 'find', 'marker', 'detour', 'survive'].includes(goal) ||
          !Number.isInteger(start) ||
          !Number.isInteger(end) ||
          start < 0 ||
          end <= start ||
          end >= Math.round(meta.seconds * 60) ||
          !Number.isFinite(target) ||
          target < 1 ||
          target > 4096
        )
          throw Error('Выбери цель, интервал и порог')
        const [v] = await q(
          'select family from species_versions where id=$1 and uid=$2',
          meta.parent,
          uid,
        )
        const [count] = await q(
          "select count(*) n from episodes where uid=$1 and id<>$2 and meta->'exam'->>'family'=$3",
          uid,
          id,
          v.family,
        )
        if (+count.n >= 8) throw Error('У вида уже 8 проверок')
        meta.exam = { family: v.family, goal, start, end, target, only: !!m.only }
      }
    } else if (action === 'edit') {
      if (m.title) meta.title = clean(m.title, 64) || meta.title
      if (typeof m.note === 'string') meta.note = clean(m.note, 500)
      if (typeof m.pin === 'boolean') meta.pin = m.pin
    } else if (action === 'link') {
      const [child] = await q(
        'select v.id from species_versions v join version_parents p on p.child=v.id where v.uid=$1 and v.id=$2 and p.parent=$3',
        uid,
        m.child,
        meta.parent,
      )
      if (!child) throw Error('Нужна новая дочерняя версия')
      meta.result = { child: m.child, goal: clean(m.goal, 40), summary: clean(m.summary, 350) }
    } else throw Error('Нет команды')
    await q('update episodes set meta=$3 where uid=$1 and id=$2', uid, id, JSON.stringify(meta))
    return meta
  }
}
