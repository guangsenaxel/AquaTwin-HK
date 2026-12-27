import SweWorker from './worker.ts?worker&inline'
import type { Engine, Message } from './types.ts'

/** 物理计算放在后台线程，几个方案同时算，但留出两个核给画面。放弃时直接关掉线程，马上腾出处理器。 */
export const physics: Engine = (terrain, jobs, say) => {
  const queue = [...jobs], running = new Set<Worker>()
  const next = () => {
    const job = queue.shift()
    if (!job) return
    const worker = new SweWorker()
    running.add(worker)
    const finish = () => { worker.terminate(); running.delete(worker); next() }
    worker.onmessage = ({ data }: MessageEvent<Message>) => { say(data); if (!('progress' in data)) finish() }
    worker.onerror = () => { say({ key: job.key, error: '后台计算启动失败' }); finish() }
    worker.postMessage({ terrain, job })
  }
  const lanes = Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 4) - 2))
  for (let i = 0; i < lanes; i++) next()
  return () => { queue.length = 0; running.forEach((w) => w.terminate()); running.clear() }
}
