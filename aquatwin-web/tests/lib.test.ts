import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import terrainJson from '../src/data/terrain-wts.json'
import type { Metrics, RunResult, Terrain } from '../src/engine/types.ts'
import { sameOrder } from '../src/lib/check.ts'
import { changes, costOf, deltas, headline, toActions } from '../src/lib/compare.ts'
import { checkForecast } from '../src/lib/forecastCheck.ts'
import { report } from '../src/lib/report.ts'
import { flowSeeds, traceFlow, type FlowField } from '../src/scene/flowTrace.ts'
import { decodeWeights, halfToFloat, type ModelCard } from '../src/world/model.ts'

const terrain = terrainJson as unknown as Terrain
const metrics = (station: number, shop: number): Metrics => ({ stationM3: [0, station], eastCm: [10, 10], westCm: [3, 3], shopCm: [shop, shop / 2], floodedM2: [0, 0] })

test('变差不会被藏起来：车站少了、商场门前深了，两条都要报', () => {
  const d = Object.fromEntries(deltas(metrics(4000, 5), metrics(3200, 20)).map((x) => [x.key, x]))
  assert.equal(d.stationM3.trend, 'better'); assert.equal(Math.round(d.stationM3.percent!), -20)
  assert.equal(d.shopCm.trend, 'worse'); assert.equal(d.eastCm.trend, 'same'); assert.equal(d.floodedM2.percent, null)
  assert.equal(headline(metrics(4000, 5), 'shopCm'), 5) // 取全程最高，不取最后一刻
})

test('方案差异只列出真正改动的位置；代价按措施种类分开算', () => {
  const list = changes(terrain.sites, { b3: 2, steps: 1 }, { b3: 2, steps: 0, median: 1 })
  assert.deepEqual(list.map((c) => [c.site.id, c.from, c.to]), [['steps', 1, 0], ['median', 0, 1]])
  assert.deepEqual(toActions({ b3: 2, steps: 0 }), [{ siteId: 'b3', level: 2 }])
  assert.deepEqual(costOf(terrain, { b3: 1, median: 2, doorAE: 1 }), { boardM: 16, gapM: 24, closed: ['A', 'E'] })
})

test('两种算法的排名核对：差不到 2% 当作并列，真的排反要发现', () => {
  assert.equal(sameOrder([7400, 4300, 260], [7475, 4244, 259]), true)
  assert.equal(sameOrder([4300, 4250], [4240, 4244]), true)
  assert.equal(sameOrder([7400, 4300], [4244, 7475]), false)
})

test('预测检验：误差、保持不变基线、缺测', () => {
  const { results } = checkForecast({
    place: '车站入口', source: 'synthetic',
    readings: [{ at: 0, depthM: 0.1 }, { at: 5, depthM: 0.3 }, { at: 10, depthM: 0.4 }],
    forecasts: [{ issued: 0, inputThrough: 0, target: 5, depthM: 0.28 }, { issued: 5, inputThrough: 5, target: 10, depthM: 0.43 }, { issued: 0, inputThrough: 0, target: 15, depthM: 0.5 }],
  })
  assert.equal(results[0].leadMinutes, 5); assert.equal(results[0].pairs, 2)
  assert.ok(Math.abs(results[0].maeM! - 0.025) < 1e-9); assert.ok(Math.abs(results[0].persistenceMaeM! - 0.15) < 1e-9)
  assert.equal(results[0].beatsPersistence, true)
  assert.deepEqual([results[1].pairs, results[1].missing, results[1].maeM], [0, 1, null])
})

test('预测检验：用到未来数据就报错', () => {
  assert.throws(() => checkForecast({ place: 'x', source: 'synthetic', readings: [], forecasts: [{ issued: 0, inputThrough: 1, target: 5, depthM: 0 }] }), /发布之后/)
})

