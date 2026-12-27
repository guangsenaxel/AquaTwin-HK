"""用有标准答案的算例核对求解器。运行：python3 test_swe.py"""
import numpy as np, math
import swe
from swe import Site, simulate, G, MANNING

def open_site(ground, dx, edge=None, **k):
    g = np.asarray(ground, float); e = edge or [g[0], g[-1], g[:, 0], g[:, -1]]
    return Site(g, k.get('building', np.zeros(g.shape, bool)), e, dx, k.get('exits', []), k.get('inflow', np.zeros(g.shape)))

def run(site, h, seconds, cfl=0.3, src=0, probe=None):
    hu = hv = np.zeros_like(h); zp = site.bed(); t = 0; book = dict(clip=0., drain=0., edge=0., exit=np.zeros_like(h)); book['in'] = 0.
    src = np.zeros_like(h) + src
    while t < seconds:
        s = (np.where(h > swe.DRY, np.hypot(hu, hv) / np.maximum(h, swe.DRY), 0) + 2 * np.sqrt(G * h)).max()
        dt = min(cfl * site.dx / max(s, .5), seconds - t, 1.)
        h, hu, hv = swe.step(h, hu, hv, zp, dt, site.dx, src, 0 * h, site, book); t += dt
    return h, hu, hv, book

def lake():
    rng = np.random.default_rng(0); z = rng.uniform(0, 3, (40, 40)); wall = [np.full(40, 50.)] * 4
    b = rng.random((40, 40)) < .15; h0 = np.where(b, 0, np.maximum(0, 2.0 - z))
    h, hu, hv, _ = run(open_site(z, 4., wall, building=b), h0, 120)
    return abs(h - h0).max(), max(abs(hu).max(), abs(hv).max())

