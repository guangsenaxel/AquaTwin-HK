import type { Walls } from '../engine/plan.ts'
import type { Scenario, Terrain } from '../engine/types.ts'
import { planLayers, siteLayers } from './layers.ts'
import type { Weights } from './model.ts'

/**
 * 世界模型的显卡推理，直接写 WebGL2，不依赖外部库。
 * 每 4 个通道合成一张 RGBA 浮点纹理，一次最多画 4 张输出。卷积核按行放进几块 uniform 缓冲区：WebGL2 只保证每块 16 KB。
 * 网络结构见 ../aquatwin-model/world.py；tools/world-check.html 会和 PyTorch 的结果逐格核对。
 */
const GROUPS = 4
interface Conv { program: WebGLProgram; passes: { weights: WebGLBuffer[]; frame: WebGLFramebuffer; first: number; count: number }[]; src: WebGLTexture; plus?: WebGLTexture; size: number }

export class WorldGPU {
  private gl: WebGL2RenderingContext
  private programs = new Map<string, WebGLProgram>()
  private vao: WebGLVertexArrayObject
  private n: number
  private site
  private look: { fill: (planes: Float32Array[]) => void; convs: Conv[] }
  private step: Conv[]
  private still: WebGLTexture; private edges: WebGLTexture; private features: WebGLTexture; private featureFrame: WebGLFramebuffer; private delta: WebGLTexture
  private states: { texture: WebGLTexture; frame: WebGLFramebuffer }[] = []
  private pack: WebGLBuffer

  constructor(private terrain: Terrain, private model: Weights) {
    const gl = document.createElement('canvas').getContext('webgl2', { antialias: false, depth: false, powerPreference: 'high-performance' })
    if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('这个浏览器的显卡接口不支持浮点纹理')
    if (model.terrainId !== terrain.id) throw new Error('世界模型是为另一处地形训练的')
    this.gl = gl; this.n = terrain.nx; this.vao = gl.createVertexArray()!
    const n = this.n, [c0, c1, c2, c3] = model.width, s = (this.site = siteLayers(terrain))
    this.still = this.flat(n); this.edges = this.flat(n); this.write(this.still, n, [s.z, s.open, s.catchCells, s.feed])
    // 24 层输入里最后 8 层是“逐分钟偏离平均多少”，页面上的雨和来水是恒定的，这些层一直是 0（新建的纹理就是 0）
    this.features = this.stack(n, 24); this.featureFrame = this.target(this.features, 0, 4)
    this.delta = this.stack(n, 3 * model.scale.length); this.pack = gl.createBuffer()!

    // 地形和方案在四个尺度上的样子；方案不变就不用重算
    const C = 22, inputs = [this.stack(n, 24), ...[1, 2, 3].map((i) => this.stack(n >> i, 44))]
    const seen = model.width.map((c, i) => this.stack(n >> i, c))
    this.look = {
      convs: seen.map((out, i) => this.conv(`see.${i}`, inputs[i], out, n >> i, { kernel: i ? 1 : 3 })),
      fill: (planes) => {
        this.writeStack(inputs[0], n, planes)
        for (let i = 1; i < 4; i++) this.writeStack(inputs[i], n >> i, pool(planes, n, 1 << i))
      },
    }
    if (model.tensors.get('see.0.weight')!.shape[1] !== C) throw new Error('权重与图层数不符')

    // 往前推一段：下采样三次再还原，每一层都加上地形和方案
    const widths = [c0, c1, c2, c3], keep: WebGLTexture[] = [], run: Conv[] = []
    const block = (name: string, x: WebGLTexture, i: number) => {
      const mid = this.stack(n >> i, widths[i]), out = this.stack(n >> i, widths[i])
      run.push(this.conv(name + '.a', x, mid, n >> i, { kernel: 3, act: true }), this.conv(name + '.b', mid, out, n >> i, { kernel: 3, act: true, plus: x, gain: model.tensors.get(name + '.k')!.data[0] }))
      return out
    }
    let x = this.stack(n, c0)
    run.push(this.conv('head', this.features, x, n, { kernel: 3, plus: seen[0] }))
    x = block('enc.0.0', x, 0); keep.push(x)
    for (let i = 0; i < 3; i++) {
      const down = this.stack(n >> (i + 1), widths[i + 1])
      run.push(this.conv(`down.${i}`, x, down, n >> (i + 1), { kernel: 2, stride: 2, plus: seen[i + 1] }))
      x = block(`enc.${i + 1}.1`, block(`enc.${i + 1}.0`, down, i + 1), i + 1); keep.push(x)
    }
    for (const i of [2, 1, 0]) {
      const up = this.stack(n >> i, widths[i])
      run.push(this.conv(`up.${i}`, x, up, n >> i, { kernel: 1, up: true, plus: keep[i] }))
      x = block(`dec.${i}`, up, i)
    }
    run.push(this.conv('out', x, this.delta, n, { kernel: 3, act: true }))
    this.step = run
  }

