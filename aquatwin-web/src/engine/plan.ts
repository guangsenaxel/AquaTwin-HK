import type { Action, Terrain } from './types.ts'

/** 这条格边上没有墙 */
export const NO_WALL = -1000
export const SPIN_UP_MIN = 5

/** 方案落到网格上：每条格边的墙顶高程（east 是东侧格边，south 是南侧格边），以及每个出口的门槛。 */
export interface Walls { east: Float64Array; south: Float64Array; sills: number[] }

export function wallsOf(t: Terrain, actions: Action[] = []): Walls {
  const n = t.nx * t.nz
  const walls = [new Float64Array(n).fill(NO_WALL), new Float64Array(n).fill(NO_WALL)], sills = t.exits.map((e) => e.sillM)
  for (const [k, r, c, top] of t.walls) walls[k][r * t.nx + c] = top
  for (const { siteId, level } of actions) {
    const site = t.sites.find((s) => s.id === siteId)
    if (!site) throw new Error('未知的措施：' + siteId)
    const value = site.levels[level]
    if (value === undefined) throw new Error(`${site.name}没有第 ${level} 档`)
    if (!level) continue
    if (site.kind === 'sill') t.exits.forEach((e, i) => { if (site.exits!.includes(e.id)) sills[i] = Math.max(sills[i], value + e.offsetM) })
    else if (site.kind === 'gap') for (const [k, r, c] of site.faces!.slice(0, Math.round(value / t.cellM))) walls[k][r * t.nx + c] = NO_WALL
    else for (const [k, r, c, foot] of site.faces!) { const i = r * t.nx + c; walls[k][i] = Math.max(walls[k][i], foot + value) }
  }
  return { east: walls[0], south: walls[1], sills }
}
