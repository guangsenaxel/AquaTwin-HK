import type { Action, MetricKey, Metrics, Site, Terrain } from '../engine/types.ts'

export const metricInfo: Record<MetricKey, { label: string; short: string; unit: string; digits: number; total: boolean }> = {
  stationM3: { label: '车站累计进水', short: '车站进水', unit: 'm³', digits: 0, total: true },
  eastCm: { label: '龙翔道东行线平均水深', short: '东行线', unit: 'cm', digits: 1, total: false },
  westCm: { label: '龙翔道西行线平均水深', short: '西行线', unit: 'cm', digits: 1, total: false },
  shopCm: { label: '商场门前和下沉广场平均水深', short: '商场门前', unit: 'cm', digits: 1, total: false },
  floodedM2: { label: '水深过 10 cm 的面积', short: '淹没面积', unit: 'm²', digits: 0, total: false },
}
export const metricKeys = Object.keys(metricInfo) as MetricKey[]
export const format = (key: MetricKey, v: number) =>
  v.toLocaleString('zh-CN', { minimumFractionDigits: metricInfo[key].digits, maximumFractionDigits: metricInfo[key].digits })

/** 累计量取最后一分钟，其余取全程最高值，避免只报对自己有利的时刻。 */
export const headline = (m: Metrics, key: MetricKey) => (metricInfo[key].total ? m[key][m[key].length - 1] : Math.max(...m[key]))

export type Trend = 'better' | 'worse' | 'same'
export interface Delta { key: MetricKey; before: number; after: number; percent: number | null; trend: Trend }
/** 各项指标都是越低越好。差别小于显示精度时算持平；变差必须标出来，不能只写变好的。 */
export function deltas(base: Metrics, plan: Metrics): Delta[] {
  return metricKeys.map((key) => {
    const before = headline(base, key), after = headline(plan, key)
    const same = format(key, before) === format(key, after) || Math.abs(after - before) < 0.005 * Math.abs(before)
    return { key, before, after, percent: before > 0 ? (100 * (after - before)) / before : null, trend: same ? 'same' : after < before ? 'better' : 'worse' }
  })
}

/** 每项措施选第几档；没写的就是 0，不做 */
export type Levels = Record<string, number>
export const toActions = (levels: Levels): Action[] => Object.entries(levels).filter(([, l]) => l > 0).map(([siteId, level]) => ({ siteId, level }))
export const levelName = (site: Site, level: number) => (level ? (site.kind === 'gap' ? `共 ${site.levels[level]} m` : `${site.levels[level]} m`) : site.kind === 'gap' ? '不开' : site.kind === 'sill' ? '不装' : '不立')

/** 两个方案差在哪里。改写自 AirLab `live/summary.ts` 的 changes()（MIT，见 THIRD_PARTY_NOTICES.md）。 */
export function changes(sites: Site[], before: Levels, after: Levels) {
  return sites.flatMap((site) => {
    const from = before[site.id] ?? 0, to = after[site.id] ?? 0
    return from === to ? [] : [{ site, from, to, text: `${site.name}　${levelName(site, from)} → ${levelName(site, to)}` }]
  })
}

/** 方案的代价：要立多长的板、石壆拆多长、哪些出口要关 */
export function costOf(t: Terrain, levels: Levels) {
  const on = t.sites.filter((s) => (levels[s.id] ?? 0) > 0)
  return {
    boardM: on.reduce((sum, s) => sum + s.lengthM, 0),
    gapM: on.reduce((sum, s) => sum + (s.kind === 'gap' ? s.levels[levels[s.id]] : 0), 0),
    closed: on.flatMap((s) => (s.kind === 'sill' ? s.exits! : [])),
  }
}
export function costText(t: Terrain, levels: Levels) {
  const { boardM, gapM, closed } = costOf(t, levels)
  return [boardM && `挡板约 ${Math.round(boardM)}\u00a0m`, gapM && `石壆拆开 ${gapM}\u00a0m`, closed.length && `${closed.join('、')} 出口装板后不能通行`].filter(Boolean).join('，')
}
