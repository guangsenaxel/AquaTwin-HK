import * as T from 'three'
import type { Terrain } from '../engine/types.ts'
import { flowSeeds, traceFlow, type FlowField } from './flowTrace.ts'
import { EXAGGERATION, type Ground } from './ground.ts'

/**
 * 沿流线移动的箭头。画法改写自 AirLab `scene/streamLayer.ts`（MIT，见 THIRD_PARTY_NOTICES.md）：
 * 实例化箭头加深色描边、两端缩放淡入淡出、系统要求减少动态效果时静止。
 */
const MAX = 900
interface Path { points: T.Vector3[]; length: number; speed: number }

export function createFlowLayer(t: Terrain, g: Ground) {
  const group = new T.Group()
  const n = t.nx * t.nz
  const blocked = new Uint8Array(n)
  for (const i of t.building) blocked[i] = 1
  const shape = new T.BufferGeometry() // 平放的箭头，尖端朝 +Z
  shape.setAttribute('position', new T.Float32BufferAttribute([0, 0, 0.6, -0.34, 0, -0.45, 0, 0, -0.18, 0, 0, 0.6, 0, 0, -0.18, 0.34, 0, -0.45], 3))
  const layer = (color: number, order: number) => {
    const mesh = new T.InstancedMesh(shape, new T.MeshBasicMaterial({ color, side: T.DoubleSide, transparent: true, opacity: 0.95, depthWrite: false }), MAX)
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage); mesh.frustumCulled = false; mesh.renderOrder = order; mesh.count = 0
    group.add(mesh)
    return mesh
  }
  const rim = layer(0x0b2c57, 2), arrows = layer(0xffffff, 3)
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let paths: Path[] = [], shown: Float32Array | null = null, clock = 0
  const pos = new T.Vector3(), dir = new T.Vector3(), scale = new T.Vector3(), quat = new T.Quaternion(), mat = new T.Matrix4(), ahead = new T.Vector3(0, 0, 1)

  function rebuild(frame: Float32Array) {
    const u = new Float32Array(n), v = new Float32Array(n)
    for (let i = 0; i < n; i++) if (frame[i] > 0.01) { u[i] = frame[n + i] / frame[i]; v[i] = frame[2 * n + i] / frame[i] }
    const field: FlowField = { nx: t.nx, nz: t.nz, cellM: t.cellM, h: frame, u, v, blocked }
    paths = traceFlow(field, flowSeeds(field), { maxSteps: 14 }).map(({ points, speeds, depths }) => {
      const list = speeds.map((_, i) => {
        const x = points[2 * i], z = points[2 * i + 1]
        return new T.Vector3(g.x(x), g.heightAt(x, z) + depths[i] * EXAGGERATION + 0.5, g.z(z))
      })
      let length = 0
      for (let i = 1; i < list.length; i++) length += list[i].distanceTo(list[i - 1])
      return { points: list, length, speed: speeds.reduce((a, b) => a + b, 0) / speeds.length }
    })
  }
  return {
    group,
    update(dt: number, frame: Float32Array | null, visible: boolean) {
      group.visible = visible && !!frame
      if (!group.visible) return
      if (frame !== shown) { shown = frame; rebuild(frame!) }
      if (!reduced.matches) clock += Math.min(dt, 0.06)
      let k = 0
      paths.forEach(({ points, length, speed }, i) => {
        if (k >= MAX) return
        // 箭头快慢与实际流速成正比，整体加快 9 倍方便观看
        const phase = (clock * ((speed * 9) / length) + i * 0.618) % 1
        const at = phase * (points.length - 1), j = Math.min(points.length - 2, Math.floor(at))
        pos.lerpVectors(points[j], points[j + 1], at - j)
        dir.subVectors(points[j + 1], points[j])
        if (dir.lengthSq() < 1e-9) return
        quat.setFromUnitVectors(ahead, dir.normalize())
        const e = Math.min(1, Math.min(phase / 0.15, (1 - phase) / 0.2)), s = (5.5 + 2.5 * Math.min(1, speed)) * e * e * (3 - 2 * e)
        if (s < 0.05) return
        mat.compose(pos, quat, scale.setScalar(s)); arrows.setMatrixAt(k, mat)
        mat.compose(pos, quat, scale.setScalar(s * 1.35)); rim.setMatrixAt(k, mat)
        k++
      })
      arrows.count = rim.count = k
      arrows.instanceMatrix.needsUpdate = rim.instanceMatrix.needsUpdate = true
    },
    dispose() { shape.dispose(); rim.dispose(); arrows.dispose(); (rim.material as T.Material).dispose(); (arrows.material as T.Material).dispose() },
  }
}
