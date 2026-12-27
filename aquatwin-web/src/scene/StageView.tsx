import { useEffect, useRef, useState } from 'react'
import type { Terrain } from '../engine/types.ts'
import { createStage, type Stage, type StageView as View } from './stage.ts'

export function StageView({ terrain, onSite, view, resetKey }: { terrain: Terrain; onSite: (id: string) => void; view: View; resetKey: number }) {
  const host = useRef<HTMLDivElement>(null), needle = useRef<SVGSVGElement>(null), stage = useRef<Stage>(), click = useRef(onSite)
  const [failed, setFailed] = useState(false)
  click.current = onSite
  useEffect(() => {
    try { stage.current = createStage(host.current!, terrain, (id) => click.current(id), (a) => { if (needle.current) needle.current.style.setProperty('--turn', `${a}rad`) }) } catch (e) { console.error(e); setFailed(true) }
    return () => { stage.current?.dispose(); stage.current = undefined }
  }, [terrain])
  useEffect(() => { stage.current?.set(view) }, [view, terrain])
  useEffect(() => { if (resetKey) stage.current?.home() }, [resetKey])
  return (
    <>
      <div className="stage-canvas" ref={host}>{failed && <p className="stage-failed">这个浏览器打不开 3D 画面。右侧的数字和曲线仍然可用。</p>}</div>
      <svg ref={needle} className="compass" viewBox="0 0 40 40" width="40" height="40" role="img" aria-label="指北针"><circle cx="20" cy="20" r="19" /><path d="M20 15l4 7h-8z" className="n" /><path d="M20 35l4-13h-8z" /><text x="20" y="13" textAnchor="middle">北</text></svg>
    </>
  )
}
