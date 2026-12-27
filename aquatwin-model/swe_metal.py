"""swe.py 的苹果显卡批量版：一个计算核心走完一步，一次算很多个方案。公式和步长规则与 swe.py 完全相同，精度为单精度。"""
import math, time
import numpy as np, torch
import swe

SOURCE = '''
#include <metal_stdlib>
using namespace metal;
constant float G = 9.81f, DRY = 1e-3f, DROP = 0.5f, NONE = -1000.0f, FRIC = %(fric).9ff;
struct Cell { float h, u, v, z; };
struct Flux { float mass, a, b, tan; };

static float minmod(float a, float b) { return a * b > 0 ? (abs(a) < abs(b) ? a : b) : 0.0f; }

static Flux face(float ha, float una, float uta, float za, float hb, float unb, float utb, float zb, float top) {
  float wa = ha + za, wb = hb + zb, step = min(max(za, zb), min(wa, wb));
  bool wall = top > max(za, zb);
  float zl = wall ? min(top, wa) : step, zr = wall ? min(top, wb) : step;
  float hl = max(0.0f, min(wa - zl, ha)), hr = max(0.0f, min(wb - zr, hb));
  float cl = sqrt(G * hl), cr = sqrt(G * hr);
  bool ld = hl <= 0, rd = hr <= 0;
  float sl = ld ? unb - 2 * cr : (rd ? una - cl : min(una - cl, unb - cr));
  float sr = rd ? una + 2 * cl : (ld ? unb + cr : max(una + cl, unb + cr));
  sl = min(sl, 0.0f); sr = max(sr, 0.0f);
  float span = sr - sl > 1e-9f ? sr - sl : 1.0f, ql = hl * una, qr = hr * unb;
  float mass = 0, mom = 0;
  if (!(ld && rd)) {
    mass = (sr * ql - sl * qr + sl * sr * (hr - hl)) / span;
    mom = (sr * (ql * una + 0.5f * G * hl * hl) - sl * (qr * unb + 0.5f * G * hr * hr) + sl * sr * (qr - ql)) / span;
  }
  Flux f;
  f.mass = mass; f.tan = mass * (mass > 0 ? uta : utb);
  f.a = mom - G * 0.5f * (ha + hl) * min(za - zl, DROP);
  f.b = mom - G * 0.5f * (hb + hr) * min(zb - zr, DROP);
  return f;
}

static Cell get(device const float* s, device const float* z, int n, int b, int r, int c) {
  const int nn = n * n, base = b * 3 * nn;
  Cell q; q.h = q.u = q.v = 0; q.z = z[(clamp(r, -1, n) + 1) * (n + 2) + clamp(c, -1, n) + 1];
  if (r >= 0 && r < n && c >= 0 && c < n) {
    int i = base + r * n + c; q.h = s[i];
    if (q.h > DRY) { q.u = s[nn + i] / q.h; q.v = s[2 * nn + i] / q.h; }
  }
  return q;
}

// 格 (r, c) 东侧（dir 0）或南侧（dir 1）格边上的墙顶
static float crest(device const float* w, int n, int b, int dir, int r, int c) {
  return r < 0 || r >= n || c < 0 || c >= n ? NONE : w[((b * 2 + dir) * n + r) * n + c];
}

kernel void advance(device const float* s [[buffer(0)]], device float* out [[buffer(1)]], device const float* z [[buffer(2)]],
    device const float* src [[buffer(3)]], device const float* cap [[buffer(4)]], device const float* weir [[buffer(5)]], device const float* sill [[buffer(6)]], device const float* walls [[buffer(13)]],
    device float* gone [[buffer(7)]], device const float* dts [[buffer(8)]], device const int* counts [[buffer(9)]],
    constant int& n [[buffer(10)]], constant float& dx [[buffer(11)]], constant int& k [[buffer(12)]], uint3 p [[thread_position_in_grid]]) {
  const int c = p.x, r = p.y, b = p.z, nn = n * n, at = r * n + c, base = b * 3 * nn;
  float h = s[base + at], hu = s[base + nn + at], hv = s[base + 2 * nn + at];
  if (k >= counts[b]) { out[base + at] = h; out[base + nn + at] = hu; out[base + 2 * nn + at] = hv; return; }
  const float dt = dts[b];
  float dh = 0, du = 0, dv = 0;
  for (int dir = 0; dir < 2; dir++) {
    Cell q[5]; for (int i = 0; i < 5; i++) q[i] = dir == 0 ? get(s, z, n, b, r, c + i - 2) : get(s, z, n, b, r + i - 2, c);
    float top[4]; for (int i = 0; i < 4; i++) top[i] = dir == 0 ? crest(walls, n, b, 0, r, c + i - 2) : crest(walls, n, b, 1, r + i - 2, c);
    const int pos = dir == 0 ? c : r;
    float sh[5] = {0}, sw[5] = {0}; // 虚拟格不重构
    for (int i = 1; i < 4; i++) if (pos + i - 2 >= 0 && pos + i - 2 < n) {
      if (top[i-1] > NONE || top[i] > NONE) continue; // 不跨墙求坡度
      sh[i] = minmod(q[i].h - q[i-1].h, q[i+1].h - q[i].h);
      sw[i] = minmod(q[i].h + q[i].z - q[i-1].h - q[i-1].z, q[i+1].h + q[i+1].z - q[i].h - q[i].z);
    }
    Flux f[2];
    for (int i = 0; i < 2; i++) {
      Cell A = q[i+1], B = q[i+2];
      float ha = A.h + 0.5f * sh[i+1], hb = B.h - 0.5f * sh[i+2];
      float za = A.h + A.z + 0.5f * sw[i+1] - ha, zb = B.h + B.z - 0.5f * sw[i+2] - hb;
      f[i] = dir == 0 ? face(ha, A.u, A.v, za, hb, B.u, B.v, zb, top[i+1]) : face(ha, A.v, A.u, za, hb, B.v, B.u, zb, top[i+1]);
    }
    float normal = f[1].a - f[0].b + G * q[2].h * (sw[2] - sh[2]), cross = f[1].tan - f[0].tan;
    dh += f[1].mass - f[0].mass;
    if (dir == 0) { du += normal; dv += cross; } else { dv += normal; du += cross; }
  }
  const float e = dt / dx;
  hu -= e * du; hv -= e * dv; h -= e * dh;
  if (h > DRY) {
    float slow = 0.5f + 0.5f * sqrt(1 + 4 * dt * FRIC * sqrt(hu * hu + hv * hv) / (h * h * pow(h, 1.0f / 3.0f)));
    hu /= slow; hv /= slow;
  } else hu = hv = 0;
  h = max(h, 0.0f) + src[b * nn + at] * dt;
  h -= min(h, cap[b * nn + at] * dt);
  if (weir[at] > 0) {
    float over = max(0.0f, h - sill[b * nn + at]), kk = weir[at] * sqrt(over) * dt / (dx * dx), enter = min(h, kk * over / (1 + 1.5f * kk));
    h -= enter; gone[b * nn + at] += enter * dx * dx;
  }
  out[base + at] = h; out[base + nn + at] = hu; out[base + 2 * nn + at] = hv;
}

kernel void fastest(device float* top [[buffer(0)]], device const float* s [[buffer(1)]], constant int& n [[buffer(2)]], uint b [[thread_position_in_grid]]) {
  const int nn = n * n, base = b * 3 * nn; float m = 0;
  for (int i = 0; i < nn; i++) { float h = s[base + i]; m = max(m, (h > DRY ? (abs(s[base + nn + i]) + abs(s[base + 2 * nn + i])) / h : 0.0f) + sqrt(G * max(h, 0.0f))); }
  top[b] = m;
}
''' % dict(fric=swe.G * swe.MANNING ** 2)
_lib = None


