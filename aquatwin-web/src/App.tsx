import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import terrainJson from './data/terrain-wts.json'
import { physics } from './engine/physics.ts'
import type { MetricKey, PlanRequest, RunResult, Scenario, Terrain } from './engine/types.ts'
import { useRuns } from './engine/useRuns.ts'
import { format, metricInfo, metricKeys, toActions, type Levels } from './lib/compare.ts'
import { report } from './lib/report.ts'
import { StageView } from './scene/StageView.tsx'
import type { Mode } from './scene/stage.ts'
import { DEPTH_MAX_M, depthStops, ERROR_MAX_M, errorStops } from './scene/water.ts'
import { EXAGGERATION } from './scene/ground.ts'
import { TimelineChart } from './ui/TimelineChart.tsx'
import { CheckCard, CompareTable, MeasureEditor, StormPanel, Verdict, type PlanView } from './ui/Panels.tsx'
import { weights, world } from './world/engine.ts'

const terrain = terrainJson as unknown as Terrain
const NONE: Levels = {}
/** 房屋署和路政署 2024 年 5 月前完成的三项 */
const OFFICIAL: Levels = { b3: 2, steps: 2, south: 2 }
const names = ['没有措施', '官方三项', '我的方案']
const colors = ['#7a8791', '#6a4ce2', '#c93a7a']
const MINE = 2
const presets: { name: string; levels: Levels }[] = [
  { name: '官方三项', levels: OFFICIAL },
  { name: '三项＋石壆开口', levels: { ...OFFICIAL, median: 2 } },
  { name: '只挡广场南侧', levels: { plaza: 2 } },
  { name: '全部都做', levels: Object.fromEntries(terrain.sites.map((s) => [s.id, 2])) },
]
const modes: [Mode, string][] = [['world', '世界模型'], ['physics', '物理计算'], ['both', '并排看'], ['error', '看误差']]
const seconds = (r?: RunResult) => (r ? `${(r.elapsedMs / 1000).toFixed(r.elapsedMs < 9950 ? 1 : 0)} 秒` : '')

function download(content: string, name: string) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([content], { type: 'text/html;charset=utf-8' })); a.download = name; a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

