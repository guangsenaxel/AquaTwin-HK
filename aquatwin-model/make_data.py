"""批量推演，生成世界模型的训练和测试数据。python3 make_data.py <输出目录> <train 批数> <从第几批开始>
每批 64 次推演，每次 35 分钟，从干地开始，前 5 分钟按现状，之后立起随机方案；一半的样本中途再改一次方案。
测试集单独生成：同一场雨配 32 个方案（检查排名），以及中途改方案的样本。训练集不含测试方案。"""
import os, sys, time
import numpy as np, torch
import export_site, make_site as M, swe_metal

T, SPIN, B = 35, 5, 64

def storm(rng):
    """逐分钟雨强 mm/h、上游来水 m3/s、排水能力 mm/h"""
    t = np.arange(T) + .5; drain = rng.uniform(0, 60)
    if rng.random() < .4: return np.full(T, rng.uniform(40, 200)), np.full(T, rng.uniform(0, 20)), drain
    peak, width, floor = rng.uniform(0, T), rng.uniform(6, 20), rng.uniform(.2, .8); shape = lambda lag: floor + (1 - floor) * np.exp(-((t - peak - lag) / width) ** 2)
    return rng.uniform(60, 220) * shape(0), rng.uniform(0, 22) * shape(rng.uniform(0, 8)), drain

def levels(rng): return tuple(int(v) for v in rng.choice(3, 8, p=[.4, .25, .35]))
def edit(rng, p): q = list(p); [q.__setitem__(i, int(rng.integers(3))) for i in rng.choice(8, rng.integers(1, 4), replace=False)]; return tuple(q)

def cases(name, k):
    """返回 [(雨, 来水, 排水, 方案甲, 方案乙, 第几分钟从甲换成乙)]"""
    rng = np.random.default_rng(dict(train=1000, rank=1, edit=2)[name] + k); out = []; held = {p for j in range(2) for p in test_plans(j)}
    if name == 'rank':          # 两场雨，各配 32 个方案
        for j in range(2):
            s = (np.full(T, 158.), np.full(T, 8.), 30.) if (k, j) == (0, 0) else storm(rng)
            out += [(*s, p, p, T) for p in test_plans(j)]
        return out
    while len(out) < B:
        p = levels(rng); q = edit(rng, p) if name == 'edit' or rng.random() < .5 else p
        if name == 'train' and (p in held or q in held): continue
        out.append((*storm(rng), p, q, int(rng.integers(SPIN + 3, T - 3)) if q != p else T))
    return out

def test_plans(j):
    rng = np.random.default_rng(50 + j); fixed = [(0,) * 8, M.OFFICIAL, (2,) * 8, (2, 2, 2, 0, 0, 2, 0, 0), (0, 0, 0, 0, 0, 2, 0, 0), (0, 0, 0, 0, 2, 0, 0, 0)]; out = list(fixed)
    while len(out) < 32: p = levels(rng); p in out or out.append(p)
    return out

def run(site, batch):
    rain, inflow = np.stack([c[0] for c in batch]), np.stack([c[1] for c in batch]); drain = np.array([c[2] for c in batch]); n = len(batch); N = site.ground.shape[0]
    bank = [[(site.walls, site.sill)] * n, [M.plan(site, c[3]) for c in batch], [M.plan(site, c[4]) for c in batch]]; bank = [(np.stack([p[0] for p in q]), np.stack([p[1] for p in q])) for q in bank]
    s = torch.zeros(n, 3, N, N); frames, exits = [s.numpy().astype(np.float16)], []
    for m in range(T):
        which = np.array([0 if m < SPIN else 1 if m < c[5] else 2 for c in batch]); pick = lambda j: np.stack([bank[w][j][i] for i, w in enumerate(which)])
        F, V, _ = swe_metal.simulate(site, rain[:, m:m + 1], inflow[:, m:m + 1], drain, (pick(0), pick(1)), spin=0, minutes=1, state=s); s = F[:, -1]
        frames.append(s.cpu().numpy().astype(np.float16)); exits.append(V[:, -1].cpu().numpy())
    return dict(frames=np.stack(frames, 1), exits=np.stack(exits, 1).astype(np.float32), rain=rain.astype(np.float32), inflow=inflow.astype(np.float32), drain=drain.astype(np.float32),
                before=np.array([c[3] for c in batch], np.int8), after=np.array([c[4] for c in batch], np.int8), change=np.array([c[5] for c in batch], np.int16))

if __name__ == '__main__':
    out, count, first = sys.argv[1], int(sys.argv[2]), int(sys.argv[3]); os.makedirs(out, exist_ok=True); site = export_site.load()
    jobs = ([('rank', 0), ('rank', 1), ('edit', 0)] if first == 0 else []) + [('train', k) for k in range(first, first + count)]
    for name, k in jobs:
        t = time.time(); d = run(site, cases(name, k)); np.savez(f'{out}/{name}{k:02d}.npz', **d)
        print(name, k, '%.0f 秒' % (time.time() - t), '进站 m3：中位 %.0f 最大 %.0f' % (np.median(d['exits'].sum((1, 2))), d['exits'].sum((1, 2)).max()), '最深 %.2f' % d['frames'][:, :, 0].max(), '有限', np.isfinite(d['frames']).all(), flush=True)
