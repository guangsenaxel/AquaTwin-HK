import * as T from 'three'
import type { Terrain } from '../engine/types.ts'
import photo from '../data/ground-wts.jpg?inline'

/** 水深、矮墙和挡板按这个倍数画高，否则在 500 m 宽的沙盘上看不见。界面上必须写明。 */
export const EXAGGERATION = 3
/** 楼最多画到这么高，免得挡住马路。只影响画面。 */
export const ROOF_CAP_M = 36

export interface Ground {
  sizeX: number; sizeZ: number
  /** 网格坐标（m，原点西北角）→ 场景坐标 */
  x: (gridX: number) => number; z: (gridZ: number) => number
  heightAt: (gridX: number, gridZ: number) => number
  cell: (row: number, col: number) => number
}
export function groundOf(t: Terrain): Ground {
  const sizeX = t.nx * t.cellM, sizeZ = t.nz * t.cellM
  const cell = (r: number, c: number) => t.groundM[Math.min(t.nz - 1, Math.max(0, r)) * t.nx + Math.min(t.nx - 1, Math.max(0, c))]
  return {
    sizeX, sizeZ, cell, x: (g) => g - sizeX / 2, z: (g) => g - sizeZ / 2,
    heightAt(gx, gz) {
      const a = gx / t.cellM - 0.5, b = gz / t.cellM - 0.5, c = Math.floor(a), r = Math.floor(b), u = a - c, v = b - r
      return (cell(r, c) * (1 - u) + cell(r, c + 1) * u) * (1 - v) + (cell(r + 1, c) * (1 - u) + cell(r + 1, c + 1) * u) * v
    },
  }
}

/** 高度相同、连成一片的格子拼成尽量大的矩形，用来画楼。 */
export function rectangles(t: Terrain, height: Map<number, number>) {
  const left = new Map(height), out: { r0: number; r1: number; c0: number; c1: number; top: number }[] = []
  for (const i of [...height.keys()].sort((a, b) => a - b)) {
    const top = left.get(i)
    if (top === undefined) continue
    const r0 = Math.floor(i / t.nx), c0 = i % t.nx, same = (r: number, c: number) => c < t.nx && left.get(r * t.nx + c) === top
    let c1 = c0 + 1, r1 = r0 + 1
    while (same(r0, c1)) c1++
    const full = (r: number) => { for (let c = c0; c < c1; c++) if (!same(r, c)) return false; return true }
    while (r1 < t.nz && full(r1)) r1++
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) left.delete(r * t.nx + c)
    out.push({ r0, r1, c0, c1, top })
  }
  return out
}

