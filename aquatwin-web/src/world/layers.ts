import { NO_WALL, type Walls } from '../engine/plan.ts'
import type { Terrain } from '../engine/types.ts'

/** 网络输入图层，与 ../aquatwin-model/world.py 的 Maps 逐项对应。高程都减去 15 m。 */
export const DATUM = 15, WEIR = 1.7
export const SITE_LAYERS = 11, PLAN_LAYERS = 3
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

export function siteLayers(t: Terrain) {
  const { nx, nz } = t, n = nx * nz, F = () => new Float32Array(n)
  const shut = [F(), F()], base = [F(), F()], slope = [F(), F()], z = F(), open = F().fill(1), catchCells = F(), weir = F(), feed = F(), edge = F(), low = F()
  for (const i of t.building) open[i] = 0
  for (let i = 0; i < n; i++) if (open[i]) { z[i] = t.groundM[i] - DATUM; catchCells[i] = t.catchCells[i] }
  for (const e of t.exits) weir[e.row * nx + e.col] = WEIR * e.widthM
  for (const [i, share] of t.inflow) feed[i] = share / t.cellM ** 2
  for (let r = 0, i = 0; r < nz; r++) for (let c = 0; c < nx; c++, i++) {
    ;[[c + 1 < nx, i + 1], [r + 1 < nz, i + nx]].forEach(([inside, j], k) => {
      const other = inside ? z[j as number] : 0
      shut[k][i] = inside && open[i] && open[j as number] ? 0 : 1 // 建筑和窗口边不能过水
      base[k][i] = Math.max(z[i], other)
      slope[k][i] = shut[k][i] ? 0 : clamp(other - z[i], -1, 1)
    })
    edge[i] = r === 0 || c === 0 || r === nz - 1 || c === nx - 1 ? 1 : 0
    low[i] = open[i] && Math.abs(z[i]) < 1 ? 1 : 0
  }
  const planes = [open, z.map((v) => clamp(v / 5, -2, 2)), slope[0], slope[1], shut[0], shut[1], catchCells.map((v) => clamp(v / 4, 0, 3)), weir.map((v) => v / 7), feed.map((v) => clamp(v * 160, 0, 3)), edge, low]
  return { planes, open, z, shut, base, catchCells, feed }
}
export type SiteLayers = ReturnType<typeof siteLayers>

/** 一个方案的图层：格边挡水高程，以及给网络看的“墙高出地面多少”和出口门槛 */
export function planLayers(t: Terrain, s: SiteLayers, w: Walls) {
  const crest = [w.east, w.south].map((top, k) => s.base[k].map((b, i) => Math.max(b, Math.max(NO_WALL, top[i]) - DATUM)))
  const sill = new Float32Array(t.nx * t.nz)
  t.exits.forEach((e, i) => { sill[e.row * t.nx + e.col] = w.sills[i] })
  return { crest, planes: [...crest.map((c, k) => c.map((v, i) => (s.shut[k][i] ? 0 : clamp(v - s.base[k][i], 0, 1.5)))), sill] }
}

/** 各出口此刻的进水流量 m³/s：和物理求解器同一个堰流公式，不让网络猜 */
export const exitFlows = (t: Terrain, h: Float32Array, sills: number[]) => t.exits.map((e, i) => WEIR * e.widthM * Math.max(0, h[e.row * t.nx + e.col] - sills[i]) ** 1.5)