def dam():
    n, dx = 400, 1.0; z = np.zeros((3, n)); h0 = np.zeros((3, n)); h0[:, :n // 2] = 1.0; T = 20
    wall = [np.full(n, 50.)] * 2 + [np.full(3, 50.)] * 2  # 四周封墙，否则水会从南北两侧流走
    h, *_ = run(open_site(z, dx, wall), h0, T); x = (np.arange(n) + .5) * dx - n * dx / 2; c = math.sqrt(G)
    exact = np.where(x < -c * T, 1, np.where(x > 2 * c * T, 0, (2 * c - x / T) ** 2 / (9 * G)))
    return np.sqrt(((h[1] - exact) ** 2)[(abs(x) < 150)].mean())

def normal(slope, q, dx=4.):
    """匀坡上的恒定流，水深应等于曼宁公式的正常水深"""
    n = 60; z = np.tile(-slope * dx * np.arange(n), (3, 1)); wall = [np.full(n, 50.)] * 2 + [np.full(3, 50.), z[:, -1] - slope * dx]
    site = open_site(z, dx, wall); src = np.zeros((3, n)); src[:, 0] = q / dx
    h, hu, *_ = run(site, np.zeros((3, n)), 900, src=src)
    return h[1, 35:55].mean(), (q * MANNING / math.sqrt(slope)) ** .6, hu[1, 35:55].mean()

def bowl():
    """抛物面碗里来回晃的平面水（Thacker 1981），检验岸线推进和退却"""
    n, dx, a, d, B = 100, 1.0, 30.0, 1.0, 5.0; x = (np.arange(n) - n / 2 + .5) * dx; X, Y = np.meshgrid(x, x)
    z = d * ((X ** 2 + Y ** 2) / a ** 2 - 1); w = math.sqrt(2 * G * d) / a
    exact = lambda t: np.maximum(0, 2 * d * B / a ** 2 * (X * math.cos(w * t) + Y * math.sin(w * t) - B / 2) - z)
    site = open_site(z, dx); h = exact(0); T = 2 * math.pi / w; zp = site.bed(); hu, hv = -h * B * w * 0, h * B * w; t = 0
    book = dict(clip=0., drain=0., edge=0., exit=0 * h); book['in'] = 0.
    while t < T - 1e-9:
        s = (np.where(h > swe.DRY, np.hypot(hu, hv) / np.maximum(h, swe.DRY), 0) + 2 * np.sqrt(G * h)).max(); dt = min(.3 * dx / s, T - t)
        h, hu, hv = swe.step(h, hu, hv, zp, dt, dx, 0 * h, 0 * h, site, book); t += dt
    return np.sqrt(((h - exact(T)) ** 2)[(h > .01) | (exact(T) > .01)].mean()), h.sum() / exact(0).sum() - 1

def dyke():
    """薄墙隔开的三块静水，水位各不相同，都低于墙顶：谁也不该动"""
    n = 24; z = np.random.default_rng(2).uniform(0, .3, (n, n)); level = np.where(np.arange(n) < 8, 1.4, np.where(np.arange(n) < 9, 1.0, .6)); h0 = np.maximum(0, level - z)
    top = np.full((2, n, n), swe.NONE); top[0][:, [7, 8]] = 1.5; site = Site(z, np.zeros((n, n), bool), [np.full(n, 50.)] * 4, 4., [], 0 * z, top)
    h, hu, hv, _ = run(site, h0, 120); return abs(h - h0).max()

def overtop(head, dx=4.):
    """从左侧匀速补水，等水漫过 1 m 高的薄墙并稳定下来，比较墙前水头和宽顶堰公式"""
    n = 40; q = 1.7 * head ** 1.5; z = np.zeros((3, n)); wall = [np.full(n, 50.)] * 2 + [np.full(3, 50.), np.full(3, -2.)]
    top = np.full((2, 3, n), swe.NONE); top[0][:, 24] = 1.0; site = Site(z, 0 * z > 0, wall, dx, [], 0 * z, top); src = 0 * z; src[:, 0] = q / dx
    h, *_ = run(site, np.where(np.arange(n) < 25, 1 + head, 0.) + 0 * z, 1500, src=src); return h[1, 20] - 1

if __name__ == '__main__':
    e = dyke(); print(f'薄墙两侧不同水位的静水：最大变化 {e:.1e} m'); assert e < 1e-9
    for H in (.1, .3): got = overtop(H); print(f'漫过薄墙：按宽顶堰公式墙前水头应为 {100*H:.0f} cm，算得 {100*got:.1f} cm'); assert abs(got / H - 1) < .25
    a, b = lake(); print(f'静水：水深最大变化 {a:.1e} m，最大单宽流量 {b:.1e} m2/s'); assert a < 1e-9 and b < 1e-9
    m = swe.MANNING; swe.MANNING = 0.0; e = dam(); b, mass = bowl(); swe.MANNING = m
    print(f'溃坝（1 m 水深，对照 Ritter 解析解）：均方根误差 {100*e:.1f} cm'); assert e < .04
    print(f'碗中晃动一周（最深 1 m，对照 Thacker 解析解）：均方根误差 {100*b:.1f} cm，水量变化 {100*mass:.1e}%'); assert b < .15 and abs(mass) < 1e-6
    for s, q in ((.02, .1), (.05, .05), (.1, .02), (.1, .3)):
        h, want, got = normal(s, q); print(f'匀坡 {100*s:.0f}%，单宽流量 {q}：水深 {100*h:.2f} cm，曼宁公式 {100*want:.2f} cm，误差 {100*(h/want-1):+.1f}%，流量 {got:.3f}'); assert abs(h / want - 1) < .03
    site = open_site(np.random.default_rng(1).uniform(0, .6, (32, 32)), 4., exits=[(16, 16, 5., .1)], inflow=np.eye(32) / 32)
    r = simulate(site, 158, 2, 30, minutes=3, spin=1); top = np.abs(r['frames'][:, 1:]).max(); print(f"水量收支误差 {100*r['balance']:.1e}%，进站 {r['exits'][-1].sum():.0f} m3，{r['steps']} 步，最大单宽流量 {top:.2f} m2/s"); assert r['balance'] < 1e-9 and top < 5
