"""在训练时没见过的推演上给世界模型打分。python3 evaluate.py <world.pt> <数据目录> <输出 json>
测试集：4 场雨 × 每场 32 个方案（方案都不在训练集里），另有 64 场中途改方案的推演。误差都从第 0 分钟方案就位后算起。
对照：把每个方案都当成“没有措施”；按做了多少措施来猜排名。"""
import json, sys, time
import numpy as np, torch
import export_site, make_site as M, swe_metal, world as W
from make_data import SPIN, T
from train_world import DEV, Floods, predict, score, spearman

def load(path):
    p = torch.load(path, map_location='cpu', weights_only=True); net = W.World(tuple(p['width']), p['own']).to(DEV); net.load_state_dict(p['net']); return net.eval(), p

def idle(site, maps, net, B=64):
    """同一块显卡上算 64 个方案各 35 分钟的用时（秒），各跑 3 遍取最快：物理计算、世界模型"""
    rng = np.random.default_rng(9); ps = [M.plan(site, tuple(int(v) for v in rng.integers(3, size=8))) for _ in range(B)]; walls, sills = np.stack([p[0] for p in ps]), np.stack([p[1] for p in ps]); one = np.ones((B, T)); out = []
    storm = tuple(torch.full(s, v, device=DEV) for s, v in (((B, T), 158.), ((B, T), 8.), ((B,), 30.))); now = maps.plan(np.stack([site.walls] * B), np.stack([site.sill] * B)); then = maps.plan(walls, sills)
    def physics(): swe_metal.simulate(site, one * 158, one * 8, np.full(B, 30.), (walls, sills), spin=SPIN, minutes=T - SPIN)
    def model(): W.rollout(net, maps, torch.zeros(B, 3, maps.n, maps.n, device=DEV), storm, lambda m: (m >= SPIN, lambda: then if m[0] >= SPIN else now, np.where(m < SPIN, SPIN, T)), T)
    for f, k in ((physics, 2), (model, 4)):
        ts = []
        for _ in range(k): torch.mps.synchronize(); t = time.time(); f(); torch.mps.synchronize(); ts.append(time.time() - t)
        out.append(min(ts))
    return out

if __name__ == '__main__':
    path, src, out = sys.argv[1:4]; site = export_site.load(); maps = W.Maps(site); net, p = load(path); res = {}; ground = torch.tensor(~site.building); every = np.arange(64)
    storms, scatter, sums = [], [], []
    for name in ('rank00', 'rank01', 'edit00'):
        data = Floods([f'{src}/{name}.npz'], site, maps); P, V = predict(net, data, maps, every); s = score(P, V, data, site, every); sums.append(s); a, b = s['station'], s['true']
        res[name] = {k: round(float(s[k]), 3) for k in ('all', 'wet', 'key', 'volume', 'mean')}
        if name.startswith('rank'):
            for j in (0, 32):
                q = slice(j, j + 32); best = int(np.argmin(a[q])); top = np.argsort(a[q])[:5]; near = data.frames[j:j + 32, SPIN + 1:, 0].float()[:, :, ground]; same = data.frames[j:j + 1, SPIN + 1:, 0].float()[:, :, ground]
                storms.append(dict(rain=round(float(data.rain[j].mean()), 1), inflow=round(float(data.inflow[j].mean()), 1), drain=round(float(data.drain[j]), 1), rank=round(spearman(a[q], b[q]), 3), byCount=round(spearman(-data.after[q].sum(1), b[q]), 3), volume=round(float(np.abs(a[q] - b[q]).mean()), 1), mean=round(float(b[q].mean()), 1),
                                   picked=round(float(b[q][best]), 1), best=round(float(b[q].min()), 1), bestInTop5=bool(np.argmin(b[q]) in top), asNoneVolume=round(float(np.abs(b[q] - b[j]).mean()), 1), asNoneDepth=round(100 * float(((near - same) ** 2).mean().sqrt()), 2)))
                scatter += [[round(float(x), 1), round(float(y), 1), len(storms) - 1] for x, y in zip(a[q], b[q])]
        err = (P[:, SPIN + 1:, 0] - data.frames[:, SPIN + 1:, 0].float())[:, :, ground]; res[name]['perMinute'] = [round(100 * float(v), 2) for v in (err ** 2).mean((0, 2)).sqrt()]; res[name]['within5cm'] = round(float((err.abs() < .05).float().mean()), 4)
        hit = ((P[:, SPIN + 1:, 0] > .1) & (data.frames[:, SPIN + 1:, 0].float() > .1))[:, :, ground].sum(); miss = ((P[:, SPIN + 1:, 0] > .1) | (data.frames[:, SPIN + 1:, 0].float() > .1))[:, :, ground].sum(); res[name]['overlap10cm'] = round(float(hit / miss), 3)
        print(name, {k: v for k, v in res[name].items() if k != 'perMinute'}, flush=True)
    for s in storms: print(s)
    rms = lambda k: float(np.sqrt(np.mean([s[k] ** 2 for s in sums]))); mean = lambda k: float(np.mean([s[k] for s in sums])); speed = idle(site, maps, net); print('64 个方案：物理 %.1f 秒，世界模型 %.2f 秒，快 %.1f 倍' % (*speed, speed[0] / speed[1]))
    card = dict(runs=192, depthCm=round(rms('all'), 2), wetCm=round(rms('wet'), 1), stationM3=round(mean('volume')), stationMeanM3=round(mean('mean')), rank=round(float(np.mean([s['rank'] for s in storms])), 2)); print(card)
    json.dump(dict(card=card, sets=res, storms=storms, scatter=scatter, speed=dict(physics=speed[0], model=speed[1], plans=64), step=p['step']), open(out, 'w', encoding='utf-8'), ensure_ascii=False)
