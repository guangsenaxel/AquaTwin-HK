import { metricsOf } from './metrics.ts'
import { NO_WALL, SPIN_UP_MIN, wallsOf, type Walls } from './plan.ts'
import type { PlanRequest, RunResult, Terrain } from './types.ts'

/**
 * 二维浅水方程的浏览器版。公式、步长规则与 ../aquatwin-model/swe.py（双精度基准）逐行对应，
 * tests/solver.test.ts 用它的结果核对：水面和水深线性重构、Chen & Noelle 界面处理、HLL 通量、隐式曼宁摩擦，
 * 矮墙和挡板是格边上的薄墙，出口按宽顶堰进水。
 */
const G = 9.81, DRY = 1e-3, MANNING = 0.02, WEIR = 1.7, DROP = 0.5, CFL = 0.35, WALL = 100
const FRICTION = G * MANNING * MANNING

export interface Solver {
  /** 往前算一分钟，返回各出口这一分钟的进水量 m³ */
  minute(rainMmH: number, inflowM3s: number, drainMmH: number, walls: Walls): number[]
  /** 当前状态的副本 [h, hu, hv] */
  state(): Float32Array
  balance(): number
}

export function createSolver(t: Terrain): Solver {
  const { nx, nz, cellM: dx } = t, n = nx * nz, w = nx + 2, size = w * (nz + 2), area = dx * dx
  const at = (r: number, c: number) => (r + 1) * w + c + 1
  const cells = new Int32Array(n)
  for (let r = 0, i = 0; r < nz; r++) for (let c = 0; c < nx; c++, i++) cells[i] = at(r, c)
  const F = () => new Float64Array(size)
  // 四周各多一格：外侧是真实地面，没有水
  const H = F(), U = F(), V = F(), Z = F(), W = F(), QU = F(), QV = F(), dh = F(), du = F(), dv = F(), east = F().fill(NO_WALL), south = F().fill(NO_WALL)
  const building = new Uint8Array(n), catchCells = Float64Array.from(t.catchCells), feed = new Float64Array(n), src = new Float64Array(n), cap = new Float64Array(n)
  for (const i of t.building) { building[i] = 1; catchCells[i] = 0 }
  for (const [i, share] of t.inflow) feed[i] = share / area
  for (let i = 0; i < n; i++) Z[cells[i]] = t.groundM[i] + building[i] * WALL
  for (let c = 0; c < nx; c++) { Z[at(-1, c)] = t.edgeM[0][c]; Z[at(nz, c)] = t.edgeM[1][c] }
  for (let r = 0; r < nz; r++) { Z[at(r, -1)] = t.edgeM[2][r]; Z[at(r, nx)] = t.edgeM[3][r] }
  W.set(Z)
  const doors = t.exits.map((e) => ({ p: at(e.row, e.col), k: (WEIR * e.widthM) / area }))
  let supplied = 0, removed = 0

  /** 沿一个方向扫过所有格边。s 是相邻两格的间隔，un/ut 是法向/切向流速，top 是格边上的墙顶。 */
  function sweep(s: number, count: number, lanes: number, start: number, lane: number, un: Float64Array, ut: Float64Array, dn: Float64Array, dt: Float64Array, top: Float64Array) {
    for (let l = 0, first = start; l < lanes; l++, first += lane) {
      let sha = 0, swa = 0, a = first // a 在西/北侧，b 在东/南侧；虚拟格不重构
      for (let f = 0; f <= count; f++, a += s) {
        const b = a + s, Ha = H[a], Hb = H[b], Wa = W[a], Wb = W[b]
        let shb = 0, swb = 0
        if (f < count && top[a] <= NO_WALL && top[b] <= NO_WALL) { // 不跨墙求坡度
          const h1 = Hb - Ha, h2 = H[b + s] - Hb, w1 = Wb - Wa, w2 = W[b + s] - Wb
          if (h1 * h2 > 0) shb = Math.abs(h1) < Math.abs(h2) ? h1 : h2
          if (w1 * w2 > 0) swb = Math.abs(w1) < Math.abs(w2) ? w1 : w2
          if (Hb > 0) dn[b] += G * Hb * (swb - shb)
        }
        if (Ha > 0 || Hb > 0) {
          const ha = Ha + 0.5 * sha, hb = Hb - 0.5 * shb, wa = Wa + 0.5 * swa, wb = Wb - 0.5 * swb, za = wa - ha, zb = wb - hb
          const high = za > zb ? za : zb, lid = top[a]
          let zl: number, zr: number
          if (lid > high) { zl = lid < wa ? lid : wa; zr = lid < wb ? lid : wb }
          else { const lowest = wa < wb ? wa : wb; zl = zr = high < lowest ? high : lowest }
          const hl = Math.max(0, Math.min(wa - zl, ha)), hr = Math.max(0, Math.min(wb - zr, hb))
          let mass = 0, mom = 0
          if (hl > 0 || hr > 0) {
            const ul = un[a], ur = un[b], cl = Math.sqrt(G * hl), cr = Math.sqrt(G * hr)
            let sl: number, sr: number
            if (hl <= 0) { sl = ur - 2 * cr; sr = ur + cr } else if (hr <= 0) { sl = ul - cl; sr = ul + 2 * cl } else { sl = Math.min(ul - cl, ur - cr); sr = Math.max(ul + cl, ur + cr) }
            if (sl > 0) sl = 0
            if (sr < 0) sr = 0
            const span = sr - sl > 1e-9 ? sr - sl : 1, ql = hl * ul, qr = hr * ur
            mass = (sr * ql - sl * qr + sl * sr * (hr - hl)) / span
            mom = (sr * (ql * ul + 0.5 * G * hl * hl) - sl * (qr * ur + 0.5 * G * hr * hr) + sl * sr * (qr - ql)) / span
          }
          const tan = mass * (mass > 0 ? ut[a] : ut[b])
          dh[a] += mass; dt[a] += tan; dn[a] += mom - 0.5 * G * (ha + hl) * Math.min(za - zl, DROP)
          dh[b] -= mass; dt[b] -= tan; dn[b] -= mom - 0.5 * G * (hb + hr) * Math.min(zb - zr, DROP)
        }
        sha = shb; swa = swb
      }
    }
  }

  function step(dt: number, sills: number[], gone: number[]) {
    dh.fill(0); du.fill(0); dv.fill(0)
    sweep(1, nx, nz, at(0, -1), w, U, V, du, dv, east)
    sweep(w, nz, nx, at(-1, 0), 1, V, U, dv, du, south)
    const k = dt / dx
    for (let c = 0; c < nx; c++) removed -= (dh[at(-1, c)] + dh[at(nz, c)]) * dt * dx
    for (let r = 0; r < nz; r++) removed -= (dh[at(r, -1)] + dh[at(r, nx)]) * dt * dx
    for (let i = 0; i < n; i++) {
      if (building[i]) continue
      const p = cells[i]
      let h = H[p] - k * dh[p], hu = QU[p] - k * du[p], hv = QV[p] - k * dv[p]
      if (h > DRY) {
        const slow = 0.5 + 0.5 * Math.sqrt(1 + (4 * dt * FRICTION * Math.sqrt(hu * hu + hv * hv)) / (h * h * Math.cbrt(h)))
        hu /= slow; hv /= slow
      } else { hu = 0; hv = 0; if (h < 0) { supplied -= h * area; h = 0 } }
      h += src[i] * dt
      const drained = Math.min(h, cap[i] * dt)
      h -= drained; removed += drained * area
      H[p] = h; QU[p] = hu; QV[p] = hv
    }
    doors.forEach(({ p, k: rate }, e) => { // 半隐式：扣完水以后的水深正好对应这一步的流量
      const h = H[p], over = Math.max(0, h - sills[e]), q = rate * Math.sqrt(over) * dt, enter = Math.min(h, (q * over) / (1 + 1.5 * q))
      H[p] = h - enter; gone[e] += enter * area; removed += enter * area
    })
  }
  /** 由守恒量求流速和水面 */
  function refresh() {
    let fastest = 0
    for (let i = 0; i < n; i++) {
      const p = cells[i], h = H[p]
      W[p] = h + Z[p]
      if (h > DRY) { U[p] = QU[p] / h; V[p] = QV[p] / h } else U[p] = V[p] = 0
      const s = Math.abs(U[p]) + Math.abs(V[p]) + Math.sqrt(G * h)
      if (s > fastest) fastest = s
    }
    return fastest
  }

  return {
    minute(rainMmH, inflowM3s, drainMmH, walls) {
      for (let i = 0; i < n; i++) {
        const p = cells[i]
        east[p] = walls.east[i]; south[p] = walls.south[i]
        src[i] = (rainMmH / 3.6e6) * catchCells[i] + feed[i] * inflowM3s; cap[i] = (drainMmH / 3.6e6) * catchCells[i]
        supplied += src[i] * 60 * area
      }
      const gone = doors.map(() => 0)
      let time = 0, fastest = refresh()
      while (time < 60 - 1e-6) {
        const limit = Math.min((CFL * dx) / Math.max(fastest * 1.2, 1), 1), count = Math.min(10, Math.max(1, Math.ceil((60 - time) / limit))), dt = Math.min(limit, (60 - time) / count)
        for (let j = 0; j < count; j++) { step(dt, walls.sills, gone); fastest = refresh() }
        time += count * dt
      }
      return gone
    },
    state() {
      const out = new Float32Array(3 * n)
      for (let i = 0; i < n; i++) { const p = cells[i]; out[i] = H[p]; out[n + i] = QU[p]; out[2 * n + i] = QV[p] }
      return out
    },
    balance() {
      let stored = 0
      for (let i = 0; i < n; i++) stored += H[cells[i]] * area
      return supplied ? Math.abs(supplied - removed - stored) / supplied : 0
    },
  }
}

