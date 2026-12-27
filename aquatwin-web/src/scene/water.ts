import * as T from 'three'
import type { Terrain } from '../engine/types.ts'
import { EXAGGERATION, surface, type Ground } from './ground.ts'

/** 水深色标：单一蓝色由浅到深，范围固定，三个方案才能直接比颜色。 */
export const DEPTH_MAX_M = 0.8
export const depthStops = ['#b6d5f8', '#6aabf1', '#257de0', '#1757ac', '#0e3d7e']
/** 误差色标：紫 = 世界模型偏浅，橙 = 偏深，中间灰 = 一致 */
export const ERROR_MAX_M = 0.2
export const errorStops = ['#5b2fb0', '#a58add', '#d9dcde', '#eda75c', '#b4560a']

export type Frames = Float32Array[] | null
/** minus：给了就画两者之差（误差图），不给就画水深 */
export function createWater(t: Terrain, g: Ground, error = false) {
  const n = t.nx * t.nz, solid = new Uint8Array(n), stops = error ? errorStops : depthStops
  for (const i of t.building) solid[i] = 1
  const make = () => {
    const x = new T.DataTexture(new Uint16Array(2 * n), t.nx, t.nz, T.RGFormat, T.HalfFloatType)
    x.minFilter = x.magFilter = T.LinearFilter
    return x
  }
  const a = make(), b = make()
  // 两个通道：数值×权重、权重。建筑格权重为 0，插值时先相加再相除，水色不会渗进墙里（同 AirLab 温度场的处理）。
  const write = (texture: T.DataTexture, h: Float32Array | null, minus?: Float32Array) => {
    const px = texture.image.data as unknown as Uint16Array
    for (let i = 0; i < n; i++) {
      px[2 * i] = solid[i] || !h ? 0 : T.DataUtils.toHalfFloat(minus ? h[i] - minus[i] : h[i])
      px[2 * i + 1] = solid[i] ? 0 : T.DataUtils.toHalfFloat(1)
    }
    texture.needsUpdate = true
  }
  write(a, null); write(b, null)
  const k = stops.length - 1
  const material = new T.ShaderMaterial({
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    uniforms: { a: { value: a }, b: { value: b }, blend: { value: 0 }, fade: { value: 1 }, stops: { value: stops.map((c) => new T.Color(c)) } },
    vertexShader: `uniform sampler2D a,b; uniform float blend; varying vec2 at;
      void main(){ at=uv; vec2 s=mix(texture2D(a,uv).rg,texture2D(b,uv).rg,blend);
        vec3 p=position; p.y+=.12${error ? '' : `+${EXAGGERATION.toFixed(1)}*s.r/max(s.g,.001)`}; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }`,
    fragmentShader: `uniform sampler2D a,b; uniform float blend,fade; uniform vec3 stops[${k + 1}]; varying vec2 at;
      void main(){ vec2 s=mix(texture2D(a,at).rg,texture2D(b,at).rg,blend); if(s.g<.4)discard;
        float d=s.r/s.g; float k=clamp(${error ? `.5+.5*d/${ERROR_MAX_M.toFixed(2)}` : `d/${DEPTH_MAX_M.toFixed(2)}`},0.,1.)*${k}.; int i=min(int(k),${k - 1});
        float alpha=${error ? 'smoothstep(.01,.04,abs(d))' : 'smoothstep(.02,.1,d)'}*.93*fade; if(alpha<.01)discard;
        gl_FragColor=vec4(mix(stops[i],stops[i+1],k-float(i)),alpha);
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new T.Mesh(surface(t, g).geometry, material)
  mesh.renderOrder = 1; mesh.frustumCulled = false
  let shown: Frames = null, other: Frames = null, minute = -1
  return {
    mesh,
    show(frames: Frames, time: number, minus: Frames = null) {
      const last = (frames?.length ?? 1) - 1, i = Math.min(Math.floor(time), last), j = Math.min(i + 1, last)
      if (frames !== shown || minus !== other || i !== minute) {
        shown = frames; other = minus; minute = i
        write(a, frames ? frames[i] : null, minus?.[i]); write(b, frames ? frames[j] : null, minus?.[j])
      }
      material.uniforms.blend.value = Math.min(1, Math.max(0, time - i))
    },
    fade(v: number) { material.uniforms.fade.value = v },
    dispose() { a.dispose(); b.dispose(); mesh.geometry.dispose(); material.dispose() },
  }
}
