import type { Action, Scenario } from './types.ts'

/** contracts/frame.schema.json 的头部。 */
export interface FrameHeader {
  frameVersion: '2.0'; terrainId: string; source: string
  nx: number; nz: number; cellM: number; minutes: number[]
  fields: ['h', 'hu', 'hv']; dtype: 'int16'; scale: number
  scenario: Scenario; actions: Action[]
  /** 各出口累计进水：exitsM3[第几个分钟][出口] */
  exitsM3: number[][]
}
const MAGIC = 0x31545141 // "AQT1"，小端

export function decodeFrames(buffer: ArrayBuffer): { header: FrameHeader; frames: Float32Array[] } {
  const view = new DataView(buffer)
  if (buffer.byteLength < 8 || view.getUint32(0, true) !== MAGIC) throw new Error('不是 AQT1 状态文件')
  const length = view.getUint32(4, true)
  if (8 + length > buffer.byteLength) throw new Error('状态文件头部不完整')
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, length))) as FrameHeader
  if (header.frameVersion !== '2.0' || header.dtype !== 'int16') throw new Error('不支持的状态文件版本')
  const cells = 3 * header.nx * header.nz
  if (buffer.byteLength !== 8 + length + 2 * cells * header.minutes.length) throw new Error('状态文件长度与头部不符')
  const frames = header.minutes.map((_, m) => {
    const out = new Float32Array(cells), base = 8 + length + 2 * cells * m
    for (let i = 0; i < cells; i++) out[i] = view.getInt16(base + 2 * i, true) * header.scale
    return out
  })
  return { header, frames }
}

export function encodeFrames(header: FrameHeader, frames: Float32Array[]): ArrayBuffer {
  let json = new TextEncoder().encode(JSON.stringify(header))
  if (json.length % 4) {
    const padded = new Uint8Array(json.length + 4 - (json.length % 4)).fill(32)
    padded.set(json); json = padded
  }
  const cells = 3 * header.nx * header.nz
  if (frames.length !== header.minutes.length || frames.some((f) => f.length !== cells)) throw new Error('状态与头部不符')
  const buffer = new ArrayBuffer(8 + json.length + 2 * cells * frames.length)
  const view = new DataView(buffer)
  view.setUint32(0, MAGIC, true); view.setUint32(4, json.length, true)
  new Uint8Array(buffer, 8, json.length).set(json)
  let at = 8 + json.length
  for (const f of frames)
    for (let i = 0; i < cells; i++, at += 2) {
      const v = Math.round(f[i] / header.scale)
      if (v < -32768 || v > 32767 || Number.isNaN(v)) throw new Error('数值超出 int16 范围，请调大 scale')
      view.setInt16(at, v, true)
    }
  return buffer
}
