import { metricsOf } from '../engine/metrics.ts'
import { SPIN_UP_MIN, wallsOf } from '../engine/plan.ts'
import type { Engine, PlanRequest, RunResult, Terrain } from '../engine/types.ts'
import weightsUrl from '../data/world-wts.bin?inline'
import { WorldGPU } from './gpu.ts'
import { exitFlows } from './layers.ts'
import { decodeWeights, type Weights } from './model.ts'

/** data: 地址自己解码，不用 fetch：双击打开的本地文件不允许 fetch */
export const weights: Weights = decodeWeights(Uint8Array.from(atob(weightsUrl.slice(weightsUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0)).buffer)
let gpu: WorldGPU | undefined
const breathe = () => new Promise<void>((done) => setTimeout(done, 0))

export async function predict(t: Terrain, request: PlanRequest, progress: (p: number) => boolean = () => true): Promise<RunResult | null> {
  const started = performance.now(), { scenario, readyMin = 0 } = request, total = SPIN_UP_MIN + scenario.minutes
  gpu ??= new WorldGPU(t, weights)
  const now = wallsOf(t), then = wallsOf(t, request.actions), ready = SPIN_UP_MIN + (request.actions.length ? readyMin : 0)
  const parts = [{ until: SPIN_UP_MIN, walls: now }, { until: Math.min(ready, total), walls: now }, { until: total, walls: then }].filter((p, i, all) => p.until > (all[i - 1]?.until ?? 0))
  try {
    const all = await gpu.rollout(scenario, parts, async (m) => { await breathe(); return progress(m / total) })
    if (!all) return null
    const frames = all.slice(SPIN_UP_MIN), exitsM3 = [t.exits.map(() => 0)]
    for (let m = 0; m < scenario.minutes; m++) { // 每分钟取首尾流量的平均
      const { sills } = SPIN_UP_MIN + m < ready ? now : then, a = exitFlows(t, frames[m], sills), b = exitFlows(t, frames[m + 1], sills)
      exitsM3.push(exitsM3[m].map((v, e) => v + 30 * (a[e] + b[e])))
    }
    return { source: 'world-model', minutes: scenario.minutes, frames, exitsM3, metrics: metricsOf(t, frames, exitsM3), balanceError: null, elapsedMs: performance.now() - started }
  } catch (e) { gpu = undefined; throw e }
}

/** 世界模型在显卡上一个接一个算 */
export const world: Engine = (terrain, jobs, say) => {
  let alive = true
  void (async () => {
    for (const { key, request } of jobs) {
      if (!alive) return
      try {
        const result = await predict(terrain, request, (progress) => { if (alive) say({ key, progress }); return alive })
        if (result && alive) say({ key, result })
      } catch (e) { if (alive) say({ key, error: (e as Error).message }) }
    }
  })()
  return () => { alive = false }
}
