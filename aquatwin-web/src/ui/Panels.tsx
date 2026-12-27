import { memo } from 'react'
import type { MetricKey, Scenario, Terrain } from '../engine/types.ts'
import type { RunState } from '../engine/useRuns.ts'
import { checkAgainst, sameOrder } from '../lib/check.ts'
import { costText, deltas, format, headline, levelName, metricInfo, metricKeys, toActions, type Delta, type Levels } from '../lib/compare.ts'
import type { ModelCard } from '../world/model.ts'

export interface PlanView extends RunState { name: string; color: string; levels: Levels }

const size = (percent: number) => Math.abs(percent).toFixed(Math.abs(percent) < 10 ? 1 : 0) + '%'
const amount = (d: Delta) => (d.trend === 'same' ? '持平' : d.percent === null || d.percent >= 100 ? `+${format(d.key, d.after - d.before)} ${metricInfo[d.key].unit}` : `${d.percent > 0 ? '+' : '−'}${size(d.percent)}`)
const station = (list: Delta[]) => list.find((d) => d.key === 'stationM3')!
const says = (d: Delta) => (d.trend === 'same' ? '没有明显变化' : `${d.trend === 'better' ? '减少' : '反而增加'} ${size(d.percent ?? 0)}`)

function Change({ d }: { d: Delta }) {
  return <small className={d.trend}>{d.trend === 'worse' ? '▲ ' : d.trend === 'better' ? '▼ ' : ''}{amount(d)}{d.trend === 'worse' && <span className="sr">，变差</span>}</small>
}

export const Verdict = memo(function Verdict({ terrain, plans, checks, selected, minutes, byPhysics }: { terrain: Terrain; plans: PlanView[]; checks: PlanView[]; selected: number; minutes: number; byPhysics: boolean }) {
  const base = plans[0].result, plan = plans[selected], run = plan.result, by = byPhysics ? '物理计算' : '世界模型'
  if (!base || !run) return <section className="verdict" aria-busy="true"><h2>{by}正在推演 {minutes} 分钟…</h2><p>{plan.error ?? '算完会显示结论。'}</p></section>
  if (selected === 0)
    return <section className="verdict"><h2>没有措施，{minutes} 分钟车站进水 {format('stationM3', headline(run.metrics, 'stationM3'))} m³</h2><p>这是对照。选另外两个方案，看能少进多少水，水又去了哪里。</p></section>
  const list = deltas(base.metrics, run.metrics), main = station(list), worse = list.filter((d) => d.trend === 'worse' && d !== main)
  // 复核：换另一种算法，看方向和幅度是否一致
  const [b, r] = [checks[0], checks[selected]], second = b.result && r.result ? station(deltas(b.result.metrics, r.result.metrics)) : null
  const agree = second && second.trend === main.trend, name = byPhysics ? '世界模型' : '物理计算'
  return (
    <section className="verdict" aria-live="polite">
      <h2>车站进水{says(main)}</h2>
      {second ? <p className={agree ? 'fine' : 'odd'}>{name}{agree ? `也说${says(second)}` : `不同意：${says(second)}。以物理计算为准`}</p> : <p>{name}{byPhysics ? '' : '复核'}中 {Math.round(50 * (b.progress + r.progress))}%</p>}
      {worse.length > 0 && <div className="cost"><b>代价</b><ul>{worse.map((d) => <li key={d.key}>{metricInfo[d.key].label}从 {format(d.key, d.before)} 升到 {format(d.key, d.after)} {metricInfo[d.key].unit}</li>)}</ul></div>}
      <p>{costText(terrain, plan.levels) || '还没有选措施，在下面选。'}</p>
    </section>
  )
})

