import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { decodeFrames } from '../src/engine/frameCodec.ts'
import { metricsOf } from '../src/engine/metrics.ts'

// 只支持 contracts/ 里用到的写法，够核对就行，不为它多装一个依赖
type Schema = { [k: string]: any }
function problems(s: Schema, v: any, at = ''): string[] {
  const kind = Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v, out: string[] = []
  if ('const' in s && JSON.stringify(s.const) !== JSON.stringify(v)) out.push(`${at} 应为 ${JSON.stringify(s.const)}`)
  if (s.enum && !s.enum.includes(v)) out.push(`${at} 不在可选值里`)
  if (s.type && (s.type === 'integer' ? !Number.isInteger(v) : s.type !== kind)) return [...out, `${at} 应为 ${s.type}`]
  if (kind === 'number' && (v < s.minimum || v > s.maximum || v <= s.exclusiveMinimum || !Number.isFinite(v))) out.push(`${at} 超出范围：${v}`)
  if (kind === 'array') {
    if (v.length < s.minItems || v.length > s.maxItems) out.push(`${at} 长度不对`)
    if (s.items) for (let i = 0; i < v.length && out.length < 5; i++) out.push(...problems(s.items, v[i], `${at}[${i}]`))
  }
  if (kind === 'object') {
    for (const k of s.required ?? []) if (!(k in v)) out.push(`${at} 缺少 ${k}`)
    for (const k of Object.keys(v)) if (s.properties) out.push(...(s.properties[k] ? problems(s.properties[k], v[k], `${at}.${k}`) : [`${at} 多出契约里没有的 ${k}`]))
  }
  return out
}
const schema = (name: string) => JSON.parse(readFileSync(`contracts/${name}.schema.json`, 'utf8'))
const terrain = JSON.parse(readFileSync('src/data/terrain-wts.json', 'utf8'))

test('沙盘文件符合契约，数组长度对得上', () => {
  assert.deepEqual(problems(schema('terrain'), terrain), [])
  const n = terrain.nx * terrain.nz
  assert.equal(terrain.groundM.length, n); assert.equal(terrain.catchCells.length, n); assert.equal(terrain.roofM.length, terrain.building.length)
  assert.ok(Math.abs(terrain.inflow.reduce((sum: number, q: number[]) => sum + q[1], 0) - 1) < 1e-3, '来水比例之和应为 1')
  for (const s of terrain.sites) assert.equal(s.levels[0], 0, s.name + '第 0 档应是不做')
})

test('逐分钟水情和指标符合契约', () => {
  const file = readFileSync('tests/fixtures/official.bin'), { header, frames } = decodeFrames(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer)
  assert.deepEqual(problems(schema('frame'), header), [])
  assert.deepEqual(problems(schema('metrics'), metricsOf(terrain, frames, header.exitsM3)), [])
  assert.deepEqual(problems(schema('plan'), { planVersion: '2.0', terrainId: terrain.id, scenario: header.scenario, actions: header.actions, readyMin: 0 }), [])
})

test('契约核对本身会报错：缺字段、多字段、类型不对都能发现', () => {
  const plan = { planVersion: '2.0', terrainId: 'x', scenario: { rainMmH: 100, inflowM3s: 5, drainMmH: 30, minutes: 20 }, actions: [{ siteId: 'b3', level: 1 }] }
  assert.deepEqual(problems(schema('plan'), plan), [])
  assert.equal(problems(schema('plan'), { ...plan, barriers: [] }).length, 1)
  assert.equal(problems(schema('plan'), { ...plan, actions: [{ siteId: 'b3', heightM: 1 }] }).length, 2)
  assert.equal(problems(schema('plan'), { ...plan, scenario: { ...plan.scenario, rainMmH: '100' } }).length, 1)
})
