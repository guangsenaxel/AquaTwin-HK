"""把 CSDI 的 LiDAR 图幅做成黄大仙站沙盘（512 m 见方）。运行：python3 make_site.py [格距 m，默认 4]
网页和其他脚本用的地形文件由 export_site.py 写出。所有人工判断都写在下面的清单里，坐标是香港 1980 网格（x 向东，y 向北，m），可以直接改。

来源：地面 DTM、地表 DSM：土木工程拓展署 2020 年 LiDAR，经 CSDI 空间数据共享平台下载（测量日期 2019-12 至 2020-02）。
出口位置：政府位置搜索服务。挡板和石屎栏位置：黄大仙区议会文件。x>838250 没有 DSM，建筑轮廓照 OpenStreetMap（ODbL）描出。"""
import sys, heapq
import numpy as np
from scipy import ndimage as nd
import terrain as T
from swe import Site, NONE, WALL

X0, Y1, SIZE = 837850, 822800, 512

# ---------- 地形修正：LiDAR 看不到桥下和屋檐下的地面 ----------
# (说明, 西, 南, 东, 北, 西端高程, 东端高程)，两端之间线性过渡
REGRADE = [
    ('下沉广场，西半部在商场底下', 837942, 822544, 837954, 822556, 13.1, 13.1),
    ('下沉广场东端', 837974, 822540, 837978, 822544, 13.5, 13.5),
    ('B3 楼梯（顶棚下，东高西低）', 837950, 822540, 837970, 822544, 13.1, 17.1),
    ('B3 楼梯顶的平台', 837970, 822536, 837974, 822544, 17.1, 17.1),
    ('人行桥底下的通道', 837978, 822540, 837990, 822548, 13.6, 14.0),
    ('百步梯靠屋檐一侧', 837990, 822540, 837994, 822544, 14.2, 14.2),
]
# (说明, 西, 南, 东, 北, 最低填到多高)：平时就有水的水池，和测量时工地留下的沟，不该在暴雨里再装几千立方米水
FILL = [('公园水池', 838022, 822328, 838092, 822392, 11.7), ('竹园工地的沟', 838146, 822712, 838206, 822728, 24.0)]

# ---------- 建筑 ----------
# 屋顶平整的高物从 DSM 自动识别，下面这些地方实际可以过水（天桥、出口顶棚、候车亭、商场底下的下沉广场）
OPEN = [
    ('龙翔道连同两侧人行道', 837850, 822498.5, 838362, 822531), ('A、E 出口前', 838068, 822528, 838104, 822537),
    ('下沉广场', 837942, 822544, 837978, 822556), ('B3 楼梯和平台', 837950, 822540, 837974, 822544), ('平台入口', 837970, 822530, 837976, 822544), ('下沉广场东端', 837974, 822540, 837990, 822552),
    ('百步梯', 837990, 822544, 838014, 822557), ('百步梯脚', 837990, 822540, 837994, 822544), ('C1、C2 之间的梯级', 837924, 822470, 837949, 822499), ('正德街', 837950, 822447, 838182, 822459.5),
    ('沙田坳道南段', 838180, 822440, 838250, 822498), ('沙田坳道回车处', 838162, 822528, 838250, 822612), ('天桥东塔', 838226, 822486, 838250, 822545), ('新光中心与豪苑之间的小路', 838302, 822530, 838306, 822592)]
