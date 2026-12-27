"""二维浅水方程求解器（有限体积），三份实现之一：
  swe.py        双精度 NumPy，逐行可读，作为核对基准
  swe_metal.py  苹果显卡批量版，用来生成训练数据
  ../aquatwin-web/src/engine/swe.ts  浏览器版
三份用同一套公式和同一套时间步长规则，测试要求结果一致。

水面和水深在每格内线性重构（minmod 限制），流速取一阶：匀坡上的薄水层能感到完整的坡度，静水保持不动。
剩余的台阶用 Chen & Noelle (2017) 的界面重构处理。通量用 HLL，切向动量按质量通量迎风。
矮墙、分隔石壆和挡板比一格窄得多，所以放在格与格的交界面上，只记顶部高程：水位不过顶就完全挡住，过顶才漫流。
坐标：row 向南，col 向东；hu 向东，hv 向南。四周是真实的外侧地面，水可以流出去，不会流进来。
"""
import math
import numpy as np

G = 9.81
DRY = 1e-3          # 比这更薄的水层不计流速
MANNING = 0.02      # 铺装路面
WEIR = 1.7          # 宽顶堰系数
DROP = 0.5          # 一格之内的落差超过 0.5 m 视为跌水（挡土墙、台阶），多出的部分不再加速水平流动
CFL = 0.35
WALL = 100.0        # 建筑当作抬高 100 m 的墙，水进不去
NONE = -1000.0      # 这条格边上没有墙


def faces(ha, una, uta, za, hb, unb, utb, zb, top):
    """a 在西/北侧，b 在东/南侧，top 是格边上薄墙的顶部高程。返回质量通量、a 侧和 b 侧看到的法向动量通量、切向动量通量。"""
    wa, wb = ha + za, hb + zb
    step = np.minimum(np.maximum(za, zb), np.minimum(wa, wb)); wall = top > np.maximum(za, zb)
    zl, zr = np.where(wall, np.minimum(top, wa), step), np.where(wall, np.minimum(top, wb), step)
    hl = np.maximum(0, np.minimum(wa - zl, ha))
    hr = np.maximum(0, np.minimum(wb - zr, hb))
    cl, cr = np.sqrt(G * hl), np.sqrt(G * hr)
    ld, rd = hl <= 0, hr <= 0
    sl = np.where(ld, unb - 2 * cr, np.where(rd, una - cl, np.minimum(una - cl, unb - cr)))
    sr = np.where(rd, una + 2 * cl, np.where(ld, unb + cr, np.maximum(una + cl, unb + cr)))
    sl, sr = np.minimum(sl, 0), np.maximum(sr, 0)
    span = np.where(sr - sl > 1e-9, sr - sl, 1.0)
    ql, qr = hl * una, hr * unb
    fl, fr = ql * una + 0.5 * G * hl * hl, qr * unb + 0.5 * G * hr * hr
    mass = (sr * ql - sl * qr + sl * sr * (hr - hl)) / span
    mom = (sr * fl - sl * fr + sl * sr * (qr - ql)) / span
    both = ld & rd
    mass, mom = np.where(both, 0, mass), np.where(both, 0, mom)
    tan = mass * np.where(mass > 0, uta, utb)
    pa = G * 0.5 * (ha + hl) * np.minimum(za - zl, DROP)
    pb = G * 0.5 * (hb + hr) * np.minimum(zb - zr, DROP)
    return mass, mom - pa, mom - pb, tan


class Site:
    """求解器需要的全部静态数据。ground 不含建筑；edge 是四周外侧一格的地面。
    walls = (东侧格边, 南侧格边) 的薄墙顶部高程，各 [n, n]，没有墙的地方填 NONE。sunken 是不接屋顶雨水的下沉广场。"""
    def __init__(s, ground, building, edge, dx, exits, inflow_weight, walls=None, sunken=None):
        s.ground = np.asarray(ground, float); s.building = np.asarray(building, bool); s.dx = float(dx)
        s.edge = [np.asarray(e, float) for e in edge]                  # 北、南、西、东
        s.exits = exits                                                # [(row, col, 宽度 m, 门槛 m)]
        s.inflow = np.asarray(inflow_weight, float)                    # 总和为 1
        s.catch = roof_share(s.building, sunken)                               # 每格收集几格的雨（含相邻屋顶）
        n = s.ground.shape
        s.walls = np.full((2, *n), NONE) if walls is None else np.asarray(walls, float)
        s.weir = np.zeros(n); s.sill = np.zeros(n)
        for r, c, width, sill in exits: s.weir[r, c] = WEIR * width; s.sill[r, c] = sill

    def bed(s):
        z = s.ground + WALL * s.building
        p = np.pad(z, 1, mode='edge'); p[0, 1:-1], p[-1, 1:-1], p[1:-1, 0], p[1:-1, -1] = s.edge
        return p


def roof_share(building, sunken=None):
    """屋顶的雨和排水能力算到最近的地面格上，屋顶本身不存水。"""
    from scipy.ndimage import distance_transform_edt
    share = (~building).astype(float)
    if building.any():
        _, (r, c) = distance_transform_edt(building if sunken is None else building | sunken, return_indices=True)
        np.add.at(share, (r[building], c[building]), 1.0)
    return share


def minmod(a, b):
    return np.where(a * b > 0, np.where(np.abs(a) < np.abs(b), a, b), 0.0)


