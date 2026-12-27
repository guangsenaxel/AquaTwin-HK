// 开发用：同一份权重、同一场雨、同一个方案，浏览器显卡推一遍，和 PyTorch 的结果逐格比较。npm run dev 后打开 /tools/world-check.html
import terrainJson from '../src/data/terrain-wts.json'
import fixture from '../tests/fixtures/world.bin?url'
import { decodeFrames } from '../src/engine/frameCodec.ts'
import type { Terrain } from '../src/engine/types.ts'
import { predict } from '../src/world/engine.ts'

const terrain = terrainJson as unknown as Terrain, out = document.getElementById('out')!, table = document.getElementById('table')!
try {
  const { header, frames } = decodeFrames(await (await fetch(fixture)).arrayBuffer())
  const request = { planVersion: '2.0' as const, terrainId: header.terrainId, scenario: header.scenario, actions: header.actions, readyMin: (header as unknown as { readyMin: number }).readyMin }
  await predict(terrain, request) // 第一遍含编译着色器的时间
  const run = (await predict(terrain, request))!, n = terrain.nx * terrain.nz
  const rows = header.minutes.map((minute, k) => {
    let worst = 0, worstQ = 0, sum = 0
    for (let i = 0; i < 3 * n; i++) { const e = Math.abs(run.frames[minute][i] - frames[k][i]); if (i < n) { worst = Math.max(worst, e); sum += e * e } else worstQ = Math.max(worstQ, e) }
    return { minute, worstMm: 1000 * worst, rmsMm: 1000 * Math.sqrt(sum / n), worstQ, stationM3: run.metrics.stationM3[minute], wantM3: header.exitsM3[k].reduce((a, b) => a + b, 0) }
  })
  table.innerHTML = '<tr><th>第几分钟</th><th>水深最大差 mm</th><th>水深均方差 mm</th><th>单宽流量最大差 m²/s</th><th>车站进水 浏览器 / PyTorch m³</th></tr>' + rows.map((r) => `<tr><td>${r.minute}</td><td>${r.worstMm.toFixed(3)}</td><td>${r.rmsMm.toFixed(3)}</td><td>${r.worstQ.toFixed(5)}</td><td>${r.stationM3.toFixed(1)} / ${r.wantM3.toFixed(1)}</td></tr>`).join('')
  const pass = rows.every((r) => r.worstMm < 5 && Math.abs(r.stationM3 - r.wantM3) < 0.005 * Math.max(100, r.wantM3))
  out.textContent = `${pass ? '一致' : '不一致'}：35 分钟推演用时 ${Math.round(run.elapsedMs)} 毫秒`
  Object.assign(window, { check: { pass, rows, elapsedMs: run.elapsedMs } })
} catch (e) { out.textContent = '出错：' + (e as Error).message; Object.assign(window, { check: { error: String((e as Error).stack) } }) }