def simulate(site, rain, inflow, drain, plan=None, spin=5, minutes=20, state=None):
    """rain、inflow：[B, spin+minutes]；drain：[B]；plan = (墙顶 [B, 2, n, n], 出口门槛 [B, n, n])。返回 (frames [B, minutes+1, 3, n, n], 各出口累计进水 [B, minutes+1, 出口数], 步数)。"""
    global _lib
    if _lib is None: _lib = torch.mps.compile_shader(SOURCE)
    f32 = lambda q: torch.as_tensor(q if torch.is_tensor(q) else np.ascontiguousarray(q), dtype=torch.float32, device='mps')
    B, n, dx = len(drain), site.ground.shape[0], site.dx; low = min(site.ground.min(), min(e.min() for e in site.edge))    # 减去最低点，单精度更准
    tops = lambda w: f32(np.where(w > swe.NONE, w - low, swe.NONE)); z = f32(site.bed() - low)
    now = tops(np.broadcast_to(site.walls, (B, 2, n, n))), f32(np.broadcast_to(site.sill, (B, n, n))); then = now if plan is None else (tops(np.asarray(plan[0], float)), f32(plan[1]))
    catch = f32(site.catch * ~site.building); feed = f32(site.inflow) / dx ** 2
    rain, inflow = f32(rain), f32(inflow); cap = (f32(drain) / 3.6e6)[:, None, None] * catch
    weir = f32(site.weir)
    s = torch.zeros(B, 3, n, n, device='mps') if state is None else f32(state).clone(); o = torch.empty_like(s)
    gone = torch.zeros(B, n, n, device='mps'); top = torch.zeros(B, device='mps'); frames, volume, steps = [], [], 0
    er = [e[0] for e in site.exits]; ec = [e[1] for e in site.exits]
    for m in range(-spin, minutes):
        if m == 0: frames.append(s.clone()); start = gone[:, er, ec].clone(); volume.append(start * 0)
        walls, sill = then if m >= 0 else now; src = ((rain[:, m + spin] / 3.6e6)[:, None, None] * catch + inflow[:, m + spin][:, None, None] * feed).contiguous()
        t = np.zeros(B)
        while (t < 60 - 1e-4).any():
            _lib.fastest(top, s, n, threads=B); fast = top.cpu().numpy().astype(float)
            left = 60 - t; limit = np.minimum(swe.CFL * dx / np.maximum(fast * 1.2, 1), 1.0)
            count = np.where(left > 1e-4, np.minimum(10, np.maximum(1, np.ceil(left / limit))), 0).astype(int); dt = np.where(count > 0, np.minimum(limit, left / np.maximum(count, 1)), 0)
            dts, counts = f32(dt), torch.as_tensor(count, dtype=torch.int32, device='mps')
            for k in range(count.max()):
                _lib.advance(s, o, z, src, cap, weir, sill, gone, dts, counts, n, float(dx), k, walls, threads=(n, n, B)); s, o = o, s
            t += count * dt; steps += int(count.max())
        if m >= 0: frames.append(s.clone()); volume.append(gone[:, er, ec] - start)
    return torch.stack(frames, 1), torch.stack(volume, 1), steps


