import { simulateSteps } from './swe.ts'
import type { Job, Message, RunResult, Terrain } from './types.ts'

/** 一个线程只算一个方案，算完或被放弃就由主线程关掉。改写自 AirLab `meeting/physical.worker.ts`（MIT，见 THIRD_PARTY_NOTICES.md）。 */
self.onmessage = ({ data: { terrain, job } }: MessageEvent<{ terrain: Terrain; job: Job }>) => {
  const say = (message: Message, transfer: Transferable[] = []) => self.postMessage(message, { transfer })
  try {
    const steps = simulateSteps(terrain, job.request)
    for (;;) {
      const { done, value } = steps.next()
      if (!done) { say({ key: job.key, progress: value as number }); continue }
      const result = value as RunResult
      say({ key: job.key, result }, result.frames.map((f) => f.buffer))
      return
    }
  } catch (e) { say({ key: job.key, error: (e as Error).message }) }
}
