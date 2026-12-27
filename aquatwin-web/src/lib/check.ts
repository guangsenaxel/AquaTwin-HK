import { metricKeys, headline } from './compare.ts'
import type { MetricKey, RunResult, Terrain } from '../engine/types.ts'

/** 世界模型和物理计算差多少。只统计两边至少一边有 2 cm 以上水的格子，免得大片干地把误差冲淡。 */
export interface Check { depthCm: number; perMinuteCm: number[]; metrics: Record<MetricKey, { world: number; physics: number }> }
export function checkAgainst(t: Terrain, world: RunResult, physics: RunResult): Check {
  const n = t.nx * t.nz, solid = new Uint8Array(n)
  for (const i of t.building) solid[i] = 1
  let total = 0, count = 0
  const perMinuteCm = world.frames.map((a, m) => {
    const b = physics.frames[m]
    let sum = 0, wet = 0
    for (let i = 0; i < n; i++) if (!solid[i] && (a[i] > 0.02 || b[i] > 0.02)) { sum += (a[i] - b[i]) ** 2; wet++ }
    if (m) { total += sum; count += wet }
    return wet ? 100 * Math.sqrt(sum / wet) : 0
  })
  return { depthCm: count ? 100 * Math.sqrt(total / count) : 0, perMinuteCm, metrics: Object.fromEntries(metricKeys.map((k) => [k, { world: headline(world.metrics, k), physics: headline(physics.metrics, k) }])) as Check['metrics'] }
}

/** 两种算法给几个方案排的名次是否一致；进水量相差不到 2% 的当作并列，不算排反 */
export function sameOrder(world: number[], physics: number[]) {
  const sign = (a: number, b: number) => (Math.abs(a - b) <= 0.02 * Math.max(a, b, 1) ? 0 : Math.sign(a - b))
  return world.every((a, i) => world.every((b, j) => sign(a, b) * sign(physics[i], physics[j]) >= 0))
}
