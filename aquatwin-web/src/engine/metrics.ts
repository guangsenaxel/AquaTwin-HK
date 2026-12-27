import type { Metrics, Terrain } from './types.ts'

export const FLOOD_DEPTH_M = 0.1

/** 由逐分钟状态和各出口累计进水量算出曲线。物理计算和世界模型共用，口径才一致。 */
export function metricsOf(t: Terrain, frames: Float32Array[], exitsM3: number[][]): Metrics {
  const n = t.nx * t.nz, building = new Uint8Array(n)
  for (const i of t.building) building[i] = 1
  const meanCm = (cells: number[]) => frames.map((h) => { let sum = 0; for (const i of cells) sum += h[i]; return cells.length ? (100 * sum) / cells.length : 0 })
  return {
    stationM3: exitsM3.map((e) => e.reduce((a, b) => a + b, 0)),
    eastCm: meanCm(t.regions.east), westCm: meanCm(t.regions.west), shopCm: meanCm([...t.regions.shop, ...t.regions.pit]),
    floodedM2: frames.map((f) => { let count = 0; for (let i = 0; i < n; i++) if (!building[i] && f[i] > FLOOD_DEPTH_M) count++; return count * t.cellM ** 2 }),
  }
}