export const CompareTable = memo(function CompareTable({ terrain, plans, selected, metric, pick, choose }: { terrain: Terrain; plans: PlanView[]; selected: number; metric: MetricKey; pick: (k: MetricKey) => void; choose: (i: number) => void }) {
  const base = plans[0].result
  const all = plans.map((p, i) => (i && base && p.result ? deltas(base.metrics, p.result.metrics) : null))
  return (
    <section>
      <table className="compare">
        <caption>同一场雨，只改措施</caption>
        <thead><tr><th scope="col"><span className="sr">指标</span></th>{plans.map((p, i) => <th key={i} scope="col" className={i === selected ? 'on' : ''}><button type="button" aria-pressed={i === selected} onClick={() => choose(i)}><i style={{ background: p.color }} />{p.name}</button></th>)}</tr></thead>
        <tbody>
          {metricKeys.map((k) => (
            <tr key={k} className={k === metric ? 'picked' : ''}>
              <th scope="row"><button type="button" aria-pressed={k === metric} onClick={() => pick(k)} title="在曲线图里看这一项">{metricInfo[k].short}<small>{metricInfo[k].total ? '累计' : '最高'} {metricInfo[k].unit}</small></button></th>
              {plans.map((p, i) => {
                const d = all[i]?.find((x) => x.key === k)
                return <td key={i} className={i === selected ? 'on' : ''}>{p.result ? <>{format(k, headline(p.result.metrics, k))}{d && <Change d={d} />}</> : <span className="wait">{p.error ? '出错' : `${Math.round(100 * p.progress)}%`}</span>}</td>
              })}
            </tr>))}
          <tr className="price"><th scope="row"><span>要做什么</span></th>{plans.map((p, i) => <td key={i} className={i === selected ? 'on' : ''}>{costText(terrain, p.levels).split('，').map((q) => <small key={q}>{q || '什么都不做'}</small>)}</td>)}</tr>
        </tbody>
      </table>
    </section>
  )
})

/** 世界模型和物理计算并排对账 */
export const CheckCard = memo(function CheckCard({ terrain, world, physics, names, colors, selected, card }: { terrain: Terrain; world: RunState[]; physics: RunState[]; names: string[]; colors: string[]; selected: number; card: ModelCard }) {
  const a = world[selected].result, b = physics[selected].result, total = (s: RunState) => (s.result ? headline(s.result.metrics, 'stationM3') : null)
  const pairs = world.map((w, i) => [total(w), total(physics[i])] as const), full = pairs.every(([x, y]) => x !== null && y !== null)
  const same = full && sameOrder(pairs.map((p) => p[0]!), pairs.map((p) => p[1]!)), time = (s?: number) => (s === undefined ? '—' : `${(s / 1000).toFixed(s < 9950 ? 1 : 0)} 秒`)
  const cell = (v: number | null, s: RunState) => (v === null ? <span className="wait">{s.error ? '出错' : `${Math.round(100 * s.progress)}%`}</span> : format('stationM3', v))
  return (
    <section>
      <table className="compare check">
        <caption>世界模型准不准</caption>
        <thead><tr><th scope="col">车站进水 m³</th><th scope="col">世界模型</th><th scope="col">物理计算</th><th scope="col">相差</th></tr></thead>
        <tbody>{names.map((n, i) => { const [x, y] = pairs[i]; return <tr key={n} className={i === selected ? 'on' : ''}><th scope="row"><i style={{ background: colors[i] }} />{n}</th><td>{cell(x, world[i])}</td><td>{cell(y, physics[i])}</td><td>{x !== null && y !== null ? `${x >= y ? '+' : '−'}${format('stationM3', Math.abs(x - y))}` : '—'}</td></tr> })}
          <tr><th scope="row">当前方案用时</th><td>{time(a?.elapsedMs)}</td><td>{time(b?.elapsedMs)}</td><td /></tr></tbody>
      </table>
      <p className={full && !same ? 'odd' : 'hint'}>{full ? (same ? '三个方案的排名两边一致。' : '三个方案的排名两边不一致，以物理计算为准。') : '物理计算在后台复核，算完会核对排名。'}{a && b && ` 当前方案有水的地方，水深平均差 ${checkAgainst(terrain, a, b).depthCm.toFixed(1)} cm。`}</p>
      {card.test.runs > 0 && <p className="hint">在训练时没见过的 {card.test.runs} 场推演上：有水处水深误差 {card.test.wetCm.toFixed(1)} cm，车站进水平均差 {format('stationM3', card.test.stationM3)} m³（平均进水 {format('stationM3', card.test.stationMeanM3)} m³），方案排名相关 {card.test.rank.toFixed(2)}（1 是完全一致）。</p>}
      <p className="hint">世界模型用显卡，物理计算用处理器的几个核，用时不能直接当作快多少倍。</p>
    </section>
  )
})