/** 以格心为顶点的曲面，地面和水面共用同一套三角形，水面才不会和地面交错闪烁。 */
export function surface(t: Terrain, g: Ground) {
  const cols = [0, ...Array.from({ length: t.nx }, (_, c) => (c + 0.5) * t.cellM), g.sizeX]
  const rows = [0, ...Array.from({ length: t.nz }, (_, r) => (r + 0.5) * t.cellM), g.sizeZ]
  const position: number[] = [], uv: number[] = [], index: number[] = []
  rows.forEach((gz, r) => cols.forEach((gx, c) => {
    position.push(g.x(gx), g.cell(r - 1, c - 1), g.z(gz)); uv.push(gx / g.sizeX, gz / g.sizeZ)
  }))
  const w = cols.length
  for (let r = 0; r < rows.length - 1; r++) for (let c = 0; c < w - 1; c++) {
    const a = r * w + c
    index.push(a, a + w, a + 1, a + 1, a + w, a + w + 1)
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(position, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  return { geometry, cols, rows }
}

const matrix = new T.Matrix4(), turn = new T.Quaternion()
/** 一批同色的盒子：[中心 x, 底 y, 中心 z, 宽, 高, 深] */
export function boxes(list: number[][], color: number, shadow = true) {
  const mesh = new T.InstancedMesh(new T.BoxGeometry(), new T.MeshStandardMaterial({ color, roughness: 0.85 }), list.length)
  list.forEach(([x, y, z, w, h, d], i) => mesh.setMatrixAt(i, matrix.compose(new T.Vector3(x, y + h / 2, z), turn, new T.Vector3(w, h, d))))
  mesh.castShadow = mesh.receiveShadow = shadow
  return mesh
}
/** 沿格边立的薄墙。faces 是 [方向, 行, 列, 墙脚高程]，top 是墙顶比墙脚高多少 m */
export function wallBoxes(t: Terrain, g: Ground, faces: { k: number; r: number; c: number; foot: number; tall: number }[], thick: number) {
  return faces.map(({ k, r, c, foot, tall }) => {
    const x = g.x((k ? c + 0.5 : c + 1) * t.cellM), z = g.z((k ? r + 1 : r + 0.5) * t.cellM), low = Math.min(g.cell(r, c), k ? g.cell(r + 1, c) : g.cell(r, c + 1)) - 0.5
    return [x, low, z, k ? t.cellM + thick : thick, foot + tall * EXAGGERATION - low, k ? thick : t.cellM + thick]
  })
}

export function buildCity(t: Terrain, g: Ground, ready: () => void) {
  const group = new T.Group(), { geometry, cols, rows } = surface(t, g)
  const map = new T.TextureLoader().load(photo, ready)
  map.colorSpace = T.SRGBColorSpace; map.flipY = false; map.anisotropy = 8
  const top = new T.Mesh(geometry, new T.MeshStandardMaterial({ map, roughness: 1 }))
  top.receiveShadow = true
  group.add(top)

  // 沙盘四壁
  const base = Math.min(...t.groundM) - 10, wall: number[] = []
  const quad = (ax: number, az: number, ay: number, bx: number, bz: number, by: number) =>
    wall.push(ax, ay, az, ax, base, az, bx, by, bz, bx, by, bz, ax, base, az, bx, base, bz)
  const W = cols.length - 1, H = rows.length - 1, y = (r: number, c: number) => g.cell(r - 1, c - 1)
  for (let c = 0; c < W; c++) {
    quad(g.x(cols[c]), g.z(g.sizeZ), y(H, c), g.x(cols[c + 1]), g.z(g.sizeZ), y(H, c + 1))
    quad(g.x(cols[c + 1]), g.z(0), y(0, c + 1), g.x(cols[c]), g.z(0), y(0, c))
  }
  for (let r = 0; r < H; r++) {
    quad(g.x(0), g.z(rows[r]), y(r, 0), g.x(0), g.z(rows[r + 1]), y(r + 1, 0))
    quad(g.x(g.sizeX), g.z(rows[r + 1]), y(r + 1, W), g.x(g.sizeX), g.z(rows[r]), y(r, W))
  }
  const skirt = new T.BufferGeometry()
  skirt.setAttribute('position', new T.Float32BufferAttribute(wall, 3)); skirt.computeVertexNormals()
  group.add(new T.Mesh(skirt, new T.MeshStandardMaterial({ color: 0xaab5b9, roughness: 1 })))

  // 楼：屋顶高度取整到 3 m 再拼成块
  const roofs = new Map(t.building.map((i, k) => [i, Math.max(3, Math.round(Math.min(ROOF_CAP_M, t.roofM[k]) / 3) * 3)]))
  group.add(boxes(rectangles(t, roofs).map(({ r0, r1, c0, c1, top }) => {
    let low = Infinity, sum = 0
    for (let r = r0; r < r1; r++) for (let c = c0; c < c1; c++) { low = Math.min(low, g.cell(r, c)); sum += g.cell(r, c) }
    const roof = sum / ((r1 - r0) * (c1 - c0)) + top
    return [g.x(((c0 + c1) / 2) * t.cellM), low - 1, g.z(((r0 + r1) / 2) * t.cellM), (c1 - c0) * t.cellM, roof - low + 1, (r1 - r0) * t.cellM]
  }), 0xf6f8f8))
  return group
}
