import { catalogBase, type Spec } from './net'

// Ordered observations use the same point, target and relative bearing channels
// as unit policies. No map coordinates or player model data enter these nets.
function model(name: string, wires: number[], width: number, outputs: string[]): Spec {
  return {
    name,
    population: 1,
    color: [163, 128, 255],
    wires,
    inputs: [...new Set(wires.map((i) => catalogBase.wires[i].group))],
    hidden: [width],
    activations: ['tanh'],
    outputs,
  }
}

export const migoModels = {
  // Target present, horizontal bearing in the field of view, transverse velocity.
  turret: model('Ми-Го · Турель', [62, 67, 91], 12, ['turn', 'fire']),
  // Nest range and direction, visible target, range and direction.
  hunter: model('Ми-Го · Охотник', [94, 95, 96, 87, 88, 89, 90], 20, ['fx', 'fy', 'fire']),
  // Position of the ruins relative to the repairer.
  repairer: model('Ми-Го · Ремонтник', [94, 95, 96], 8, ['fx', 'fy', 'heal']),
  // Formation waypoint, visible opponent and signed steering error.
  scout: model('Ми-Го · Дозорный', [95, 96, 62, 67], 20, ['fx', 'fy', 'turn', 'fire']),
}
export type MigoKind = keyof typeof migoModels
export const migoPeriod = 6
export const turretField = 0.38
export const turretRate = 4.8
export const huntRadius = 100
export const sightRange = 305
