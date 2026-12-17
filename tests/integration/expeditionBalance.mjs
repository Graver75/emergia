// Bundle both revisions in memory. Run from repository root with node.
import { build } from 'esbuild'
import { execFileSync } from 'node:child_process'
import { relative } from 'node:path'
import assert from 'node:assert/strict'
const baseline = process.argv[2] || '035c765'
const contents = `
import {newArena,join,deploy,step,publish} from './src/beta/arena'
import {control,position} from './src/beta/operator'
import {starter,research} from './src/beta/policy'
export function run(seed,kind){
 const a=newArena(seed),p=join(a,'a','A')
 p.tech=research.map(t=>t.id)
 const model=structuredClone(starter)
 if(kind==='light')Object.assign(model.spec.kit,{radius:12,hull:6})
 if(kind==='heavy')Object.assign(model.spec.kit,{core:9000,hull:24,ring:320,thrust:450,hz:20})
 publish(p,model)
 deploy(a,p,kind==='light'||kind==='heavy'?1:0,kind==='offline'?8:3)
 if(kind==='pilot')control(a,p,'driver',{op:'operator',action:'launch',x:0,y:0})
 for(let i=0;i<3600;i++){
  const op=position(p)
  if(op&&i%10===0){
   const t=a.w.tanks[0]
   control(a,p,'driver',{op:'operator',action:'move',x:Math.sign((t?.x??0)-op.x),y:Math.sign((t?.y??0)-op.y)})
  }
  step(a)
 }
 return [p.total,p.bank,a.events?.filter(e=>e[1].endsWith('death')).length||0]
}`
async function version(old) {
  const result = await build({
    stdin: { contents, resolveDir: process.cwd() },
    bundle: true,
    format: 'cjs',
    platform: 'node',
    write: false,
    plugins: old
      ? [
          {
            name: 'previous',
            setup(b) {
              b.onLoad({ filter: /\.ts$/ }, ({ path }) => ({
                loader: 'ts',
                contents: execFileSync(
                  'git',
                  ['show', baseline + ':' + relative(process.cwd(), path).replaceAll('\\', '/')],
                  { encoding: 'utf8' },
                ),
              }))
            },
          },
        ]
      : [],
  })
  const mod = {}
  new Function('module', result.outputFiles[0].text)(mod)
  return mod.exports.run
}
const original = await version(true),
  current = await version(false)
for (const kind of ['factory', 'light', 'heavy', 'pilot', 'offline']) {
  const sums = [0, 0, 0, 0]
  for (let i = 0; i < 30; i++) {
    const seed = 71831 + i
    const [old] = original(seed, kind),
      [income, bank, deaths] = current(seed, kind)
    if (kind !== 'pilot') assert.equal(income, old)
    assert(bank >= 0)
    for (const [index, n] of [old, income, bank, deaths].entries()) sums[index] += n
  }
  console.log(
    kind,
    'old, new, bank, deaths per minute',
    sums.map((n) => (n / 30).toFixed(3)),
  )
}