SOLID = [('北馆后座', 837866, 822560, 837918, 822604), ('北馆伸到下沉广场上方部分的北墙', 837934, 822556, 837954, 822560), ('B3 楼梯南侧顶棚的底座', 837942, 822536, 837970, 822540), ('桥头门楼', 837976, 822536, 837990, 822540), ('广场南侧香烛摊位', 837994, 822536, 838055, 822544)]
# x>838250：照 OSM 描的外轮廓
TRACED = [
    ('新光中心', [(838246, 822572), (838296, 822580), (838303, 822534), (838265, 822531), (838252, 822534)]),
    ('豪苑', [(838300, 822580), (838340, 822586), (838371, 822591), (838371, 822544), (838307, 822534)]),
    ('消防局东座', [(838306, 822664), (838345, 822672), (838350, 822644), (838311, 822643)]), ('消防局 B 座', [(838255, 822618), (838280, 822619), (838280, 822598), (838255, 822596)]),
    ('消防局西座', [(838265, 822664), (838289, 822666), (838291, 822641), (838266, 822639)]), ('消防局南座', [(838323, 822619), (838353, 822624), (838354, 822609), (838324, 822606)]),
    ('锦发楼一列', [(838235, 822706), (838333, 822706), (838333, 822690), (838235, 822690)]), ('荟淳、盈利大厦', [(838241, 822721), (838333, 822721), (838333, 822708), (838241, 822708)]),
    ('安利大厦', [(838338, 822719), (838385, 822719), (838385, 822695), (838339, 822690)])]

# ---------- 矮墙（高度从 DSM 逐段量出；给了数字的是 DSM 看不到的地方，按同类墙估计） ----------
WALLS = [
    ('龙翔道中央石壆', [(837846, 822510.3), (837900, 822510.9), (838020, 822511.9), (838110, 822513.0), (838170, 822513.8), (838250, 822514.9)], None),
    ('龙翔道中央石壆东延', [(838250, 822514.9), (838366, 822515.5)], .8),
    ('北侧路边墙西段', [(838008, 822523.1), (838045, 822524.1), (838070, 822524.3)], None), ('北侧路边墙东段', [(838079, 822524.5), (838100, 822524.4)], None),
    ('南馆石屎栏', [(837945, 822499.8), (837995, 822499.8)], None), ('南馆石屎栏东段', [(838098, 822501.8), (838129, 822501.3)], None), ('D1 楼梯北墙', [(838140, 822501.9), (838152, 822501.9)], 1.5),
    ('C1 旁矮墙', [(837868, 822493.6), (837895, 822494.9), (837932, 822494.9)], None), ('庙宇广场南缘护栏', [(838103, 822527.3), (838125, 822527.9), (838152, 822529.0)], .9),
    ('下沉广场护栏', [(837953.5, 822560), (837953.5, 822557.2), (837978, 822549.8), (837989.7, 822549.8), (838014.5, 822558.6)], 1.0),
    ('B3 楼梯北侧墙', [(837954, 822544), (837974, 822544), (837974, 822536)], 3.0), ('百步梯南侧墙', [(837994, 822540), (837994, 822544), (838014, 822544)], 3.0)]

# ---------- 车站出口：(名称, x, y, 有效宽度 m, 门槛高出地面 m) ----------
# 门槛：港铁称出口一般高出街道至少 0.45 m；B3 在下沉广场底部，水到了就会流进大堂，按 0 计。宽度是估计值。
EXITS = [('A', 838081, 822532.5, 4, .45), ('B1', 837917, 822525, 3, .45), ('B2', 837973, 822525, 3, .45), ('B3', 837947, 822546, 6, 0.0), ('C1', 837927, 822497, 3, .45),
         ('C2', 837947, 822481, 3, .45), ('D1', 838146, 822499, 4, .45), ('D2', 838101, 822457, 4, .45), ('D3', 838073, 822457, 4, .45), ('E', 838098, 822529.5, 3, .45)]

