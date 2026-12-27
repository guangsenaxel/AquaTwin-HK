import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { MetricKey, RunResult } from '../engine/types.ts'
import { format, metricInfo } from '../lib/compare.ts'

/** check 是另一种算法的结果，只给正在看的方案画虚线 */
export interface Series { name: string; color: string; result?: RunResult; check?: RunResult }
const LEFT = 52, RIGHT = 96, TOP = 24, BOTTOM = 24

function ticks(max: number) {
  if (!(max > 0)) return [0, 1]
  const raw = max / 3, p = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].find((k) => k * p >= raw)! * p
  return Array.from({ length: Math.ceil(max / step - 1e-9) + 1 }, (_, i) => +(i * step).toPrecision(6))
}

/** 曲线图同时是时间轴：点或拖动图面就跳到那一分钟，左右方向键也可以。 */
export function TimelineChart({ series, solid, dashed, metric, selected, time, minutes, readyMin, seek }: { series: Series[]; solid: string; dashed: string; metric: MetricKey; selected: number; time: number; minutes: number; readyMin: number; seek: (t: number) => void }) {
  const box = useRef<HTMLDivElement>(null), dragging = useRef(false)
  const [{ w, h }, setSize] = useState({ w: 640, h: 150 })
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    const o = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height }))
    o.observe(box.current!)
    return () => o.disconnect()
  }, [])
  const info = metricInfo[metric]
  const lines = series.map((s) => s.result?.metrics[metric])
  const check = series[selected].check?.metrics[metric]
  const axis = ticks(Math.max(0, ...lines.flatMap((l) => l ?? []), ...(check ?? [])))
  const top = axis[axis.length - 1]
  const x = (m: number) => LEFT + ((w - LEFT - RIGHT) * m) / minutes
  const y = (v: number) => TOP + (h - TOP - BOTTOM) * (1 - v / top)
  const at = (l: number[], t: number) => { const i = Math.min(l.length - 1, Math.floor(t)), j = Math.min(l.length - 1, i + 1); return l[i] + (l[j] - l[i]) * (t - i) }

  // 线尾名称：靠得太近时上下错开，并用细线连回线尾
  const ends = series.flatMap((s, i) => (lines[i] ? [{ i, name: s.name, end: y(lines[i]![minutes]), label: 0 }] : [])).sort((a, b) => a.end - b.end)
  ends.forEach((e, k) => { e.label = Math.max(e.end, k ? ends[k - 1].label + 15 : TOP - 4) })
  const over = ends.length ? ends[ends.length - 1].label - (h - BOTTOM + 4) : 0
  if (over > 0) for (let k = ends.length - 1, limit = h - BOTTOM + 4; k >= 0; k--) { ends[k].label = Math.min(ends[k].label, limit); limit = ends[k].label - 15 }

  const minuteAt = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect()
    return Math.min(minutes, Math.max(0, ((e.clientX - r.left - LEFT) / (w - LEFT - RIGHT)) * minutes))
  }
  const key = (e: KeyboardEvent) => {
    const to = { ArrowRight: Math.floor(time + 1.001), ArrowLeft: Math.ceil(time - 1.001), Home: 0, End: minutes }[e.key]
    if (to === undefined) return
    e.preventDefault(); seek(Math.min(minutes, Math.max(0, to)))
  }
  const tip = hover === null ? null : Math.round(hover)
  return (
    <div className="chart" ref={box} role="slider" tabIndex={0} aria-label="时间" aria-valuemin={0} aria-valuemax={minutes} aria-valuenow={Math.round(time)} aria-valuetext={`第 ${Math.round(time)} 分钟`}
      onKeyDown={key}
      onPointerDown={(e) => { dragging.current = true; e.currentTarget.setPointerCapture(e.pointerId); seek(minuteAt(e)) }}
      onPointerMove={(e) => { const m = minuteAt(e); setHover(m); if (dragging.current) seek(m) }}
      onPointerUp={() => { dragging.current = false }} onPointerCancel={() => { dragging.current = false }} onPointerLeave={() => setHover(null)}>
      <svg width={w} height={h} role="img" aria-label={`三个方案的${info.label}随时间变化`}>
        {axis.map((v) => <g key={v}><line className={v ? 'grid' : 'base'} x1={LEFT} x2={w - RIGHT} y1={y(v)} y2={y(v)} /><text className="tick" x={LEFT - 8} y={y(v) + 4} textAnchor="end">{v.toLocaleString('zh-CN')}</text></g>)}
        <text className="tick" x={LEFT - 8} y={11} textAnchor="end">{info.unit}</text>
        <g className="key"><line x1={LEFT + 4} x2={LEFT + 26} y1={8} y2={8} /><text className="tick" x={LEFT + 32} y={12}>{solid}</text>{check && <><line x1={LEFT + 96} x2={LEFT + 118} y1={8} y2={8} strokeDasharray="5 4" /><text className="tick" x={LEFT + 124} y={12}>{dashed}（{series[selected].name}）</text></>}</g>
        {readyMin > 0 && <g><line className="ready" x1={x(readyMin)} x2={x(readyMin)} y1={TOP} y2={h - BOTTOM} /><text className="tick" x={x(readyMin) + 5} y={h - BOTTOM - 6}>装好</text></g>}
        {Array.from({ length: Math.floor(minutes / 5) + 1 }, (_, i) => i * 5).map((m) => <text key={m} className="tick" x={x(m)} y={h - 6} textAnchor="middle">{m === minutes ? `${m} 分钟` : m}</text>)}
        {tip !== null && <line className="hair" x1={x(tip)} x2={x(tip)} y1={TOP} y2={h - BOTTOM} />}
        {[...series.keys()].sort((a, b) => Number(a === selected) - Number(b === selected)).map((i) => lines[i] && (
          <polyline key={i} points={lines[i]!.map((v, m) => `${x(m)},${y(v)}`).join(' ')} fill="none" stroke={series[i].color} strokeWidth={i === selected ? 3 : 2} strokeLinejoin="round" strokeLinecap="round" opacity={i === selected ? 1 : 0.75} />))}
        {check && <polyline points={check.map((v, m) => `${x(m)},${y(v)}`).join(' ')} fill="none" stroke={series[selected].color} strokeWidth={2} strokeDasharray="5 4" strokeLinejoin="round" />}
        <line className="now" x1={x(time)} x2={x(time)} y1={TOP - 8} y2={h - BOTTOM} />
        {series.map((s, i) => lines[i] && <circle key={i} cx={x(time)} cy={y(at(lines[i]!, time))} r={i === selected ? 5 : 4} fill={s.color} stroke="var(--panel)" strokeWidth={2} />)}
        {ends.map((e) => <g key={e.i}><path d={`M${w - RIGHT + 3} ${e.end}L${w - RIGHT + 14} ${e.label}`} stroke={series[e.i].color} strokeWidth={1.5} fill="none" /><text className={'end' + (e.i === selected ? ' on' : '')} x={w - RIGHT + 18} y={e.label + 4}>{e.name}</text></g>)}
      </svg>
      {tip !== null && lines.some(Boolean) && (
        <div className="tip" style={x(tip) > w / 2 ? { right: w - x(tip) + 12 } : { left: x(tip) + 12 }}>
          <b>第 {tip} 分钟</b>
          {series.map((s, i) => lines[i] && <span key={i}><i style={{ background: s.color }} />{s.name}<em>{format(metric, lines[i]![tip])} {info.unit}</em></span>)}
          {check && <span><i className="ring" style={{ borderColor: series[selected].color }} />{series[selected].name}，{dashed}<em>{format(metric, check[tip])} {info.unit}</em></span>}
        </div>)}
    </div>
  )
}
