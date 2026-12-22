import type { Point } from '../engine/state'
import type { Region } from '../engine/maps'
import type { Nest } from '../engine/living'
import type { Sight } from './operatorView'
import { fogCell } from './visibility'
import { geometry } from '../engine/geometry'

type Vein = { id: number; chunks: Point[] }
type Base = Point & { name?: string }
type Update = {
  sources: Sight[]
  mask?: string
  cells?: number[]
  walls?: number[]
  regions?: Region[]
  bases?: (Base | null)[]
  veins?: Vein[]
  nests?: Nest[]
}
export type Scene = {
  map: { bases: (Base | null)[]; regions: Region[] }
  walls: number[]
  ores: Vein[]
  side: number
  fog?: Update
}

// One alpha texture for the whole torus. Updating pixels in a small typed
// array avoids reading back the canvas or compositing full-screen layers.
export class Exploration {
  private mask = document.createElement('canvas')
  private memory: Uint8ClampedArray
  private pixels: ImageData
  private explored: Uint8Array
  private tiles = new Set<number>()
  private revision = 0
  private invalid = true
  private n: number
  private side: number
  sources: Sight[] = []
  nests: Nest[] = []

  constructor(scene: Scene) {
    this.side = scene.side
    const n = this.n = scene.side / fogCell
    this.explored = new Uint8Array(n * n)
    this.mask.width = this.mask.height = n * 2
    this.pixels = new ImageData(this.mask.width,this.mask.height)
    this.memory = new Uint8ClampedArray(this.pixels.data.length)
    for (let i=0;i<this.memory.length;i+=4) {
      this.memory[i] = 6
      this.memory[i+1] = 17
      this.memory[i+2] = 29
      this.memory[i+3] = 255
    }
    const bits = atob(scene.fog!.mask!)
    for (let k=0;k<n*n;k++)
      if (bits.charCodeAt(k >> 3) & (1 << (k & 7))) this.mark(k)
    this.update(scene, scene.fog!)
  }

  private mark(k:number) {
    const x = k % this.n, y = Math.floor(k / this.n)
    this.explored[k] = 1
    this.tiles.add((y >> 5) * 128 + (x >> 5))
    const stride = 4*this.mask.width, offset = 2*y*stride+8*x+3
    this.memory[offset] = this.memory[offset+4] = 148
    this.memory[offset+stride] = this.memory[offset+stride+4] = 148
    this.revision++
    this.invalid = true
  }

  hasTile = (x:number,y:number) => this.tiles.has((y >> 9) * 128 + (x >> 9))

  percent() {
    return (100*this.revision/this.explored.length).toFixed(1).replace('.',',')
  }

  radar() {
    return {sources:this.sources, explored:this.explored, revision:this.revision}
  }

  update(scene: Scene, data: Update) {
    if (data.cells) for(const k of data.cells) if(!this.explored[k]) this.mark(k)
    // A unit moving entirely within the base or operator's coverage does
    // not change the outline. Keep the cached texture in that case.
    const { delta } = geometry(this.side)
    const next = data.sources.filter((s,i,all) => {
      for (let j=0;j<Math.min(2,i);j++) {
        const a=all[j], gap=a.r-s.r
        if (gap>=0 && delta(a.x-s.x)**2+delta(a.y-s.y)**2 <= gap*gap) return false
      }
      return true
    })
    if (this.sources.length !== next.length || next.some((s,i) => {
      const old = this.sources[i]
      return s.x !== old.x || s.y !== old.y || s.r !== old.r
    })) this.invalid = true
    this.sources = next
    if (data.bases) scene.map.bases = data.bases
    if (data.nests) this.nests = data.nests
    // Scene and first delta can overlap on reconnect.
    if (data.walls) {
      const known = new Set(scene.walls)
      for (const k of data.walls) if (!known.has(k)) scene.walls.push(k)
    }
    if (data.regions) {
      for (const z of data.regions) {
        if (!scene.map.regions.some(p => p.x === z.x && p.y === z.y && p.kind === z.kind))
          scene.map.regions = [...scene.map.regions,z]
      }
    }
    if (data.veins) {
      const known = new Map(scene.ores.map(v => [v.id,v]))
      for (const v of data.veins) {
        if (v.chunks.length) known.set(v.id,v)
        else known.delete(v.id)
      }
      scene.ores = [...known.values()]
    }
  }

  draw(ctx: CanvasRenderingContext2D) {
    if (this.invalid) {
      this.invalid = false
      const {width:n,data} = this.pixels
      data.set(this.memory)
      const scale = n/this.side
      for (const s of this.sources) {
        const r = s.r*scale
        if (!r) continue
        const cx = s.x*scale-.5, cy=s.y*scale-.5
        const inner = (r - Math.min(24*scale,r*.23))**2
        const feather = 1/(r*r-inner)
        for(let y=Math.ceil(cy-r);y<=cy+r;y++) {
          const row = ((y+n)%n)*n, dy2=(y-cy)**2
          const half = Math.sqrt(Math.max(0,r*r-dy2))
          for(let x=Math.ceil(cx-half);x<=cx+half;x++) {
            const i = 4*(row+(x+n)%n)+3, d=(x-cx)**2+dy2
            data[i] = d<=inner ? 0 : Math.min(data[i],this.memory[i]*(d-inner)*feather)
          }
        }
      }
      this.mask.getContext('2d')!.putImageData(this.pixels,0,0)
    }
    ctx.drawImage(this.mask,0,0,this.side,this.side)
  }
}