# ---------- 可选措施：每项三档，0 档是不做 ----------
# wall：沿折线立墙，数值是高出地面多少米；gap：在这几个 x 坐标（两个积水低点）打开中央石壆，数值是开口总长；sill：出口加防水板，数值是板高
SITES = [
    ('b3', 'B3 楼梯顶挡水闸', 'wall', [[(837968, 822536), (837977, 822536)]], (0, .6, 1.2), '房屋署 2024 年 5 月已装'),
    ('steps', '百步梯顶挡水闸', 'wall', [[(838014, 822543), (838014, 822558.6)]], (0, .6, 1.2), '房屋署 2024 年 5 月已装'),
    ('south', '南馆石屎栏补缺口', 'wall', [[(837995, 822499.8), (838050, 822500.4), (838098, 822501.8), (838182, 822501.9)]], (0, .5, 1.0), '路政署 2024 年 3 月已加长；文件没给坐标，这里按 DSM 上看到的缺口补齐'),
    ('north', 'A、E 前路边墙补缺口', 'wall', [[(838068, 822524.3), (838080, 822524.5)], [(838098, 822524.4), (838104, 822524.4), (838104, 822529)]], (0, .6, 1.2), '本项目提出：现有路边墙只差两小段'),
    ('plaza', '广场南侧截水挡板', 'wall', [[(838053, 822545), (838070, 822548.5), (838083, 822548.5), (838083, 822538)]], (0, .6, 1.2), '本项目提出：挡住从庙宇广场流向 A、E 的水'),
    ('median', '中央石壆开排水口', 'gap', [838108, 838230], (0, 8, 24), '渠务署 2025 年 5 月已在这里加两排排水孔。孔的尺寸没有公开，这里用落地开口代替，效果会偏大'),
    ('doorAE', 'A、E 出口防水板', 'sill', ['A', 'E'], (0, .8, 1.2), '港铁出口备有 1.2 m 防水板'),
    ('doorD1', 'D1 出口防水板', 'sill', ['D1'], (0, .8, 1.2), '港铁出口备有 1.2 m 防水板')]
OFFICIAL = (2, 2, 2, 0, 0, 0, 0, 0)     # 官方 2024 年已完成的三项


def cells(z, f): n = z.shape[0] // f; return z[:n * f, :z.shape[1] // f * f].reshape(n, f, -1, f)

def find_buildings(z, s):
    """高出地面 2.5 m 以上、屋顶平整的是建筑，粗糙的是树；25 m 以上一律当建筑"""
    n = s - z; high = n > 2.5; c = nd.uniform_filter; y, x = np.mgrid[-2:3, -2:3]; m = c(s, 5); gx, gy = nd.correlate(s, x / 50.), nd.correlate(s, y / 50.)
    rough = np.sqrt(np.maximum(0, c(s * s, 5) - m * m - 2 * gx ** 2 - 2 * gy ** 2))      # 减掉最佳平面后的起伏
    seed = nd.binary_opening(high & (rough < .25), iterations=3) | nd.binary_opening(n > 25, iterations=2)
    grow = nd.binary_dilation(seed, iterations=5, mask=high); grow = nd.binary_closing(grow, iterations=2); lab, k = nd.label(grow)
    size = np.bincount(lab.ravel()); return nd.binary_fill_holes(grow & (size[lab] * .25 > 80))

def inside(poly, x, y):
    hit = np.zeros(x.shape, bool)
    for (ax, ay), (bx, by) in zip(poly, poly[1:] + poly[:1]):
        if ay != by: hit ^= ((ay > y) != (by > y)) & (x < (bx - ax) * (y - ay) / (by - ay) + ax)
    return hit

def crossed(line, dx, n):
    """折线截断了哪些相邻格的连线。返回 [(方向 0 东/1 南, 行, 列, 交点 x, 交点 y)]，这些格边连起来就是一道不漏水的墙"""
    out = []; X, Y = X0 + (np.arange(n) + .5) * dx, Y1 - (np.arange(n) + .5) * dx
    for (ax, ay), (bx, by) in zip(line, line[1:]):
        if ay != by:
            for r in range(n):
                t = (Y[r] - ay) / (by - ay)
                if 0 <= t < 1: x = ax + t * (bx - ax); c = int(np.floor((x - X[0]) / dx)); (0 <= c < n - 1) and out.append((0, r, c, x, Y[r]))
        if ax != bx:
            for c in range(n):
                t = (X[c] - ax) / (bx - ax)
                if 0 <= t < 1: y = ay + t * (by - ay); r = int(np.floor((Y[0] - y) / dx)); (0 <= r < n - 1) and out.append((1, r, c, X[c], y))
    return out

