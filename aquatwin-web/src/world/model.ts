/** 权重文件 AQW1：4 字节标识、4 字节头部长度、JSON 头部，其余是 float16。由 ../aquatwin-model/export_world.py 写出。 */
export interface ModelCard {
  /** 训练用了多少场推演、参数量 */
  runs: number; params: number; trainMinutes: number
  /** 在训练时没见过的方案和暴雨上的误差，见 aquatwin-model/evaluate.py */
  test: { runs: number; depthCm: number; wetCm: number; stationM3: number; stationMeanM3: number; rank: number }
}
/** scale[j]：第 j+1 分钟相对现在的变化量级，长度就是一次推几分钟 */
export interface Weights { terrainId: string; width: number[]; own: number; scale: number[]; card: ModelCard; tensors: Map<string, { shape: number[]; data: Float32Array }> }

export function halfToFloat(h: number) {
  const s = h & 0x8000 ? -1 : 1, e = (h >> 10) & 31, m = h & 1023
  return e === 0 ? s * m * 2 ** -24 : e === 31 ? (m ? NaN : s * Infinity) : s * (1 + m / 1024) * 2 ** (e - 15)
}
export function decodeWeights(buffer: ArrayBuffer): Weights {
  const view = new DataView(buffer)
  if (buffer.byteLength < 8 || view.getUint32(0, true) !== 0x31575141) throw new Error('不是 AQW1 权重文件')
  const length = view.getUint32(4, true), { tensors, ...header } = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length)))
  const values = new Uint16Array(buffer, 8 + length)
  const out: Weights['tensors'] = new Map()
  let at = 0
  for (const { name, shape } of tensors as { name: string; shape: number[] }[]) {
    const size = shape.reduce((a, b) => a * b, 1)
    out.set(name, { shape, data: Float32Array.from(values.subarray(at, at + size), halfToFloat) }); at += size
  }
  if (at !== values.length) throw new Error('权重文件长度与头部不符')
  return { ...header, tensors: out }
}