  // ---------- 纹理 ----------
  private texture(target: number) {
    const gl = this.gl, t = gl.createTexture()!
    gl.bindTexture(target, t)
    for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(target, p, gl.NEAREST)
    return t
  }
  private flat(size: number) { const gl = this.gl, t = this.texture(gl.TEXTURE_2D); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, size, size); return t }
  private stack(size: number, channels: number) { const gl = this.gl, t = this.texture(gl.TEXTURE_2D_ARRAY); gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.RGBA32F, size, size, Math.ceil(channels / 4)); return t }
  private target(t: WebGLTexture, first: number, count: number) {
    const gl = this.gl, f = gl.createFramebuffer()!, slots = Array.from({ length: count }, (_, i) => gl.COLOR_ATTACHMENT0 + i)
    gl.bindFramebuffer(gl.FRAMEBUFFER, f)
    slots.forEach((slot, i) => gl.framebufferTextureLayer(gl.FRAMEBUFFER, slot, t, 0, first + i))
    gl.drawBuffers(slots)
    return f
  }
  private write(t: WebGLTexture, size: number, planes: ArrayLike<number>[]) { this.gl.bindTexture(this.gl.TEXTURE_2D, t); this.gl.texSubImage2D(this.gl.TEXTURE_2D, 0, 0, 0, size, size, this.gl.RGBA, this.gl.FLOAT, weave(planes, 0, size)) }
  private writeStack(t: WebGLTexture, size: number, planes: ArrayLike<number>[]) {
    const gl = this.gl
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, t)
    for (let l = 0; l * 4 < planes.length; l++) gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, l, size, size, 1, gl.RGBA, gl.FLOAT, weave(planes, l * 4, size))
  }

  // ---------- 着色器 ----------
  private program(body: string, samplers: string[]) {
    const have = this.programs.get(body)
    if (have) return have
    const gl = this.gl, p = gl.createProgram()!
    const add = (type: number, text: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, '#version 300 es\nprecision highp float;precision highp int;precision highp sampler2D;precision highp sampler2DArray;\n' + text); gl.compileShader(s); gl.attachShader(p, s); return s }
    add(gl.VERTEX_SHADER, 'void main(){gl_Position=vec4(vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.),0.,1.);}')
    const f = add(gl.FRAGMENT_SHADER, body)
    gl.linkProgram(p)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('着色器编译失败：' + (gl.getShaderInfoLog(f) || gl.getProgramInfoLog(p)))
    gl.useProgram(p)
    samplers.forEach((name, i) => gl.uniform1i(gl.getUniformLocation(p, name), i))
    this.programs.set(body, p)
    return p
  }
  private conv(name: string, src: WebGLTexture, out: WebGLTexture, size: number, o: { kernel: number; stride?: number; up?: boolean; act?: boolean; plus?: WebGLTexture; gain?: number }): Conv {
    const gl = this.gl, { shape: [co, ci], data } = this.model.tensors.get(name + '.weight')!, bias = this.model.tensors.get(name + '.bias')!.data
    const K = o.kernel, IN = Math.ceil(ci / 4), OUT = Math.ceil(co / 4), gain = o.gain ?? 1, room = Math.floor(gl.getParameter(gl.MAX_UNIFORM_BLOCK_SIZE) / 16)
    const G = Math.min(GROUPS, OUT, Math.floor(room / (4 * K * IN + 1))), passes: Conv['passes'] = [], rows = Array.from({ length: K }, (_, j) => j)
    if (G < 1) throw new Error('这块显卡的常量缓冲区太小')
    for (let first = 0; first < OUT; first += G) {
      const count = Math.min(G, OUT - first)
      const weights = rows.map((j) => { // 卷积核的第 j 行一块；mat4 按列存：列是输入通道，行是输出通道。偏置放在第 0 块末尾
        const w = new Float32Array(4 * G * (4 * K * IN + 1)), buffer = gl.createBuffer()!
        for (let k = 0; k < K; k++) for (let i = 0; i < ci; i++) for (let g = 0; g < G; g++) for (let r = 0; r < 4; r++) {
          const c = (first + g) * 4 + r
          if (c < co) w[16 * ((k * IN + (i >> 2)) * G + g) + 4 * (i & 3) + r] = gain * data[(c * ci + i) * K * K + j * K + k]
        }
        if (!j) for (let q = 0; q < 4 * G; q++) if (first * 4 + q < co) w[16 * K * IN * G + q] = gain * bias[first * 4 + q]
        gl.bindBuffer(gl.UNIFORM_BUFFER, buffer); gl.bufferData(gl.UNIFORM_BUFFER, w, gl.STATIC_DRAW)
        return buffer
      })
      passes.push({ weights, frame: this.target(out, first, count), first, count })
    }
    const each = (f: (g: number) => string) => Array.from({ length: G }, (_, g) => f(g)).join('')
    const at = o.up ? 'p>>1' : o.stride ? `p*${o.stride}` : 'p'
    const program = this.program(`uniform sampler2DArray src,plus;uniform int first;layout(std140) uniform;${rows.map((j) => `uniform W${j}{mat4 w${j}[${K * IN * G}];vec4 b${j}[${G}];};`).join('')}
${each((g) => `layout(location=${g}) out vec4 o${g};`)}
void main(){ivec2 p=ivec2(gl_FragCoord.xy),size=textureSize(src,0).xy,at=${at};${each((g) => `vec4 s${g}=b0[${g}];`)}
${rows.map((j) => `for(int i=0;i<${K};i++){ivec2 q=at+ivec2(i,${j})${K === 3 ? '-1' : ''};${K === 3 ? 'if(any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,size)))continue;' : ''}
int k=i*${IN * G};for(int c=0;c<${IN};c++,k+=${G}){vec4 v=texelFetch(src,ivec3(q,c),0);${o.act ? 'v/=1.+exp(-v);' : ''}${each((g) => `s${g}+=w${j}[k+${g}]*v;`)}}}`).join('\n')}
${each((g) => `o${g}=s${g}${o.plus ? `+texelFetch(plus,ivec3(p,first+${g}),0)` : ''};`)}}`, ['src', 'plus'])
    rows.forEach((j) => gl.uniformBlockBinding(program, gl.getUniformBlockIndex(program, 'W' + j), j))
    return { program, passes, src, plus: o.plus, size }
  }
  private draw(c: Conv) {
    const gl = this.gl
    gl.useProgram(c.program); gl.viewport(0, 0, c.size, c.size)
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D_ARRAY, c.plus ?? null); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D_ARRAY, c.src)
    for (const p of c.passes) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, p.frame); p.weights.forEach((w, j) => gl.bindBufferBase(gl.UNIFORM_BUFFER, j, w))
      if (c.plus) gl.uniform1i(gl.getUniformLocation(c.program, 'first'), p.first)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
    }
  }
  private pass(program: WebGLProgram, frame: WebGLFramebuffer, textures: [number, WebGLTexture][], values: Record<string, number> = {}) {
    const gl = this.gl
    gl.useProgram(program); gl.viewport(0, 0, this.n, this.n); gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
    textures.forEach(([target, t], i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(target, t) })
    for (const [k, v] of Object.entries(values)) gl.uniform1f(gl.getUniformLocation(program, k), v)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }

  private setPlan(w: Walls) {
    const { planes, crest } = planLayers(this.terrain, this.site, w), n = this.n, own = this.model.tensors.get('own')!.data
    this.write(this.edges, n, [crest[0], crest[1], this.site.shut[0].map((v) => 1 - v), this.site.shut[1].map((v) => 1 - v)])
    this.look.fill([...this.site.planes, ...planes, ...Array.from({ length: this.model.own }, (_, i) => own.subarray(i * n * n, (i + 1) * n * n))])
    this.look.convs.forEach((c) => this.draw(c))
  }

  /**
   * 从干地开始，一次推 5 分钟，接着用推出来的水情再推下一段。parts 依次给出每段时间用哪个方案、用到第几分钟；
   * 方案变动时提前断开，从那一刻的水情重新起步。每推一段让出一次主线程，画面不会卡住。返回每一分钟的 [h, hu, hv]。
   */
  async rollout(s: Scenario, parts: { until: number; walls: Walls }[], pause: (done: number) => Promise<boolean>): Promise<Float32Array[] | null> {
    const gl = this.gl, n = this.n, T2 = gl.TEXTURE_2D, TA = gl.TEXTURE_2D_ARRAY, scale = this.model.scale, minutes = parts[parts.length - 1].until
    while (this.states.length <= minutes) { const texture = this.flat(n), frame = gl.createFramebuffer()!; gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, T2, texture, 0); this.states.push({ texture, frame }) }
    gl.bindVertexArray(this.vao); gl.disable(gl.BLEND)
    const see = this.program(`uniform sampler2D state,still,edges;uniform float rain,inflow,drain;layout(location=0) out vec4 a;layout(location=1) out vec4 b;layout(location=2) out vec4 c;layout(location=3) out vec4 d;
float level(ivec2 q){return max(q.x,q.y)>=${n}?0.:texelFetch(state,q,0).x+texelFetch(still,q,0).x;}
void main(){ivec2 p=ivec2(gl_FragCoord.xy);vec4 s=texelFetch(state,p,0),g=texelFetch(still,p,0),e=texelFetch(edges,p,0);float h=s.x;
vec2 own=max(vec2(h+g.x)-e.xy,0.),other=max(vec2(level(p+ivec2(1,0)),level(p+ivec2(0,1)))-e.xy,0.);
a=vec4(h*2.,min(1.,h*20.),s.yz*2.);b=vec4(clamp((own-other)*e.zw*3.,-2.,2.),min(max(own,other)*e.zw*3.,2.));
c=vec4(sqrt(h*4.+.01)-.1,rain/6e4*g.z*50.,min(6.,inflow*60.*g.w)*.5,drain/6e4*g.z*50.);d=vec4(rain/100.,inflow/10.,0.,0.);}`, ['state', 'still', 'edges'])
    // 落下的雨和排走的水是已知量，先直接加减；网络只管水往哪流。第 j 分钟的三个量存在第 3j、3j+1、3j+2 层
    const move = this.program(`uniform sampler2D state,still;uniform sampler2DArray delta;uniform float fall,scale,minute;layout(location=0) out vec4 o;
float d(ivec2 p,int k){return scale*texelFetch(delta,ivec3(p,k>>2),0)[k&3];}
void main(){ivec2 p=ivec2(gl_FragCoord.xy);int k=3*int(minute);vec4 s=texelFetch(state,p,0),g=texelFetch(still,p,0);
float h=max(0.,max(0.,s.x+fall*g.z)+d(p,k))*g.y;o=vec4(h,(s.yz+vec2(d(p,k+1),d(p,k+2)))*g.y*(h>1e-3?1.:0.),0.);}`, ['state', 'still', 'delta'])
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.states[0].frame); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT)
    let m = 0
    for (const { until, walls } of parts) {
      if (m < until) this.setPlan(walls)
      while (m < until) {
        const take = Math.min(scale.length, until - m), from = this.states[m].texture
        this.pass(see, this.featureFrame, [[T2, from], [T2, this.still], [T2, this.edges]], { rain: s.rainMmH, inflow: s.inflowM3s, drain: s.drainMmH })
        this.step.forEach((c) => this.draw(c))
        for (let j = 0; j < take; j++) this.pass(move, this.states[m + j + 1].frame, [[T2, from], [T2, this.still], [TA, this.delta]], { fall: ((s.rainMmH - s.drainMmH) * (j + 1)) / 6e4, scale: scale[j], minute: j })
        m += take
        gl.flush()
        if (!(await pause(m))) return null
        gl.bindVertexArray(this.vao)
      }
    }
    // 一次取回所有分钟，等显卡算完再读，不堵主线程
    const bytes = 16 * n * n
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pack); gl.bufferData(gl.PIXEL_PACK_BUFFER, bytes * (minutes + 1), gl.STREAM_READ)
    for (let m = 0; m <= minutes; m++) { gl.bindFramebuffer(gl.FRAMEBUFFER, this.states[m].frame); gl.readPixels(0, 0, n, n, gl.RGBA, gl.FLOAT, bytes * m) }
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!
    gl.flush()
    while (gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) if (!(await pause(minutes))) return null
    gl.deleteSync(fence)
    if (gl.isContextLost()) throw new Error('显卡中断了计算')
    const raw = new Float32Array(4 * n * n * (minutes + 1))
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, this.pack); gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, raw); gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null)
    return Array.from({ length: minutes + 1 }, (_, m) => {
      const out = new Float32Array(3 * n * n), from = 4 * n * n * m
      for (let i = 0; i < n * n; i++) { out[i] = raw[from + 4 * i]; out[n * n + i] = raw[from + 4 * i + 1]; out[2 * n * n + i] = raw[from + 4 * i + 2] }
      return out
    })
  }
}

/** 每 4 张图交错成 RGBA，不够 4 张的补 0 */
function weave(planes: ArrayLike<number>[], first: number, size: number) {
  const out = new Float32Array(4 * size * size)
  for (let c = 0; c < 4; c++) { const p = planes[first + c]; if (p) for (let i = 0; i < size * size; i++) out[4 * i + c] = p[i] }
  return out
}
/** 平均池化接最大池化，顺序同 world.py 的 look() */
export function pool(planes: Float32Array[], n: number, k: number) {
  const m = n / k, mean = planes.map(() => new Float32Array(m * m)), most = planes.map(() => new Float32Array(m * m).fill(-Infinity))
  planes.forEach((p, c) => { for (let r = 0; r < n; r++) for (let q = 0; q < n; q++) { const j = Math.floor(r / k) * m + Math.floor(q / k), v = p[r * n + q]; mean[c][j] += v / (k * k); if (v > most[c][j]) most[c][j] = v } })
  return [...mean, ...most]
}
