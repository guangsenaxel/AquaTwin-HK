import { useEffect, useMemo, useState } from 'react'
import type { Engine, Job, PlanRequest, RunResult, Terrain } from './types.ts'

/**
 * 后台推演的排队与缓存。做法改写自 AirLab `meeting/usePhysical.ts`（MIT，见 THIRD_PARTY_NOTICES.md）：
 * 新请求一来旧的立刻作废，出错可重试。结果按完整输入缓存，切换方案或改回旧设置都不用重算，
 * 也不可能把甲方案的水显示在乙方案上。
 */
export interface RunState { key: string; result?: RunResult; progress: number; error?: string }

const LIMIT = 15 // 每份约 6 MB
const caches = new Map<Engine, Map<string, RunResult>>()

export const keyOf = (r: PlanRequest) =>
  JSON.stringify([r.terrainId, r.scenario, r.actions.length ? (r.readyMin ?? 0) : 0, [...r.actions].sort((a, b) => a.siteId.localeCompare(b.siteId)).map((a) => [a.siteId, a.level])])

/** first 是当前正在看的方案，优先算。waitMs：输入停下来这么久才开始算，拖滑块时不会反复启动。 */
export function useRuns(engine: Engine, terrain: Terrain, requests: PlanRequest[], first: number, waitMs: number) {
  if (!caches.has(engine)) caches.set(engine, new Map())
  const cache = caches.get(engine)!
  const keys = requests.map(keyOf), signature = keys.join('|')
  const [live, setLive] = useState<Record<string, { progress: number; error?: string }>>({})
  const [attempt, retry] = useState(0)
  const [, arrived] = useState(0)

  useEffect(() => {
    const jobs: Job[] = []
    requests.forEach((request, i) => { if (!cache.has(keys[i]) && !jobs.some((j) => j.key === keys[i])) jobs.push({ key: keys[i], request }) })
    jobs.sort((a, b) => Number(b.key === keys[first]) - Number(a.key === keys[first]))
    setLive({})
    if (!jobs.length) return
    let stop = () => {}
    const id = setTimeout(() => {
      stop = engine(terrain, jobs, (m) => {
        if ('result' in m) {
          cache.set(m.key, m.result)
          if (cache.size > LIMIT) cache.delete(cache.keys().next().value!)
          arrived((n) => n + 1)
        } else setLive((s) => ({ ...s, [m.key]: 'error' in m ? { progress: 0, error: m.error } : { progress: m.progress } }))
      })
    }, waitMs)
    return () => { clearTimeout(id); stop() }
    // 切换正在看的方案不重排队列，否则会打断已经算到一半的结果
  }, [signature, terrain, attempt])

  const states = useMemo<RunState[]>(() => keys.map((key) => {
    const result = cache.get(key), s = live[key]
    return { key, result, progress: result ? 1 : (s?.progress ?? 0), error: result ? undefined : s?.error }
  }), [signature, live, keys.map((k) => cache.has(k)).join()])
  return { states, retry: () => retry((n) => n + 1) }
}
