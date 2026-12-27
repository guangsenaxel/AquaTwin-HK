/**
 * 按“提前几分钟”检验预测。改写自 AirLab `astra/research/forecast-check.cjs`（MIT，见 THIRD_PARTY_NOTICES.md）：
 * 温度换成水深，时间单位换成分钟。保留两条规矩：
 * 1. 预测用到的数据不能晚于发布时刻，否则直接报错；
 * 2. 同时给出“水位保持不变”的误差，模型必须比它好才算有用。
 */
export interface Reading { at: number; depthM: number }
export interface Forecast { issued: number; inputThrough: number; target: number; depthM: number }
export interface Input { place: string; source: 'synthetic' | 'physics' | 'measured'; readings: Reading[]; forecasts: Forecast[] }
export interface LeadResult { leadMinutes: number; pairs: number; missing: number; maeM: number | null; rmseM: number | null; biasM: number | null; persistenceMaeM: number | null; beatsPersistence: boolean | null }

export function checkForecast({ place, source, readings, forecasts }: Input): { place: string; source: string; results: LeadResult[] } {
  if (!place.trim() || !['synthetic', 'physics', 'measured'].includes(source)) throw new Error('要写明地点和数据来源')
  if (!forecasts.length) throw new Error('没有预测')
  const valid = (t: number) => Number.isFinite(t) && t >= 0
  const truth = new Map<number, number>()
  for (const { at, depthM } of readings) {
    if (!valid(at) || truth.has(at) || !Number.isFinite(depthM) || depthM < 0) throw new Error('实测值无效或重复')
    truth.set(at, depthM)
  }
  const seen = new Set<string>()
  const groups = new Map<number, { total: number; pairs: number; abs: number; sq: number; signed: number; still: number }>()
  for (const { issued, inputThrough, target, depthM } of forecasts) {
    const key = issued + '/' + target
    if (![issued, inputThrough, target].every(valid) || target <= issued || seen.has(key) || !Number.isFinite(depthM)) throw new Error('预测无效或重复')
    if (inputThrough > issued) throw new Error('预测用到了发布之后的数据')
    seen.add(key)
    const lead = target - issued
    const g = groups.get(lead) ?? { total: 0, pairs: 0, abs: 0, sq: 0, signed: 0, still: 0 }
    groups.set(lead, g); g.total++
    const actual = truth.get(target), now = truth.get(issued)
    if (actual === undefined || now === undefined) continue
    const e = depthM - actual
    g.pairs++; g.abs += Math.abs(e); g.sq += e * e; g.signed += e; g.still += Math.abs(now - actual)
  }
  const results = [...groups].sort(([a], [b]) => a - b).map(([leadMinutes, g]) => {
    const per = (v: number) => (g.pairs ? v / g.pairs : null)
    return { leadMinutes, pairs: g.pairs, missing: g.total - g.pairs, maeM: per(g.abs), rmseM: g.pairs ? Math.sqrt(g.sq / g.pairs) : null, biasM: per(g.signed), persistenceMaeM: per(g.still), beatsPersistence: g.pairs ? g.abs < g.still : null }
  })
  return { place, source, results }
}