def check(site, plans, rain=158, inflow=6, drain=20, spin=2, minutes=4):
    """同一批方案分别用两份实现算，返回水深最大差（m）"""
    B = len(plans[0]); T = spin + minutes; t = time.time()
    F, V, steps = simulate(site, np.full((B, T), rain), np.full((B, T), inflow), np.full(B, drain), plans, spin=spin, minutes=minutes); torch.mps.synchronize(); el = time.time() - t; worst = 0
    for i in range(B):
        ref = swe.simulate(site, rain, inflow, drain, (plans[0][i], plans[1][i]), minutes=minutes, spin=spin); d = np.abs(F[i].cpu().numpy() - ref['frames']); worst = max(worst, d[:, 0].max())
        print(f"方案 {i}：水深最大差 {1e3*d[:,0].max():.3f} mm，流量最大差 {1e3*d[:,1:].max():.3f}e-3 m2/s；进站 {ref['exits'][-1].sum():.2f} / {V[i,-1].sum().item():.2f} m3；收支误差 {ref['balance']:.1e}；最深 {ref['frames'][:,0].max():.2f} m，{steps} 步 {el:.1f} 秒")
        assert ref['balance'] < 1e-9
    return worst


if __name__ == '__main__':
    rng = np.random.default_rng(3); n = 64; Y = np.arange(n)[:, None] * -.15 + 12
    ground = Y + rng.uniform(0, .5, (n, n)); b = rng.random((n, n)) < .12; low = np.unravel_index(np.where(b, 99, ground)[40:44].argmin(), (4, n))
    w = np.zeros((n, n)); w[0] = ~b[0]; w /= w.sum(); wall = np.full((2, n, n), swe.NONE); wall[1, 20, 5:30] = np.maximum(ground[20, 5:30], ground[21, 5:30]) + .3
    site = swe.Site(ground, b, [ground[0], ground[-1] - .1, ground[:, 0], ground[:, -1]], 4., [(40 + low[0], low[1], 5., .02)], w, wall)
    walls = np.stack([wall] * 3); sills = np.stack([site.sill] * 3); walls[1, 1, 30, 10:40] = ground[30:32, 10:40].max(0) + 1; walls[1, 0, 20:30, 40] = ground[20:30, 40:42].max(1) + .5; walls[2, 1, 20, 12:20] = swe.NONE; sills[2] *= 5
    assert check(site, (walls, sills)) < 2e-3