def catchment(dtm):
    """在 5 m 网格上填洼、追踪水往哪流，得到每个位置的上游汇水面积（不含建筑和地下排水，只用来分配上游来水）"""
    a, x0, y1, px = dtm; g = cells(a, 10).mean((1, 3)); R, C = g.shape; done = np.zeros(g.shape, bool); to = np.full(R * C, -1); q = []; order = []
    for r in range(R):
        for c in range(C):
            if r in (0, R - 1) or c in (0, C - 1): heapq.heappush(q, (g[r, c], r, c)); done[r, c] = True
    while q:
        v, r, c = heapq.heappop(q); order.append((r, c))
        for i in (-1, 0, 1):
            for j in (-1, 0, 1):
                rr, cc = r + i, c + j
                if 0 <= rr < R and 0 <= cc < C and not done[rr, cc]: done[rr, cc] = True; to[rr * C + cc] = r * C + c; heapq.heappush(q, (max(g[rr, cc], v + 1e-4), rr, cc))
    area = np.full(R * C, 25.0)
    for r, c in reversed(order):
        if to[r * C + c] >= 0: area[to[r * C + c]] += area[r * C + c]
    where = lambda i: (x0 + (i % C + .5) * 5, y1 - (i // C + .5) * 5); within = lambda p: X0 <= p[0] < X0 + SIZE and Y1 - SIZE <= p[1] < Y1
    return [(area[i], *where(to[i])) for i in range(R * C) if to[i] >= 0 and within(where(to[i])) and not within(where(i))]

def build(dx=4):
    f = round(dx / .5); n = SIZE // dx; m = 2 * f; dtm, dsm = T.mosaic('dtm'), T.mosaic('dsm')
    big = T.crop(dtm, X0 - dx, Y1 + dx, SIZE + 2 * dx, SIZE + 2 * dx); z = big[f:-f, f:-f].copy(); raw = z.copy()
    y, x = Y1 - (np.arange(1024) + .5) / 2, X0 + (np.arange(1024) + .5) / 2; XX, YY = np.meshgrid(x, y)
    box = lambda w, s, e, t: (XX > w) & (XX < e) & (YY > s) & (YY < t)
    for _, w, s, e, t, a, b in REGRADE: k = box(w, s, e, t); z[k] = (a + (b - a) * (XX - w) / (e - w))[k]
    for _, w, s_, e, t, level in FILL: k = box(w, s_, e, t); z[k] = np.maximum(z[k], level)
    surf = T.crop(dsm, X0, Y1, 400, SIZE); b = np.zeros(z.shape, bool); b[:, :800] = find_buildings(raw[:, :800], surf)
    for _, poly in TRACED: b |= inside(poly, XX, YY)
    for _, *q in OPEN: b &= ~box(*q)
    for _, *q in SOLID: b |= box(*q)
    share = cells(b.astype(float), f).mean((1, 3)); building = share > .5
    w = cells((~b).astype(float), f); w = np.where(building[:, None, :, None], 1.0, w); ground = (cells(z, f) * w).sum((1, 3)) / w.sum((1, 3))
    height = np.zeros((n, n)); top = np.zeros(z.shape); top[:, :800] = np.where(b[:, :800], surf - raw[:, :800], 0); med = cells(top, f).transpose(0, 2, 1, 3).reshape(n, n, -1)
    height = np.where(building, np.maximum(3, np.array([[np.median(q[q > 2]) if (q > 2).any() else 0 for q in row] for row in med])), 0); height[building & (np.arange(n) * dx + X0 >= 838250)] = 20
    ring = cells(big, f).mean((1, 3)); edge = [ring[0, 1:-1], ring[-1, 1:-1], ring[1:-1, 0], ring[1:-1, -1]]
    # 矮墙
    low = np.full(z.shape, np.nan); d = surf - raw[:, :800]; low[:, :800] = np.where((d > .3) & (d < 1.5), d, np.nan); walls = np.full((2, n, n), NONE); notes = []
    base = lambda k, r, c: max(ground[r, c], ground[r + k, c + 1 - k])
    for name, line, fixed in WALLS:
        found = crossed(line, dx, n); hs = []
        for k, r, c, px, py in found:       # 沿墙前后 2 m，每 0.5 m 取横断面上的最高点，再取中位数；避免把旁边的车算进来
            xs = np.arange(max(px - 2, line[0][0]), min(px + 2, line[-1][0]), .5); ys = np.interp(xs, *zip(*line)) if fixed is None else xs
            q = [low[int((Y1 - v) * 2) - 2:int((Y1 - v) * 2) + 3, int((u - X0) * 2)] for u, v in zip(xs, ys)] if fixed is None else []
            q = [v[np.isfinite(v)].max() for v in q if np.isfinite(v).any()]; hs.append(float(np.median(q)) if len(q) >= 3 else np.nan)
        mid = fixed if fixed else float(np.nanmedian(hs)); notes.append((name, len(found), sum(np.isfinite(hs)), mid, np.nanmin(hs) if fixed is None else fixed))
        for (k, r, c, *_), h in zip(found, hs): walls[k, r, c] = max(walls[k, r, c], base(k, r, c) + (h if np.isfinite(h) else mid))
    # 出口
    at = lambda px, py: (int((Y1 - py) // dx), int((px - X0) // dx)); exits, names, offset = [], [], []
    for name, px, py, width, sill in EXITS:
        r, c = at(px, py); assert not building[r, c], (name, '落在建筑里')
        i, j = int((Y1 - py) * 2), int((px - X0) * 2); own = float(np.median(z[i - 2:i + 3, j - 2:j + 3]) - ground[r, c])      # 出口处真实地面和整格平均的差
        exits.append((r, c, width, max(0.0, sill + own))); names.append(name); offset.append(own)
    # 上游来水：按汇水面积分给窗口边上的入口，入口所在的边封住，免得刚放进去就流走
    inflow = np.zeros((n, n)); groups = {}; idx = lambda v, hi: min(max(int(v), 0), hi)
    for a, px, py in catchment(dtm):
        if a < 8000: continue
        r, c = idx((Y1 - py) / dx, n - 1), idx((px - X0) / dx, n - 1); side = 'N' if r <= 1 and c < n - 2 else 'E' if c >= n - 3 else 'W' if c <= 2 else 'S'
        if side == 'S': continue
        groups.setdefault((side, round((c if side == 'N' else r) * dx / 40)), []).append((a, r, c))
    sources = []
    for (side, _), v in groups.items():
        a = sum(q[0] for q in v); p = sum(q[0] * (q[2] if side == 'N' else q[1]) for q in v) / a; spread = 12 / dx if side == 'E' else 8 / dx
        line = [i for i in range(n) if abs(i - p) <= spread and not building[(0, i) if side == 'N' else (i, n - 1 if side == 'E' else 0)]]
        lvl = np.array([ground[(0, i) if side == 'N' else (i, n - 1 if side == 'E' else 0)] for i in line]); line = [i for i, q in zip(line, lvl) if q < lvl.min() + 1.5]
        for i in line: inflow[(0, i) if side == 'N' else (i, n - 1 if side == 'E' else 0)] += a / len(line)
        e = edge['NSWE'.index(side)]; e[max(0, line[0] - m // f * 2):line[-1] + 1 + m // f * 2] += WALL; sources.append((side, p * dx, a / 1e6, len(line)))
    total = inflow.sum() / 1e6; inflow /= inflow.sum()
    # 统计区域
    cy, cx = Y1 - (np.arange(n)[:, None] + .5) * dx, X0 + (np.arange(n)[None] + .5) * dx; mid = 822511 + (cx - 837850) * .01
    road = (cy > mid - 13) & (cy < mid + 12) & ~building; east, west = road & (cy > mid), road & (cy <= mid)
    near = nd.binary_dilation(building, iterations=max(1, round(4 / dx))) & ~building
    pit = (cx > 837942) & (cx < 837978) & (cy > 822544) & (cy < 822556) & ~building
    shop = near & (((cx > 837945) & (cx < 838182) & (cy > 822494) & (cy < 822504)) | ((cx > 837850) & (cx < 837940) & (cy > 822522) & (cy < 822534)) | ((cx > 838250) & (cx < 838362) & (cy > 822524) & (cy < 822540)))
    # 措施
    plans = []
    for key, name, kind, where, levels, note in SITES:
        if kind == 'sill': plans.append(dict(key=key, name=name, kind=kind, levels=levels, note=note, exits=[names.index(e) for e in where], faces=[])); continue
        fs = [(k, r, c) for line in (where if kind == 'wall' else [WALLS[0][1]]) for k, r, c, *_ in crossed(line, dx, n)]
        if kind == 'gap':       # 从每个低点往两边开，几处轮流
            away = [sorted((q for q in fs if q[0] == 1), key=lambda q: abs(X0 + (q[2] + .5) * dx - x)) for x in where]; fs = [q for group in zip(*(a[:round(levels[-1] / dx / len(where))] for a in away)) for q in group]
        plans.append(dict(key=key, name=name, kind=kind, levels=levels, note=note, exits=[], faces=fs, base=[float(base(*q)) for q in fs]))
    sunken = (cx > 837942) & (cx < 838014) & (cy > 822540) & (cy < 822560) & ~building & (ground < 17.0)
    site = Site(ground, building, edge, dx, exits, inflow, walls, sunken)
    site.offset = offset; site.height, site.names, site.masks, site.sites, site.sources, site.area, site.notes = height, names, dict(east=east, west=west, shop=shop, pit=pit), plans, sources, total, notes
    return site

def plan(site, levels):
    """levels：每项措施选第几档。返回求解器用的 (薄墙顶部高程, 出口门槛)"""
    walls, sill = site.walls.copy(), site.sill.copy()
    for s, l in zip(site.sites, levels):
        if not l: continue
        v = s['levels'][l]
        if s['kind'] == 'sill':
            for e in s['exits']: r, c = site.exits[e][:2]; sill[r, c] = max(sill[r, c], v + site.offset[e])
        elif s['kind'] == 'gap':
            for k, r, c in s['faces'][:round(v / site.dx)]: walls[k, r, c] = NONE
        else:
            for (k, r, c), b in zip(s['faces'], s['base']): walls[k, r, c] = max(walls[k, r, c], b + v)
    return walls, sill

if __name__ == '__main__':
    dx = int(sys.argv[1]) if len(sys.argv) > 1 else 4; s = build(dx); n = SIZE // dx
    print(f'{n}×{n}，{dx} m 一格；地面 {s.ground.min():.1f}–{s.ground.max():.1f} m；建筑占 {100*s.building.mean():.0f}%')
    for q in s.notes: print('  矮墙 %s：%d 段格边，DSM 量到 %d 段，中位 %.2f m，最低 %.2f m' % q)
    for q in s.sources: print('  上游入口 %s 边 %.0f m 处：汇水 %.3f km²，%d 格' % q)
    print(f'  上游汇水合计 {s.area:.2f} km²；出口地面', ' '.join(f'{k}:{s.ground[e[0], e[1]]:.1f}' for k, e in zip(s.names, s.exits)))
    print('  措施', '；'.join(f"{q['name']}（{len(q['faces'])} 段格边）" for q in s.sites), '；统计格数', {k: int(v.sum()) for k, v in s.masks.items()})
