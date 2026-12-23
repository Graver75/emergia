import { expect, test } from 'vitest'
import { serialize } from 'node:v8'
import { newArena, join, deploy, frame } from '../src/beta/arena'
import { coverage, unitSight } from '../src/beta/visibility'
import { Survey, project, visibleLoot } from '../server/fog.mjs'

function setup() {
  const a = newArena(71831, 'cradle')
  const p = join(a,'cartographer','Рой')
  const other = join(a,'outsider','Сосед')
  deploy(a,p,0,1)
  deploy(a,other,0,1)
  const [unit, foreign] = a.w.tanks
  Object.assign(a.map.bases[0],{x:600,y:600})
  Object.assign(a.map.bases[1],{x:2300,y:2300})
  Object.assign(unit,{x:600,y:600})
  Object.assign(foreign,{x:2300,y:2300})
  const survey = new Survey(a)
  return {a,p,unit,other,foreign,survey}
}

test('coverage wraps over every seam and includes the boundary, with a no-ring fallback',()=>{
  const visible = coverage(4096,[{x:4,y:4,r:64}])
  expect(visible(4090,4090)).toBe(true)
  expect(visible(4,4036)).toBe(true)
  expect(visible(4,4035)).toBe(false)
  expect(unitSight({inputs:['body'],kit:{ring:400}})).toBe(64)
  expect(unitSight({inputs:['ring'],kit:{ring:120}})).toBe(120)
})

test('the chart remembers only seen crystals, walls, nests and base names, independently per colony',()=>{
  const {a,p,other,unit,survey}=setup()
  const at = {x:2300,y:2300}
  const wall = Math.floor(at.y/32)*128+Math.floor(at.x/32)
  a.w.walls = [wall]
  const chart = new Survey(a)
  a.w.ores = [{id:1,chunks:[{...at,core:true},{x:2316,y:2300},{x:2480,y:2300}]}]
  a.w.living.nests = [{...at,id:2,stock:5}]
  chart.observe(a,p)
  const initial = chart.scene(a)
  expect(initial.map.recipe).toBeUndefined()
  expect(initial.walls).toEqual([])
  expect(initial.map.bases[1]).toBeUndefined()
  expect(initial.ores).toHaveLength(0)
  expect(initial.fog.sources[0].r).toBe(360)
  expect(initial.fog.nests).toHaveLength(0)
  chart.delta()
  Object.assign(unit,at)
  chart.observe(a,p)
  const added=chart.delta()
  expect(added.walls).toEqual([wall])
  expect(added.bases[1].name).toBe(other.name)
  expect(added.veins[0].chunks).toEqual([at,{x:2316,y:2300}])
  expect(added.nests[0].stock).toBe(5)
  Object.assign(unit,a.map.bases[0])
  chart.observe(a,p)
  chart.delta()
  other.name='Смена'
  a.w.living.nests[0].stock=8
  a.w.ores[0].chunks.shift()
  a.w.terrain.revision++
  chart.observe(a,p)
  expect(Object.keys(chart.delta())).toEqual(['sources'])
  const restored = new Survey(a,chart.save())
  restored.observe(a,p)
  expect(restored.scene(a).map.bases[1].name).toBe('Сосед')
  expect(restored.scene(a).fog.nests[0].stock).toBe(5)
  expect(restored.scene(a).ores[0].chunks).toHaveLength(2)
  expect(restored.scene(a).fog.mask).not.toEqual(initial.fog.mask)
  survey.observe(a,p)
  expect(survey.scene(a).fog.mask).toEqual(initial.fog.mask)
  Object.assign(unit,at)
  restored.observe(a,p)
  const fresh = restored.delta()
  expect(fresh.nests[0].stock).toBe(8)
  expect(fresh.bases[1].name).toBe('Смена')
  expect(fresh.veins[0].chunks).toEqual([{x:2316,y:2300}])
})

test('a legacy chart forgets a former home without revealing its new occupant through fog', () => {
  const { a, p, other, unit, survey } = setup()
  survey.observe(a, p)
  const old = { ...a.map.bases[1], name: p.name }
  const neighbor = { ...a.map.bases[2], name: 'Earlier sighting' }
  const legacy = { ...survey.chart, bases: [null, old, neighbor] }
  delete legacy.homeIndex
  const chart = new Survey(a, serialize(legacy))
  expect(chart.previousBase(p)).toBe(1)
  chart.observe(a, p)
  const bases = chart.scene(a).map.bases
  expect(bases[0].name).toBe(p.name)
  expect(bases[1]).toBeNull()
  expect(bases[2]).toEqual(neighbor)
  expect(chart.delta().bases).toEqual(bases)
  const restored = new Survey(a, chart.save())
  expect(restored.previousBase(p)).toBe(0)
  expect(restored.scene(a).map.bases[1]).toBeNull()
  Object.assign(unit, a.map.bases[1])
  restored.observe(a, p)
  expect(restored.delta().bases[1].name).toBe(other.name)
})

