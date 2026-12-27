"""在黄大仙真实地形上核对求解器。python3 test_site.py [still | match | grid]，不带参数全做。
match 和 grid 要用苹果显卡；grid 还要先运行 get_tiles.py 下载原始图幅。"""
import sys
import numpy as np, torch
import export_site, swe, swe_metal, make_site as M

def still():
    """把整片地形灌到 15.2 m，四周封死，墙和建筑都在：水面应当一动不动"""
    s = export_site.load(); edge = [e * 0 + 200 for e in s.edge]; t = swe.Site(s.ground, s.building, edge, 4, [], s.inflow, s.walls)
    h = np.where(s.building, 0, np.maximum(0, 15.2 - s.ground)); r = swe.simulate(t, 0, 0, 0, minutes=2, spin=0, state=(h, h * 0, h * 0))
    d = np.abs(r['frames'][-1, 0] - h).max(); print(f'静水（水面 15.2 m，最深 {h.max():.1f} m）两分钟后水深最大变化 {d:.1e} m'); assert d < 1e-9

def match():
    """双精度基准和显卡单精度版：先用显卡把洪水算到第 12 分钟，再各自往下算 1 分钟"""
    s = export_site.load(); pl = [M.plan(s, p) for p in ((0,) * 8, (2, 2, 2, 0, 0, 2, 0, 0), (2, 1, 0, 1, 2, 0, 1, 2))]; w = np.stack([p[0] for p in pl]), np.stack([p[1] for p in pl]); one = np.ones((3, 1))
    F, *_ = swe_metal.simulate(s, one * np.full(12, 158.), one * np.full(12, 8.), np.full(3, 30.), w, spin=5, minutes=7); S = F[:, -1].cpu().numpy().astype(float)
    G, V, _ = swe_metal.simulate(s, one * 158., one * 8., np.full(3, 30.), w, spin=0, minutes=1, state=S)
    for i in range(3):
        r = swe.simulate(s, 158, 8, 30, pl[i], minutes=1, spin=0, state=tuple(S[i])); d = np.abs(G[i, -1, 0].cpu().numpy() - r['frames'][-1, 0]); err = abs(r['stored'] - S[i, 0].sum() * 16 + r['drained'] + r['edge'] + r['exits'][-1].sum() - r['supplied'] - r['clip'])
        print(f"方案 {i}：水深差 中位 {1e3*np.median(d[S[i,0]>.01]):.3f} mm，最大 {1e3*d.max():.1f} mm；进站 {r['exits'][-1].sum():.2f} / {V[i,-1].sum().item():.2f} m3；收支误差 {err:.1e} m3（水量 {r['stored']:.0f} m3），负水深修正 {r['clip']:.1e} m3")
        assert np.median(d) < 1e-3 and err < 1e-6

def grid():
    """格距 4 m 换成 2 m，结论不能变"""
    P = [(0,) * 8, M.OFFICIAL, (0, 0, 0, 0, 0, 2, 0, 0), (0, 0, 0, 0, 2, 0, 0, 0), (2, 2, 2, 0, 0, 2, 0, 0), (2, 2, 2, 0, 0, 1, 0, 0)]; out = []
    for dx in (4, 2):
        s = M.build(dx); w = [M.plan(s, p) for p in P]; one = np.ones((len(P), 1))
        F, V, n = swe_metal.simulate(s, one * np.full(20, 158.), one * np.full(20, 8.), np.full(len(P), 30.), (np.stack([q[0] for q in w]), np.stack([q[1] for q in w])), spin=5, minutes=15)
        V = V[:, -1].cpu().numpy(); h = F[:, -1, 0].cpu().numpy(); out.append(V.sum(1)); print(f'{dx} m 格：', ' '.join('%6.0f' % v for v in V.sum(1)), '| 无措施各出口', ' '.join(f'{k}:{v:.0f}' for k, v in zip(s.names, V[0]) if v > 1), '| 东行线水深 cm', ' '.join('%.0f' % (100 * q[s.masks['east']].mean()) for q in h))
    order = [list(np.argsort(o)) for o in out]; print('排序一致' if order[0] == order[1] else f'排序不同 {order}', '；总进站水量相差', ' '.join('%+.0f%%' % (100 * (a / b - 1)) for a, b in zip(*out)))

if __name__ == '__main__':
    for k in sys.argv[1:] or ('still', 'match', 'grid'): globals()[k]()