export const MeasureEditor = memo(function MeasureEditor({ terrain, levels, set, undo, canUndo, presets, readyMin, setReady }: { terrain: Terrain; levels: Levels; set: (next: Levels) => void; undo: () => void; canUndo: boolean; presets: { name: string; levels: Levels }[]; readyMin: number; setReady: (m: number) => void }) {
  const key = (l: Levels) => JSON.stringify(toActions(l).sort((a, b) => a.siteId.localeCompare(b.siteId))), now = key(levels)
  return (
    <section>
      <header><h3>我的方案</h3><button type="button" className="quiet" disabled={!canUndo} onClick={undo}>撤销</button><button type="button" className="quiet" disabled={!toActions(levels).length} onClick={() => set({})}>清空</button></header>
      <p className="hint">选每处措施的档位，或直接点 3D 图上的编号。</p>
      <div className="presets">{presets.map((p) => <button key={p.name} type="button" aria-pressed={key(p.levels) === now} onClick={() => set(p.levels)}>{p.name}</button>)}</div>
      <ol className="sites">
        {terrain.sites.map((site, i) => {
          const on = levels[site.id] ?? 0
          return (
            <li key={site.id} className={!on ? '' : on === site.levels.length - 1 ? 'up' : 'half'}>
              <b>{i + 1}</b><span>{site.name}<small>{site.note}</small></span>
              <div className="levels" role="group" aria-label={site.name}>
                {site.levels.map((_, l) => <button key={l} type="button" aria-pressed={on === l} onClick={() => set({ ...levels, [site.id]: l })}>{levelName(site, l)}</button>)}
              </div>
            </li>)
        })}
      </ol>
      <label className="slider"><span>第几分钟装好<b>{readyMin ? `第 ${readyMin} 分钟` : '一开始就装好'}</b></span>
        <input type="range" min={0} max={25} step={1} value={readyMin} onChange={(e) => setReady(+e.target.value)} /><small>装好之前按没有措施算。拖动看晚几分钟要多进多少水</small></label>
    </section>
  )
})

const storms: { key: 'rainMmH' | 'inflowM3s' | 'drainMmH'; label: string; unit: string; min: number; max: number; step: number; hint: string }[] = [
  { key: 'rainMmH', label: '雨量', unit: 'mm/h', min: 40, max: 200, step: 2, hint: '158 约等于 2023 年 9 月 7 日天文台一小时最高雨量' },
  { key: 'inflowM3s', label: '山坡来水', unit: 'm³/s', min: 0, max: 20, step: 0.5, hint: '上游 1.69 km² 里渠道接不住、流到街面的部分，假设值' },
  { key: 'drainMmH', label: '排水能力', unit: 'mm/h', min: 0, max: 60, step: 2, hint: '渠道堵塞时会变小，假设值' },
]
export const StormPanel = memo(function StormPanel({ scenario, set }: { scenario: Scenario; set: (s: Scenario) => void }) {
  return (
    <section>
      <header><h3>降雨条件</h3></header>
      <p className="hint">三个方案一起重算，保证雨和起始积水相同。</p>
      {storms.map(({ key, label, unit, hint, ...range }) => (
        <label className="slider" key={key}><span>{label}<b>{scenario[key]} {unit}</b></span>
          <input type="range" {...range} value={scenario[key]} onChange={(e) => set({ ...scenario, [key]: +e.target.value })} /><small>{hint}</small></label>))}
    </section>
  )
})
