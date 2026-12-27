/**
 * 水流线追踪。改写自 AirLab `scene/streamTrace.ts`（MIT，见 THIRD_PARTY_NOTICES.md）：
 * 保留 RK2 中点法、固体格无滑移插值、逐格跨面检查（不能抄墙角）；
 * 三维体素改成二维网格，温度换成水深，去掉了按空调出风口“美化”弯曲的那部分，画的就是算出来的流速。
 * 坐标单位 m，原点在网格西北角，x 向东，z 向南。
 */
export interface FlowField {
  nx: number; nz: number; cellM: number
  h: ArrayLike<number>; u: ArrayLike<number>; v: ArrayLike<number>
  blocked: ArrayLike<number>
}
export interface FlowLine { points: number[]; speeds: number[]; depths: number[] }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const finite = (v: number) => (Number.isFinite(v) ? v : 0)

function cellIndex(f: FlowField, x: number, z: number) {
  const c = Math.floor(x / f.cellM), r = Math.floor(z / f.cellM)
  return c < 0 || c >= f.nx || r < 0 || r >= f.nz ? -1 : r * f.nx + c
}

const sample = new Float64Array(3) // u, v, 水深
function sampleAt(f: FlowField, x: number, z: number) {
  const here = cellIndex(f, x, z)
  if (here < 0 || f.blocked[here]) return false
  const a = clamp(x / f.cellM - 0.5, 0, f.nx - 1), b = clamp(z / f.cellM - 0.5, 0, f.nz - 1)
  const c = Math.min(f.nx - 2, Math.floor(a)), r = Math.min(f.nz - 2, Math.floor(b))
  const sa = a - c, sb = b - r
  sample[0] = sample[1] = sample[2] = 0
  for (let corner = 0; corner < 4; corner++) {
    const j = (r + (corner >> 1)) * f.nx + c + (corner & 1)
    const w = (corner & 1 ? sa : 1 - sa) * (corner >> 1 ? sb : 1 - sb)
    if (f.blocked[j]) { sample[2] += w * finite(f.h[here]); continue }
    sample[0] += w * finite(f.u[j]); sample[1] += w * finite(f.v[j]); sample[2] += w * finite(f.h[j])
  }
  return true
}

/** 线段经过的每一格都不能是建筑；正好穿过格角时，两侧的格子也要检查。 */
function clear(f: FlowField, x: number, z: number, endX: number, endZ: number) {
  const free = (c: number, r: number) => c >= 0 && c < f.nx && r >= 0 && r < f.nz && !f.blocked[r * f.nx + c]
  let c = Math.floor(x / f.cellM), r = Math.floor(z / f.cellM)
  const ec = Math.floor(endX / f.cellM), er = Math.floor(endZ / f.cellM)
  if (!free(c, r) || !free(ec, er)) return false
  const dx = endX - x, dz = endZ - z, sc = Math.sign(dx), sr = Math.sign(dz)
  const tx = Math.abs(f.cellM / dx), tz = Math.abs(f.cellM / dz)
  let ax = sc ? (sc > 0 ? c + 1 - x / f.cellM : x / f.cellM - c) * tx : Infinity
  let az = sr ? (sr > 0 ? r + 1 - z / f.cellM : z / f.cellM - r) * tz : Infinity
  while (c !== ec || r !== er) {
    if (c === ec) ax = Infinity
    if (r === er) az = Infinity
    const t = Math.min(ax, az), crossC = ax <= t + 1e-12, crossR = az <= t + 1e-12
    if (crossC && crossR && (!free(c + sc, r) || !free(c, r + sr))) return false
    if (crossC) { c += sc; ax += tx }
    if (crossR) { r += sr; az += tz }
    if (!free(c, r)) return false
  }
  return true
}

export function traceFlow(f: FlowField, seeds: [number, number][], opts: { maxSteps?: number; minSpeed?: number; minDepth?: number } = {}): FlowLine[] {
  const { maxSteps = 60, minSpeed = 0.05, minDepth = 0.03 } = opts
  const step = 0.4 * f.cellM
  const lines: FlowLine[] = []
  for (const seed of seeds) {
    let [x, z] = seed
    const line: FlowLine = { points: [], speeds: [], depths: [] }
    for (let i = 0; i <= maxSteps && sampleAt(f, x, z); i++) {
      const speed = Math.hypot(sample[0], sample[1])
      if (speed <= minSpeed || sample[2] < minDepth) break
      line.points.push(x, z); line.speeds.push(speed); line.depths.push(sample[2])
      const mx = x + (0.5 * step * sample[0]) / speed, mz = z + (0.5 * step * sample[1]) / speed
      if (!clear(f, x, z, mx, mz) || !sampleAt(f, mx, mz)) break
      const mid = Math.hypot(sample[0], sample[1])
      if (mid <= minSpeed) break
      const nx = x + (step * sample[0]) / mid, nz = z + (step * sample[1]) / mid
      if (!clear(f, x, z, nx, nz)) break
      x = nx; z = nz
    }
    if (line.speeds.length > 2) lines.push(line)
  }
  return lines
}

/** 有明显水深和流速的格子里，每隔 stride 格放一个起点；位置固定，画面不会闪。 */
export function flowSeeds(f: FlowField, stride = 3, minDepth = 0.05, minSpeed = 0.12): [number, number][] {
  const out: [number, number][] = []
  for (let r = 1; r < f.nz - 1; r += stride)
    for (let c = 1 + ((r / stride) % 2 | 0); c < f.nx - 1; c += stride) {
      const i = r * f.nx + c
      if (!f.blocked[i] && f.h[i] > minDepth && Math.hypot(f.u[i], f.v[i]) > minSpeed) out.push([(c + 0.5) * f.cellM, (r + 0.5) * f.cellM])
    }
  return out
}