def sweep(H, Un, Ut, Z, T):
    """沿最后一维的一条条格子求通量。输入含两端虚拟格，T 是每条格边的墙顶；返回质量、两侧动量、切向通量，以及格内坡度的作用力。"""
    W = H + Z; free = T <= NONE
    sh, sw = np.zeros_like(H), np.zeros_like(H)
    dh, dw = np.diff(H) * free, np.diff(W) * free          # 墙两侧的水互不相干，不跨墙求坡度
    sh[:, 1:-1], sw[:, 1:-1] = minmod(dh[:, :-1], dh[:, 1:]), minmod(dw[:, :-1], dw[:, 1:])
    ha, hb = H[:, :-1] + 0.5 * sh[:, :-1], H[:, 1:] - 0.5 * sh[:, 1:]
    za, zb = W[:, :-1] + 0.5 * sw[:, :-1] - ha, W[:, 1:] - 0.5 * sw[:, 1:] - hb
    return (*faces(ha, Un[:, :-1], Ut[:, :-1], za, hb, Un[:, 1:], Ut[:, 1:], zb, T), G * H[:, 1:-1] * (sw - sh)[:, 1:-1])


def step(h, hu, hv, zp, dt, dx, src, cap, site, book, walls=None, sill=None):
    east, south = (np.pad(q, 1, constant_values=NONE) for q in (site.walls if walls is None else walls)); sill = site.sill if sill is None else sill
    wet = h > DRY; inv = np.where(wet, 1 / np.maximum(h, DRY), 0.0); u, v = hu * inv, hv * inv
    pad = lambda q: np.pad(q, 1)
    H, U, V = pad(h), pad(u), pad(v)
    fm, fa, fb, ft, fs = sweep(H[1:-1], U[1:-1], V[1:-1], zp[1:-1], east[1:-1, :-1])
    gm, ga, gb, gt, gs = (q.T for q in sweep(H[:, 1:-1].T, V[:, 1:-1].T, U[:, 1:-1].T, zp[:, 1:-1].T, south[:-1, 1:-1].T))
    k = dt / dx
    hu = hu - k * ((fa[:, 1:] - fb[:, :-1]) + fs + (gt[1:] - gt[:-1]))
    hv = hv - k * ((ft[:, 1:] - ft[:, :-1]) + (ga[1:] - gb[:-1]) + gs)
    h = h - k * ((fm[:, 1:] - fm[:, :-1]) + (gm[1:] - gm[:-1]))
    # 摩擦用全隐式公式精确求解（一元二次方程的正根），稳态不受步长影响；不足 1 mm 的水层清掉动量，免得越积越大
    wet = h > DRY; inv = np.where(wet, 1 / np.maximum(h, DRY), 0.0)
    slow = 0.5 + 0.5 * np.sqrt(1 + 4 * dt * G * MANNING ** 2 * np.hypot(hu, hv) * inv * inv * np.cbrt(inv))
    hu, hv = np.where(wet, hu / slow, 0.0), np.where(wet, hv / slow, 0.0)
    book['clip'] += -h[h < 0].sum() * dx * dx
    h = np.maximum(h, 0) + src * dt
    drained = np.minimum(h, cap * dt); h = h - drained
    over = np.maximum(0, h - sill); k = site.weir * np.sqrt(over) * dt / dx ** 2       # 半隐式：扣完水以后的水深正好对应这一步的流量
    enter = np.minimum(h, k * over / (1 + 1.5 * k)); h = h - enter
    book['in'] += src.sum() * dt * dx * dx; book['drain'] += drained.sum() * dx * dx; book['exit'] += enter * dx * dx
    book['edge'] += dt * dx * (fm[:, -1].sum() - fm[:, 0].sum() + gm[-1].sum() - gm[0].sum())
    return h, hu, hv


def simulate(site, rain, inflow, drain, plan=None, minutes=20, spin=5, state=None):
    """rain、inflow 可以是常数，也可以是长度为 spin+minutes 的逐分钟序列。
    plan = (薄墙顶部高程 [2, n, n], 出口门槛 [n, n])，从第 0 分钟起生效；之前按现状算。"""
    total = spin + minutes; per = lambda q: np.broadcast_to(np.asarray(q, float), (total,))
    rain, inflow = per(rain), per(inflow); dx = site.dx; ground = ~site.building
    h, hu, hv = state if state else (np.zeros_like(site.ground) for _ in range(3))
    cap = drain / 3.6e6 * site.catch * ground
    book = dict(clip=0.0, drain=0.0, edge=0.0, exit=np.zeros_like(h)); book['in'] = 0.0
    frames, volume, steps, zp = [], [], 0, site.bed()
    for m in range(-spin, minutes):
        if m == 0: frames.append(np.stack([h, hu, hv])); before = book['exit'].copy(); volume.append(before * 0)
        walls, sill = plan if plan is not None and m >= 0 else (site.walls, site.sill)
        src = rain[m + spin] / 3.6e6 * site.catch * ground + site.inflow * inflow[m + spin] / dx ** 2
        t = 0.0
        while t < 60 - 1e-6:
            fast = (np.where(h > DRY, (abs(hu) + abs(hv)) / np.maximum(h, DRY), 0) + np.sqrt(G * h)).max()
            limit = min(CFL * dx / max(fast * 1.2, 1), 1.0)
            count = min(10, max(1, math.ceil((60 - t) / limit))); dt = min(limit, (60 - t) / count)
            for _ in range(count): h, hu, hv = step(h, hu, hv, zp, dt, dx, src, cap, site, book, walls, sill)
            t += count * dt; steps += count
        if m >= 0: frames.append(np.stack([h, hu, hv])); volume.append(book['exit'] - before)
    stored = h.sum() * dx * dx; out = book['drain'] + book['edge'] + book['exit'].sum()
    error = abs(book['in'] + book['clip'] - out - stored) / max(book['in'], 1e-9)
    exits = np.array([[v[r, c] for r, c, *_ in site.exits] for v in volume])
    return dict(frames=np.stack(frames), exits=exits, balance=error, clip=book['clip'], steps=steps, drained=book['drain'], edge=book['edge'], supplied=book['in'], stored=stored)