const field = (over: Partial<FlowField> = {}): FlowField => {
  const n = 100
  return { nx: 10, nz: 10, cellM: 2, h: new Float64Array(n).fill(0.3), u: new Float64Array(n).fill(1), v: new Float64Array(n), blocked: new Uint8Array(n), ...over }
}
test('流线：均匀水流是直线，遇到建筑停下，不会穿墙', () => {
  const [open] = traceFlow(field(), [[1, 9]])
  assert.ok(open.points.filter((_, i) => i % 2).every((z) => Math.abs(z - 9) < 1e-9))
  assert.ok(open.points.at(-2)! > 17)
  const blocked = new Uint8Array(100)
  for (let r = 0; r < 10; r++) blocked[r * 10 + 5] = 1
  const [stopped] = traceFlow(field({ blocked }), [[1, 9]])
  assert.ok(Math.max(...stopped.points.filter((_, i) => i % 2 === 0)) < 10)
})
test('流线：斜向水流不能从两栋楼的墙角缝里钻过去', () => {
  const blocked = new Uint8Array(100)
  blocked[4 * 10 + 5] = 1; blocked[5 * 10 + 4] = 1
  const [line] = traceFlow(field({ v: new Float64Array(100).fill(1), blocked }), [[7, 7]])
  for (let i = 0; i < (line?.points.length ?? 0); i += 2) assert.ok(line.points[i] < 10 && line.points[i + 1] < 10)
})
test('流线：干的、静止的、建筑里的起点都不画；坏数值不会卡死', () => {
  assert.equal(traceFlow(field({ h: new Float64Array(100) }), [[5, 5]]).length, 0)
  assert.equal(traceFlow(field({ u: new Float64Array(100) }), [[5, 5]]).length, 0)
  assert.equal(traceFlow(field({ blocked: new Uint8Array(100).fill(1) }), [[5, 5]]).length, 0)
  assert.equal(traceFlow(field({ u: new Float64Array(100).fill(NaN) }), [[5, 5]]).length, 0)
  assert.ok(flowSeeds(field()).length > 5)
})

test('权重文件：16 位浮点还原正确，头部与地形对得上，没有坏数值', () => {
  assert.deepEqual([0x3c00, 0xc000, 0x3555, 0x0001, 0x0000].map(halfToFloat).map((v) => +v.toPrecision(5)), [1, -2, 0.33325, 5.9605e-8, 0])
  const b = readFileSync('src/data/world-wts.bin'), w = decodeWeights(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
  assert.equal(w.terrainId, terrain.id); assert.equal(w.scale.length, 5)
  assert.deepEqual(w.tensors.get('own')!.shape.slice(2), [terrain.nz, terrain.nx]); assert.equal(w.tensors.get('out.weight')!.shape[0], 3 * w.scale.length)
  for (const { data } of w.tensors.values()) assert.ok(data.every(Number.isFinite))
  assert.throws(() => decodeWeights(new ArrayBuffer(16)))
})

const card: ModelCard = { runs: 768, params: 1, trainMinutes: 1, test: { runs: 0, depthCm: 0, wetCm: 0, stationM3: 0, stationMeanM3: 1, rank: 0 } }
const run = (m: Metrics, source: RunResult['source'] = 'physics-browser'): RunResult => ({ source, minutes: 1, frames: [], exitsM3: [], metrics: m, balanceError: 0.0001, elapsedMs: 1 })
const storm = { rainMmH: 158, inflowM3s: 8, drainMmH: 30, minutes: 30 }
test('报告：算完物理就以物理为准，列出变差项，写明没校准，并转义文字', () => {
  const html = report(terrain, storm, 0, [
    { name: '没有措施', levels: {}, world: run(metrics(4100, 6), 'world-model'), physics: run(metrics(4000, 5)) },
    { name: '<script>x', levels: { b3: 2 }, world: run(metrics(3000, 19), 'world-model'), physics: run(metrics(3200, 20)) },
  ], 1, card)
  assert.match(html, /没有用实测水深校准/); assert.match(html, /变差：<\/b>商场门前和下沉广场平均水深 5\.0 → 20\.0 cm/); assert.match(html, /B3 楼梯顶挡水闸/)
  assert.match(html, /排名一致/); assert.ok(!html.includes('尚未复核')); assert.ok(!html.includes('<script>'))
})
test('报告：物理没算完时用世界模型，并写明尚未复核', () => {
  const html = report(terrain, storm, 6, [{ name: '没有措施', levels: {}, world: run(metrics(4100, 6), 'world-model') }, { name: '甲', levels: { median: 2 }, world: run(metrics(300, 6), 'world-model') }], 1, card)
  assert.match(html, /尚未复核/); assert.match(html, /4,100 → 300 m³/); assert.match(html, /第 6 分钟才装好/)
})