/** 从干地开始：先按现状下 5 分钟雨，第 readyMin 分钟起换成所选方案。每算完一分钟汇报一次进度。 */
export function* simulateSteps(t: Terrain, request: PlanRequest, spinUp = SPIN_UP_MIN): Generator<number, RunResult> {
  const started = performance.now(), { rainMmH, inflowM3s, drainMmH, minutes } = request.scenario
  const solver = createSolver(t), now = wallsOf(t), then = wallsOf(t, request.actions)
  for (let m = 0; m < spinUp; m++) { solver.minute(rainMmH, inflowM3s, drainMmH, now); yield (m + 1) / (minutes + spinUp) }
  const frames = [solver.state()], exitsM3 = [t.exits.map(() => 0)]
  for (let m = 0; m < minutes; m++) {
    const gone = solver.minute(rainMmH, inflowM3s, drainMmH, m < (request.readyMin ?? 0) ? now : then)
    exitsM3.push(gone.map((v, e) => exitsM3[m][e] + v)); frames.push(solver.state())
    yield (spinUp + m + 1) / (minutes + spinUp)
  }
  return { source: 'physics-browser', minutes, frames, exitsM3, metrics: metricsOf(t, frames, exitsM3), balanceError: solver.balance(), elapsedMs: performance.now() - started }
}

export function simulate(t: Terrain, request: PlanRequest, spinUp = SPIN_UP_MIN): RunResult {
  const steps = simulateSteps(t, request, spinUp)
  for (;;) { const { done, value } = steps.next(); if (done) return value as RunResult }
}
