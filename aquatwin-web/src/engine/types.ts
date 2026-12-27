// 与 contracts/ 一一对应。改这里之前先改契约。

/** 一项可选措施。wall 沿格边立墙，数值是板高 m；gap 打开中央石壆，数值是开口总长 m；sill 给出口加防水板，数值是板高 m。levels[0] 总是 0（不做）。 */
export interface Site {
  id: string; name: string; short: string; kind: 'wall' | 'gap' | 'sill'; levels: number[]; note: string
  /** 挡板真实长度 m；gap 为 0 */
  lengthM: number
  /** [方向, 行, 列, 墙脚高程]。方向 0 是这一格的东侧格边，1 是南侧格边；gap 只有前三项，按从先开到后开排列 */
  faces?: number[][]
  exits?: string[]
}
export interface Exit { id: string; row: number; col: number; widthM: number; sillM: number; offsetM: number }
export interface Terrain {
  terrainVersion: '2.0'; id: string; name: string; synthetic: boolean; source: string
  nx: number; nz: number; cellM: number; originHK1980: [number, number]
  groundM: number[]
  /** 窗口外侧一圈的地面：北、南、西、东 */
  edgeM: number[][]
  building: number[]; roofM: number[]
  /** 每格收几格的雨：屋顶的雨算到最近的地面格 */
  catchCells: number[]
  inflow: [number, number][]; upstreamKm2: number
  /** 现有矮墙：[方向, 行, 列, 墙顶高程] */
  walls: number[][]
  exits: Exit[]
  regions: { east: number[]; west: number[]; shop: number[]; pit: number[] }
  sites: Site[]
}
export interface Scenario { rainMmH: number; inflowM3s: number; drainMmH: number; minutes: number }
export interface Action { siteId: string; level: number }
/** readyMin：第几分钟装好，此前按现状算；不填就是第 0 分钟已经装好 */
export interface PlanRequest { planVersion: '2.0'; terrainId: string; scenario: Scenario; actions: Action[]; readyMin?: number }

export interface Metrics { stationM3: number[]; eastCm: number[]; westCm: number[]; shopCm: number[]; floodedM2: number[] }
export type MetricKey = keyof Metrics

/** 一次推演。frames[m] 是第 m 分钟的 [h, hu, hv]，按 idx = row*nx+col 排列后首尾相接。 */
export interface RunResult {
  source: 'world-model' | 'physics-browser'
  minutes: number
  frames: Float32Array[]
  metrics: Metrics
  /** 各出口累计进水：exitsM3[分钟][出口] */
  exitsM3: number[][]
  /** 水量收支误差：|流入−流出−存量变化| / 流入。世界模型不保证水量守恒，为 null */
  balanceError: number | null
  elapsedMs: number
}

export interface Job { key: string; request: PlanRequest }
export type Message = { key: string } & ({ progress: number } | { result: RunResult } | { error: string })
/** 一种计算方式：排队算这些方案，边算边汇报；返回的函数用来中途放弃 */
export type Engine = (terrain: Terrain, jobs: Job[], say: (message: Message) => void) => () => void