export function App() {
  const [scenario, setScenario] = useState<Scenario>({ rainMmH: 158, inflowM3s: 8, drainMmH: 30, minutes: 30 })
  const [readyMin, setReady] = useState(0)
  // 撤销：改动前先存一份，最多 30 步（做法同 AirLab PlanEditor）
  const [history, setHistory] = useState<Levels[]>([presets[1].levels])
  const mine = history[history.length - 1]
  const [selected, choose] = useState(MINE)
  const [mode, setMode] = useState<Mode>('world')
  const [metric, pick] = useState<MetricKey>('stationM3')
  const [time, seek] = useState(30)
  const [playing, play] = useState(false)
  const [flow, setFlow] = useState(true)
  const [resetKey, reset] = useState(0)

  const levels = useMemo(() => [NONE, OFFICIAL, mine], [mine])
  const requests = useMemo<PlanRequest[]>(() => levels.map((l) => ({ planVersion: '2.0', terrainId: terrain.id, scenario, actions: toActions(l), readyMin })), [levels, scenario, readyMin])
  // 世界模型马上算；物理计算等手停下来再在后台慢慢复核
  const fast = useRuns(world, terrain, requests, selected, 80), slow = useRuns(physics, terrain, requests, selected, 900)
  const shown = mode === 'physics' ? slow : fast, other = mode === 'physics' ? fast : slow
  const view3 = useCallback((of: typeof fast): PlanView[] => names.map((name, i) => ({ name, color: colors[i], levels: levels[i], ...of.states[i] })), [levels])
  const plans = useMemo(() => view3(shown), [view3, shown.states]), checks = useMemo(() => view3(other), [view3, other.states])

  // 世界模型重算只要一两秒：先留着上一帧，变淡并写明“正在重算”。物理计算没算完就空着，绝不拿别的方案的水来顶替
  const last = useRef<RunResult | null>(null), a = fast.states[selected], b = slow.states[selected]
  if (a.result) last.current = a.result
  const view = useMemo(() => ({ mode, world: a.result ?? last.current, physics: b.result ?? null, time, levels: levels[selected], readyMin: levels[selected] === NONE ? 0 : readyMin, flow, stale: !a.result }), [mode, a.result, b.result, time, levels, selected, readyMin, flow])

  const setMine = useCallback((next: Levels) => { setHistory((h) => [...h.slice(-30), next]); choose(MINE) }, [])
  const undo = useCallback(() => { setHistory((h) => (h.length > 1 ? h.slice(0, -1) : h)); choose(MINE) }, [])
  const cycle = useCallback((id: string) => {
    const count = terrain.sites.find((s) => s.id === id)!.levels.length
    setHistory((h) => { const now = h[h.length - 1]; return [...h.slice(-30), { ...now, [id]: ((now[id] ?? 0) + 1) % count }] })
    choose(MINE)
  }, [])

  useEffect(() => {
    if (!playing) return
    let before = performance.now(), id = 0
    const tick = (now: number) => {
      const dt = Math.min(1, (now - before) / 1000); before = now // 画面卡顿时也按真实时间走
      seek((t) => Math.min(scenario.minutes, t + dt * 2.5))
      id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [playing, scenario.minutes])
  useEffect(() => { if (time >= scenario.minutes) play(false) }, [time, scenario.minutes])
  const jump = useCallback((t: number) => { play(false); seek(t) }, [])

  const wait = (name: string, s: typeof a, retry: () => void) => s.error ? <>{name}出错：{s.error} <button type="button" onClick={retry}>重试</button></> : <>{name}计算中 {Math.round(100 * s.progress)}%</>
  const missing = mode !== 'physics' && !a.result ? wait('世界模型', a, fast.retry) : mode !== 'world' && !b.result ? wait('物理计算', b, slow.retry) : null
  const now = shown.states[selected].result?.metrics[metric], done = fast.states.every((s) => s.result)
  const save = () => download(report(terrain, scenario, readyMin, names.map((name, i) => ({ name, levels: levels[i], world: fast.states[i].result!, physics: slow.states[i].result })), selected, weights.card), `AquaTwin-${names[selected]}.html`)
  const [stops, label, ends] = mode === 'error' ? [errorStops, '世界模型减物理计算', [`−${ERROR_MAX_M * 100} cm`, '一致', `+${ERROR_MAX_M * 100} cm`]] : [depthStops, '水深', ['0', `${(DEPTH_MAX_M * 100) / 2}`, `${DEPTH_MAX_M * 100}+ cm`]]
  return (
    <div className="app">
      <header className="top">
        <h1>AquaTwin HK<span>黄大仙站挡水方案推演</span></h1>
        <p className="synthetic">真实地形，来水量是假设值：只能比较方案，不能当预报</p>
        <button type="button" className="primary" disabled={!done} onClick={save}>导出方案建议</button>
      </header>
      <main>
        <div className="left">
          <div className={'stage' + (mode === 'both' ? ' split' : '')}>
            <StageView terrain={terrain} onSite={cycle} view={view} resetKey={resetKey} />
            <div className="switch" role="group" aria-label="查看哪个方案">{names.map((n, i) => <button key={n} type="button" aria-pressed={i === selected} onClick={() => choose(i)}><i style={{ background: colors[i] }} />{n}</button>)}</div>
            <div className="tools">
              <div className="modes" role="group" aria-label="看哪一种计算结果">{modes.map(([m, n]) => <button key={m} type="button" aria-pressed={m === mode} onClick={() => setMode(m)}>{n}</button>)}</div>
              <button type="button" aria-pressed={flow} onClick={() => setFlow((v) => !v)}>水流方向</button><button type="button" onClick={() => reset((n) => n + 1)}>复位视角</button>
            </div>
            {mode === 'both' && <div className="halves"><p><b>世界模型</b>{seconds(a.result)}</p><p><b>物理计算</b>{seconds(b.result)}</p></div>}
            {missing && <p className="busy" role="status">{missing}</p>}
            <div className="legend"><span>{label}</span><div style={{ background: `linear-gradient(90deg,${stops.join(',')})` }} /><p>{ends.map((e) => <em key={e}>{e}</em>)}</p><small>{mode === 'error' ? '紫色：世界模型偏浅；橙色：偏深' : `水深、矮墙和挡板的高度放大 ${EXAGGERATION} 倍`}</small><cite>地形：香港特区政府（CSDI）<br />部分建筑：<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap 贡献者</a></cite></div>
          </div>
          <div className="timeline">
            <div className="bar">
              <button type="button" className="play" aria-label={playing ? '暂停' : '播放'} onClick={() => { if (!playing && time >= scenario.minutes) seek(0); play((p) => !p) }}>
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">{playing ? <path d="M4 3h3v10H4zM9 3h3v10H9z" /> : <path d="M4 2.5v11l9-5.5z" />}</svg></button>
              <p><b>第 {Math.floor(time)} 分钟</b>{now && <>{names[selected]}，{metricInfo[metric].label} {format(metric, now[Math.min(now.length - 1, Math.floor(time))])} {metricInfo[metric].unit}</>}</p>
              <div className="metric" role="group" aria-label="曲线图显示哪一项">{metricKeys.map((k) => <button key={k} type="button" aria-pressed={k === metric} onClick={() => pick(k)}>{metricInfo[k].short}</button>)}</div>
            </div>
            <TimelineChart series={plans.map((p, i) => ({ name: p.name, color: p.color, result: p.result, check: checks[i].result }))} solid={mode === 'physics' ? '物理计算' : '世界模型'} dashed={mode === 'physics' ? '世界模型' : '物理计算'} metric={metric} selected={selected} time={time} minutes={scenario.minutes} readyMin={readyMin} seek={jump} />
          </div>
        </div>
        <aside>
          <Verdict terrain={terrain} plans={plans} checks={checks} selected={selected} minutes={scenario.minutes} byPhysics={mode === 'physics'} />
          <CompareTable terrain={terrain} plans={plans} selected={selected} metric={metric} pick={pick} choose={choose} />
          <CheckCard terrain={terrain} world={fast.states} physics={slow.states} names={names} colors={colors} selected={selected} card={weights.card} />
          <MeasureEditor terrain={terrain} levels={mine} set={setMine} undo={undo} canUndo={history.length > 1} presets={presets} readyMin={readyMin} setReady={setReady} />
          <StormPanel scenario={scenario} set={setScenario} />
          <details><summary>怎么算的，有哪些没考虑</summary>
            <p>两种算法用同一份地形、同一套矮墙和挡板，都先按现状下 5 分钟雨。<b>物理计算</b>逐步解二维浅水方程，{terrain.nx}×{terrain.nz} 格，每格 {terrain.cellM} m，在处理器上算。<b>世界模型</b>是从 {weights.card.runs} 场物理推演里学出来的神经网络，看当前水情和挡板，一次推 5 分钟，再接着推，在显卡上算。</p>
            <p>没有考虑：地下管网、挡板漏水、站内水流、2020 年之后的地形变化（官方三项和石壆开口除外）。山坡来水和排水能力是假设值，出口宽度和门槛按图估计，没有用实测水深校准过。</p>
            <p>{terrain.source}</p>
            <p>源代码和第三方许可：<a href="https://github.com/guangsenaxel/AquaTwin-HK" target="_blank" rel="noreferrer">github.com/guangsenaxel/AquaTwin-HK</a></p></details>
        </aside>
      </main>
    </div>
  )
}