test('lesson import remembers observed crystals but never exports unseen sources or foreign data',()=>{
  const {a,p,survey,unit}=setup()
  expect(survey.lesson(a,p,true)).toBeNull()
  const home={x:600,y:600}, away={x:2300,y:2300}, hidden={x:3000,y:3000}
  a.map.regions=[{...away,kind:4,r:160,secret:'internal'},{...hidden,kind:2,r:64}]
  a.w.terrain.sources=[away,hidden].map(q=>({...q,local:false,period:510,capacity:8,
    origin:'oasis',r:120,next:a.w.ticks+310,secret:'internal'}))
  a.w.ores=[{id:64,chunks:[{...away,core:true,wear:18},hidden]}]
  a.w.loot=[{...away,ambient:true},{...home,amount:0.2,ambient:false,source:8},
    {...home,spores:1},{...home,lure:true}]
  Object.assign(unit,away)
  survey.observe(a,p)
  Object.assign(unit,home)
  a.w.ores=[]
  a.w.terrain.revision++
  survey.observe(a,p)
  const chart=survey.lesson(a,p,true)
  expect(chart.loot).toEqual([{...home,amount:0.2,ambient:false}])
  expect(chart.ores).toEqual([{id:64,chunks:[away]}])
  expect(chart.regions).toEqual([{...away,kind:4,r:160}])
  expect(chart.sources).toEqual([{...away,local:false,period:510,capacity:8,origin:'oasis',r:120,next:310}])
  expect(JSON.stringify(chart)).not.toMatch(/internal|wear|key|Сосед|secret|slots|models|seed|recipe|nests|spores/)
  const restored=new Survey(a,survey.save())
  a.map.bases[0]=hidden
  const archived=restored.lesson(a,p)
  expect(archived.home).toEqual(home)
  expect(archived.loot).toEqual([])
  expect(archived.sources).toEqual(chart.sources)
  expect(archived.ores).toEqual(chart.ores)
})

test('a surveyed biome keeps its visible edge and a moving resource keeps its velocity',()=>{
  const {a,p,survey}=setup()
  const edge={x:1040,y:600,kind:4,r:160}
  a.map.regions=[edge]
  const moving={x:670,y:600,ambient:false,vx:3,vy:-2,amount:.5}
  a.w.loot=[moving]
  survey.observe(a,p)
  const chart=survey.lesson(a,p,true)
  expect(chart.regions).toEqual([edge])
  expect(chart.loot).toEqual([moving])
})

test('a later colony keeps its own launch heading on a dormant map',()=>{
  const {a, other, foreign, survey}=setup()
  survey.observe(a, other)
  const live=survey.lesson(a, other, true)
  expect(live.launchAngles).toHaveLength(1)
  expect(50*Math.cos(live.launchAngles[0])).toBeCloseTo(foreign.vx,6)
  expect(50*Math.sin(live.launchAngles[0])).toBeCloseTo(foreign.vy,6)
  const restored=new Survey(a,survey.save())
  expect(restored.lesson(a,{name:other.name}).launchAngles).toEqual(live.launchAngles)
})

test('reconnecting with two self markers keeps only the active base and all exploration', () => {
  const { a, p, survey } = setup()
  survey.observe(a, p)
  const before = survey.scene(a)
  const chart = new Survey(a, serialize({
    ...survey.chart,
    bases: [before.map.bases[0], { ...a.map.bases[1], name: p.name }],
  }))
  chart.observe(a, p)
  const restored = new Survey(a, chart.save()).scene(a)
  expect(restored.map.bases).toEqual([before.map.bases[0], null])
  expect(restored.fog.mask).toBe(before.fog.mask)
})

test('current visibility filters other players, projectiles, organisms, meteors and moving spores',()=>{
  const {a,p,survey,unit}=setup()
  const here={x:610,y:610}, far={x:2300,y:2300}
  a.w.livingEvents = [here, far].map((p, i) => ({
    ...p, type: 'drill', tick: a.w.ticks, eventId: i + 1, unit: 123, ore: 456, spores: 1,
  }))
  const state=frame(a)
  state.living.nests=state.living.meteors=state.living.mobs=[here,far]
  state.sporeLoot=state.shots=[[610,610],[2300,2300]]
  state.players[1].pilot=far
  function view(){
    survey.observe(a,p)
    return project(state,survey.delta(),0,a.w.side)
  }
  expect(view().tanks).toHaveLength(1)
  Object.assign(unit,far)
  const near=view()
  expect(near.tanks).toHaveLength(2)
  expect(near.oreBreaks).toHaveLength(2)
  expect(near.players[1].pilot).toEqual(far)
  expect(near.players[1].bank).toBeUndefined()
  Object.assign(unit,here)
  const hidden=view()
  expect(hidden.tanks).toHaveLength(1)
  expect(hidden.players[1].pilot).toBeUndefined()
  expect(hidden.living.mobs).toEqual([here])
  expect(hidden.living.nests).toEqual([here])
  expect(hidden.living.meteors).toEqual([here])
  expect(hidden.shots).toEqual([[610,610]])
  expect(hidden.sporeLoot).toEqual([[610,610]])
  expect(hidden.oreBreaks).toEqual([{...here, tick: a.w.ticks}])
})

test('stationary material enters and leaves the stream solely from moving sight',()=>{
  const items = new Map([[7,[7,50,999]],[8,[8,2000,2000]]])
  const see = (x,last) => visibleLoot(items,last,4096,[{x,y:999,r:64}])
  const a=see(10)
  expect(a.diff).toEqual([[7,50,999]])
  expect(see(5,a.visible).diff).toEqual([])
  const b=see(190,a.visible)
  expect(b.gone).toEqual([7])
  expect(see(5,b.visible).diff).toEqual(a.diff)
  expect(see(5,a.visible).gone).toEqual([])
})
