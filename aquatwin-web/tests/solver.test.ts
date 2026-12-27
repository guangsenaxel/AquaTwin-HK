import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import terrainJson from '../src/data/terrain-wts.json'
import type { Terrain } from '../src/engine/types.ts'
import { NO_WALL, wallsOf } from '../src/engine/plan.ts'
import { createSolver, simulate } from '../src/engine/swe.ts'
import { decodeFrames, encodeFrames } from '../src/engine/frameCodec.ts'

const terrain = terrainJson as unknown as Terrain, n = terrain.nx * terrain.nz
const load = (name: string) => {
  const b = readFileSync('tests/fixtures/' + name)
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer
}

for (const name of ['none.bin', 'official.bin', 'mixed.bin'])
  test('浏览器计算与 Python 双精度基准一致：' + name, () => {
    const { header, frames } = decodeFrames(load(name))
    const run = simulate(terrain, { planVersion: '2.0', terrainId: header.terrainId, scenario: header.scenario, actions: header.actions }, 1)
    let worst = 0
    header.minutes.forEach((minute, k) => {
      for (let i = 0; i < frames[k].length; i++) worst = Math.max(worst, Math.abs(frames[k][i] - run.frames[minute][i]))
      header.exitsM3[k].forEach((v, e) => assert.ok(Math.abs(run.exitsM3[minute][e] - v) < 0.01, `第 ${minute} 分钟 ${terrain.exits[e].id} 出口 ${run.exitsM3[minute][e]} 与 ${v}`))
    })
    assert.ok(worst < 2 * header.scale, `最大差 ${worst}`)
    assert.ok(run.balanceError! < 1e-9, `水量收支误差 ${run.balanceError}`)
    console.log(name, '最大差', worst.toExponential(1), '收支误差', run.balanceError!.toExponential(1), '用时', Math.round(run.elapsedMs) + ' ms')
  })

test('没有水就一直没有水', () => {
  const run = simulate(terrain, { planVersion: '2.0', terrainId: terrain.id, scenario: { rainMmH: 0, inflowM3s: 0, drainMmH: 0, minutes: 1 }, actions: [] }, 0)
  assert.ok(run.frames.every((f) => f.every((v) => v === 0)))
  assert.equal(run.metrics.stationM3[1], 0)
})

test('方案落到网格：立墙只加高指定格边，石壆开口只拆指定格边，出口板只抬高指定门槛', () => {
  const base = wallsOf(terrain), site = (id: string) => terrain.sites.find((s) => s.id === id)!
  const count = (a: Float64Array, b: Float64Array) => a.reduce((k, v, i) => k + Number(v !== b[i]), 0)
  const wall = wallsOf(terrain, [{ siteId: 'steps', level: 2 }])
  assert.equal(count(wall.east, base.east) + count(wall.south, base.south), site('steps').faces!.length)
  const gap = wallsOf(terrain, [{ siteId: 'median', level: 1 }])
  assert.equal(count(gap.east, base.east) + count(gap.south, base.south), 8 / terrain.cellM)
  for (const [k, r, c] of site('median').faces!.slice(0, 2)) assert.equal((k ? gap.south : gap.east)[r * terrain.nx + c], NO_WALL)
  const door = wallsOf(terrain, [{ siteId: 'doorAE', level: 2 }])
  assert.deepEqual(terrain.exits.filter((_, i) => door.sills[i] !== base.sills[i]).map((e) => e.id).sort(), ['A', 'E'])
  assert.throws(() => wallsOf(terrain, [{ siteId: 'nope', level: 1 }]))
  assert.throws(() => wallsOf(terrain, [{ siteId: 'median', level: 9 }]))
})

test('静水贴着石壆和楼梯口也保持静止', () => {
  const solver = createSolver(terrain), still = { ...wallsOf(terrain) }
  solver.minute(0, 0, 0, still)
  assert.ok(solver.state().every((v) => v === 0))
  assert.equal(solver.state().length, 3 * n)
})

test('状态文件写出再读回不变；损坏的文件会被拒绝', () => {
  const file = load('mixed.bin')
  const { header, frames } = decodeFrames(file)
  const again = decodeFrames(encodeFrames(header, frames))
  assert.deepEqual(again.header, header)
  again.frames.forEach((f, k) => assert.deepEqual(f, frames[k]))
  assert.throws(() => decodeFrames(file.slice(0, file.byteLength - 2)))
  assert.throws(() => decodeFrames(new ArrayBuffer(16)))
})
