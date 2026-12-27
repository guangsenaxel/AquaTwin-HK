import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js'
import type { RunResult, Terrain } from '../engine/types.ts'
import { levelName, type Levels } from '../lib/compare.ts'
import { boxes, buildCity, EXAGGERATION, groundOf, wallBoxes } from './ground.ts'
import { createFlowLayer } from './flowLayer.ts'
import { createWater } from './water.ts'

const BARRIER = 0xe0601f, OLD_WALL = 0x76838b

/** 看哪一种结果：世界模型、物理计算、左右并排、两者之差 */
export type Mode = 'world' | 'physics' | 'both' | 'error'
export interface StageView { mode: Mode; world: RunResult | null; physics: RunResult | null; time: number; levels: Levels; readyMin: number; flow: boolean; stale: boolean }

export function createStage(host: HTMLElement, terrain: Terrain, onSite: (id: string) => void, onTurn: (radians: number) => void) {
  const g = groundOf(terrain), dx = terrain.cellM
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap; renderer.shadowMap.autoUpdate = false
  const labels = new CSS2DRenderer()
  labels.domElement.className = 'stage-labels'
  host.append(renderer.domElement, labels.domElement)

  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(30, 1, 5, 4000)
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true; controls.dampingFactor = 0.08
  controls.minDistance = 80; controls.maxDistance = 1500; controls.maxPolarAngle = 1.35
  const home = () => { // 从北往南看：北面是空旷的庙宇广场，不会挡住马路
    controls.target.set(-14, 14, 22)
    camera.position.setFromSphericalCoords(500 * Math.max(1, 1.35 / camera.aspect), 0.72, Math.PI + 0.22).add(controls.target)
  }

  scene.add(new T.HemisphereLight(0xffffff, 0xb9c4c9, 1.9))
  const sun = new T.DirectionalLight(0xffffff, 2)
  sun.position.set(-300, 420, -160); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.8
  Object.assign(sun.shadow.camera, { left: -390, right: 390, top: 390, bottom: -390, near: 50, far: 1200 })
  const refresh = () => { renderer.shadowMap.needsUpdate = true }
  scene.add(sun, buildCity(terrain, g, refresh))

  // 每种计算结果各有自己的水面和箭头，并排时左右各画一份
  const layer = () => { const water = createWater(terrain, g), flow = createFlowLayer(terrain, g); scene.add(water.mesh, flow.group); return { water, flow } }
  const world = layer(), physics = layer(), error = createWater(terrain, g, true)
  scene.add(error.mesh)

  const tag = (x: number, y: number, z: number, element: HTMLElement) => { const o = new CSS2DObject(element); o.position.set(x, y, z); scene.add(o); return element }

  // 现有矮墙；开了排水口的那几段要能拿掉
  const foot = (k: number, r: number, c: number) => Math.max(g.cell(r, c), k ? g.cell(r + 1, c) : g.cell(r, c + 1))
  const old = terrain.walls.map(([k, r, c, top]) => ({ k, r, c, foot: foot(k, r, c), tall: Math.min(1.5, top - foot(k, r, c)) })), name = (k: number, r: number, c: number) => [k, r, c].join()
  let built: T.InstancedMesh[] = []
  const rebuild = (levels: Levels) => {
    built.forEach((m) => { scene.remove(m); m.geometry.dispose(); (m.material as T.Material).dispose() })
    const opened = new Set<string>(), boards: Parameters<typeof wallBoxes>[2] = [], extra: number[][] = []
    for (const site of terrain.sites) {
      const level = site.levels[levels[site.id] ?? 0]
      if (!level) continue
      if (site.kind === 'gap') for (const [k, r, c] of site.faces!.slice(0, Math.round(level / dx))) { opened.add(name(k, r, c)); extra.push([g.x((c + 0.5) * dx), g.cell(r, c) - 0.1, g.z((r + 1) * dx), dx, 0.45, 2.4]) }
      else if (site.kind === 'wall') for (const [k, r, c, base] of site.faces!) boards.push({ k, r, c, foot: base, tall: level })
      else for (const e of terrain.exits) if (site.exits!.includes(e.id)) extra.push([g.x((e.col + 0.5) * dx), g.cell(e.row, e.col) - 0.5, g.z((e.row + 0.5) * dx), 6.6, level * EXAGGERATION + 0.5, 6.6])
    }
    built = [boxes(wallBoxes(terrain, g, old.filter((f) => !opened.has(name(f.k, f.r, f.c))), 0.7), OLD_WALL), boxes([...wallBoxes(terrain, g, boards, 1.3), ...extra], BARRIER)]
    scene.add(...built); refresh()
  }

  // 车站出口：深色小亭加字母牌，进水后牌子变色并写出水量
  scene.add(boxes(terrain.exits.map((e) => [g.x((e.col + 0.5) * dx), g.cell(e.row, e.col) - 0.5, g.z((e.row + 0.5) * dx), 5, 6, 5]), 0x15212a))
  const exits = terrain.exits.map((e) => { const el = document.createElement('div'); el.className = 'tag tag-exit'; el.textContent = e.id; return tag(g.x((e.col + 0.5) * dx), g.cell(e.row, e.col) + 9, g.z((e.row + 0.5) * dx), el) })

  // 可选措施：每处一个能点的编号，用细杆举高，免得和出口牌叠在一起
  const pole = new T.LineBasicMaterial({ color: BARRIER })
  const sites = terrain.sites.map((site, i) => {
    const at = site.kind === 'sill' ? terrain.exits.filter((e) => site.exits!.includes(e.id)).map((e) => [e.row + 0.5, e.col + 0.5]) : site.faces!.map(([k, r, c]) => [k ? r + 1 : r + 0.5, k ? c + 0.5 : c + 1])
    const [row, col] = site.kind === 'gap' ? at[0] : [0, 1].map((k) => at.reduce((s, p) => s + p[k], 0) / at.length)
    const x = g.x(col * dx), z = g.z(row * dx), y = g.heightAt(col * dx, row * dx)
    const near = terrain.exits.some((e) => Math.hypot((e.col + 0.5 - col) * dx, (e.row + 0.5 - row) * dx) < 45), tall = near ? 46 : 26
    scene.add(new T.Line(new T.BufferGeometry().setFromPoints([new T.Vector3(x, y, z), new T.Vector3(x, y + tall, z)]), pole))
    const button = document.createElement('button')
    button.type = 'button'; button.tabIndex = -1 // 键盘用右侧面板操作
    button.className = 'tag tag-site'; button.textContent = String(i + 1); button.onclick = () => onSite(site.id)
    tag(x, y + tall, z, button)
    return { site, button }
  })

  let view: StageView = { mode: 'world', world: null, physics: null, time: 0, levels: {}, readyMin: 0, flow: true, stale: false }
  let standing: Levels | null = null, lost = false, framed = false, turned = NaN, width = 0, height = 0
  const clock = new T.Clock()
  const onLost = (e: Event) => { e.preventDefault(); lost = true }, onRestored = () => { lost = false; refresh() }
  renderer.domElement.addEventListener('webglcontextlost', onLost)
  renderer.domElement.addEventListener('webglcontextrestored', onRestored)
  const fit = () => { camera.aspect = (view.mode === 'both' ? width / 2 : width) / height; camera.updateProjectionMatrix(); labels.setSize(view.mode === 'both' ? width / 2 : width, height) }
  const observer = new ResizeObserver(() => {
    ;({ clientWidth: width, clientHeight: height } = host)
    if (!width || !height) return
    renderer.setSize(width, height); fit()
    if (!framed) { framed = true; home() }
  })
  observer.observe(host)
  rebuild({}); refresh()

  const minuteOf = (r: RunResult) => r.frames[Math.min(r.frames.length - 1, Math.round(view.time))]
  const only = (which: typeof world | null, difference = false) => {
    for (const l of [world, physics]) { l.water.mesh.visible = l === which; l.flow.group.visible = l === which && l.flow.group.visible }
    error.mesh.visible = difference
  }
  renderer.setAnimationLoop(() => {
    if (lost || !width || !height) return
    const dt = clock.getDelta(), { mode, time } = view
    controls.update()
    const angle = controls.getAzimuthalAngle()
    if (angle !== turned) onTurn((turned = angle))
    const use = (l: typeof world, r: RunResult | null, on: boolean) => { if (on) l.water.show(r?.frames ?? null, time); l.flow.update(dt, on && r ? minuteOf(r) : null, view.flow) }
    use(world, view.world, mode === 'world' || mode === 'both'); use(physics, view.physics, mode === 'physics' || mode === 'both')
    if (mode === 'both') {
      renderer.setScissorTest(true); renderer.autoClear = true
      const flowing = [world.flow.group.visible, physics.flow.group.visible]
      ;[world, physics].forEach((l, i) => {
        renderer.setViewport((i * width) / 2, 0, width / 2, height); renderer.setScissor((i * width) / 2, 0, width / 2, height)
        l.flow.group.visible = flowing[i]; only(l); renderer.render(scene, camera)
      })
      renderer.setScissorTest(false); renderer.setViewport(0, 0, width, height)
    } else {
      if (mode === 'error') error.show(view.physics && view.world ? view.world.frames : null, time, view.physics?.frames ?? null)
      only(mode === 'world' ? world : mode === 'physics' ? physics : null, mode === 'error')
      renderer.render(scene, camera)
    }
    labels.render(scene, camera)
  })

  return {
    set(next: StageView) {
      const up = next.time >= next.readyMin ? next.levels : {}
      if (!standing || JSON.stringify(up) !== JSON.stringify(standing)) rebuild((standing = up))
      for (const { site, button } of sites) {
        const level = next.levels[site.id] ?? 0, most = level === site.levels.length - 1
        button.classList.toggle('up', most); button.classList.toggle('half', level > 0 && !most)
        button.title = `${site.name}：${levelName(site, level)}，点一下换下一档`
      }
      const resized = (next.mode === 'both') !== (view.mode === 'both')
      view = next
      if (resized && width) fit()
      for (const l of [world, physics]) l.water.fade(next.stale ? 0.45 : 1)
      const run = next.mode === 'physics' ? next.physics : next.world, now = run?.exitsM3[Math.min(run.minutes, Math.floor(next.time))]
      exits.forEach((el, i) => {
        const v = now?.[i] ?? 0, text = v >= 1 ? `${terrain.exits[i].id}　${Math.round(v).toLocaleString('zh-CN')} m³` : terrain.exits[i].id
        if (el.textContent !== text) el.textContent = text
        el.classList.toggle('wet', v >= 1)
      })
    },
    home,
    dispose() {
      renderer.setAnimationLoop(null); observer.disconnect(); controls.dispose()
      for (const l of [world, physics]) { l.water.dispose(); l.flow.dispose() }
      error.dispose()
      scene.traverse((o) => {
        const m = o as T.Mesh
        m.geometry?.dispose()
        for (const x of [m.material].flat()) { (x as T.MeshStandardMaterial)?.map?.dispose(); x?.dispose() }
      })
      renderer.domElement.removeEventListener('webglcontextlost', onLost); renderer.domElement.removeEventListener('webglcontextrestored', onRestored)
      renderer.dispose(); renderer.domElement.remove(); labels.domElement.remove()
    },
  }
}
export type Stage = ReturnType<typeof createStage>
