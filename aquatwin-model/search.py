"""试遍全部 3^8 = 6,561 种组合：世界模型先全部推演一遍，再把最好的一批交给物理计算重算，以物理结果为准。
python3 search.py <world.pt> <输出 json> [雨量 来水 排水]"""
import itertools, json, sys, time
import numpy as np, torch
import export_site, make_site as M, swe_metal, world as W
from evaluate import load
from make_data import SPIN, T
from train_world import DEV, spearman

@torch.no_grad()
def station(net, maps, start, storm, plans, minutes):
    """从同一个起点推到底，只留各方案的进站总量 m3"""
    B = len(plans[0]); P = maps.plan(*plans); total = torch.zeros(B, device=DEV); x = start.expand(B, -1, -1, -1)
    for m, now, y, take, sill in W.blocks(net, maps, x, np.zeros(B, int), tuple(v[:B] for v in storm), lambda m: (np.zeros(B), lambda: P, np.full(B, minutes)), minutes, minutes):
        total += (maps.flows(now, y, sill).sum(2) * 60 * torch.as_tensor(np.arange(W.HOLD) < take[:, None], device=DEV)).sum(1)
    return total.cpu().numpy()

def cost(site, p, raw):
    """(临时挡板和墙的总长 m, 石壆开口 m, 要关几个出口)"""
    board = sum(s['lengthM'] for s, l in zip(raw, p) if l and s['kind'] == 'wall'); gap = sum(s['levels'][l] for s, l in zip(raw, p) if l and s['kind'] == 'gap'); shut = sum(len(s['exits']) for s, l in zip(raw, p) if l and s['kind'] == 'sill'); return board, gap, shut

if __name__ == '__main__':
    path, out = sys.argv[1:3]; rain, inflow, drain = (float(v) for v in sys.argv[3:6]) if len(sys.argv) > 5 else (158., 8., 30.); site = export_site.load(); raw = json.load(open(export_site.PATH, encoding='utf-8'))['sites']; maps = W.Maps(site); net, _ = load(path); B, run = 81, T - SPIN
    every = list(itertools.product(range(3), repeat=8)); storm = tuple(torch.full(s, v, device=DEV) for s, v in (((B, T), rain), ((B, T), inflow), ((B,), drain))); t = time.time()
    now = maps.plan(site.walls[None], site.sill[None]); one = tuple(v[:1] for v in storm); start = W.rollout(net, maps, torch.zeros(1, 3, maps.n, maps.n, device=DEV), one, lambda m: (np.zeros(1), lambda: now, np.full(1, SPIN)), SPIN)[0][:, -1]
    guess = []
    for i in range(0, len(every), B): q = [M.plan(site, p) for p in every[i:i + B]]; guess.append(station(net, maps, start, storm, (np.stack([a[0] for a in q]), np.stack([a[1] for a in q])), run))
    guess = np.concatenate(guess); search = time.time() - t; costs = np.array([cost(site, p, raw) for p in every]); print('世界模型推完 %d 种组合用 %.0f 秒' % (len(every), search), flush=True)
    # 复核名单：预测最好的 24 个；做几处、关不关出口的每一类里预测最好的 3 个；每种花费下预测最好的
    order = np.argsort(guess); pick = list(order[:24]); groups, seen = {}, {}
    for i in order:
        a = groups.setdefault((sum(l > 0 for l in every[i]), costs[i][2] > 0), []); a.append(int(i)) if len(a) < 3 else None
        seen.setdefault((int(round(costs[i][0] / 20)), int(costs[i][1] > 0), int(costs[i][2])), int(i))
    pick = [int(i) for i in dict.fromkeys([every.index((0,) * 8), every.index(M.OFFICIAL), every.index((2, 2, 2, 0, 0, 2, 0, 0))] + [i for a in groups.values() for i in a] + pick + sorted(seen.values(), key=lambda i: guess[i]))][:128]; t = time.time(); real = []
    for i in range(0, len(pick), 64): q = [M.plan(site, every[k]) for k in pick[i:i + 64]]; n = len(q); one = np.ones((n, T)); V = swe_metal.simulate(site, one * rain, one * inflow, np.full(n, drain), (np.stack([a[0] for a in q]), np.stack([a[1] for a in q])), spin=SPIN, minutes=run)[1]; real.append(V.cpu().numpy())
    real = np.concatenate(real); real = real.reshape(len(pick), -1, real.shape[-1])[:, -1].sum(-1); check = time.time() - t
    print('物理复核 %d 个用 %.0f 秒；复核名单里两边排名相关 %.3f' % (len(pick), check, spearman(guess[pick], real)))
    order = np.argsort(real)
    for i in order[:12]: print(every[pick[i]], '预测 %.0f 物理 %.0f m3' % (guess[pick[i]], real[i]), '墙板 %.0f m 开口 %.0f m 关 %d 个出口' % tuple(costs[pick[i]]))
    json.dump(dict(storm=[rain, inflow, drain], seconds=dict(search=search, check=check), count=len(every), guess=[round(float(v), 1) for v in guess], plans=[list(p) for p in every], cost=costs.round(1).tolist(), picked=pick, real=[round(float(v), 1) for v in real]), open(out, 'w', encoding='utf-8'))
