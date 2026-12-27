"""几组用物理计算做的对比。python3 cases.py <输出目录> [plans | tonight | storms | fine]，不带后一个参数就全做，每组写一个 json。
plans    各方案进站多少水、两两组合、晚几分钟装好
tonight  石屎栏和石壆开口是永久工程，当晚能装的只有六处：64 种装法全算，开口大小取三种假设
storms   换九组雨量、来水和排水假设，看方案的排名变不变
fine     格子从 4 m 换成 2 m，看结论变不变"""
import itertools, json, sys, time
import numpy as np, torch
import export_site, make_site as M, swe_metal

N, OFF, OPEN, SPIN, T = (0,) * 8, M.OFFICIAL, (2, 2, 2, 0, 0, 2, 0, 0), 5, 35
SHORT = ('B3 楼梯顶', '百步梯顶', '南馆石屎栏', 'A、E 前路边墙', '广场南侧', '石壆开口', 'A、E 出口板', 'D1 出口板')
one = lambda *k: tuple(2 if i in k else 0 for i in range(8))
PLANS = [('没有措施', N), ('官方三项', OFF), ('官方三项＋石壆开口', OPEN)] + [('只做：' + n, one(k)) for k, n in enumerate(SHORT)] + [('全部都做', (2,) * 8)]
STORMS = [(r, q, d) for r in (120, 158, 200) for q, d in ((3, 45), (8, 30), (15, 15))]       # 雨量 mm/h、山坡来水 m3/s、排水 mm/h：从乐观到悲观

def run(site, jobs):
    """jobs: (雨, 来水, 排水, 方案, 第几分钟装好)。返回各出口 30 分钟进水 m3 [K, 出口]、最后一刻的水情、每批步数"""
    V, S, steps = [], [], []
    for i in range(0, len(jobs), 64):
        q = jobs[i:i + 64]; B = len(q); R, I, D = (np.array([j[k] for j in q], float) for k in range(3)); line = lambda a: a[:, None]; then = [M.plan(site, j[3]) for j in q]; state = None; vol = torch.zeros(B, len(site.exits)); count = 0
        for m in range(T):          # 逐分钟推进，好让每个样本在自己的时刻换方案
            use = [then[k] if m >= SPIN + j[4] else (site.walls, site.sill) for k, j in enumerate(q)]
            F, v, s = swe_metal.simulate(site, line(R), line(I), D, (np.stack([u[0] for u in use]), np.stack([u[1] for u in use])), spin=0, minutes=1, state=state); state = F[:, -1]; count += s
            if m >= SPIN: vol += v[:, -1].cpu()
        V.append(vol.numpy()); S.append(state.cpu().numpy()); steps.append(count)
    return np.concatenate(V), np.concatenate(S), steps

def plans(site):
    ready = list(range(0, 30, 5)); pairs = list(itertools.combinations(range(8), 2)); jobs = [(158, 8, 30, p, 0) for _, p in PLANS] + [(158, 8, 30, p, m) for p in (OFF, OPEN) for m in ready] + [(158, 8, 30, one(*p), 0) for p in pairs]
    V, S, steps = run(site, jobs); deep = lambda s, key: round(100 * float(s[0][site.masks[key]].mean()), 1); total = [round(float(v.sum())) for v in V]; b, r = len(PLANS), len(ready)
    out = dict(names=site.names, stepSeconds=T * 60 / steps[0], late=dict(minutes=ready, official=total[b:b + r], opened=total[b + r:b + 2 * r]), pairs=[[*p, v] for p, v in zip(pairs, total[b + 2 * r:])],
               plans=[dict(name=n, levels=list(p), exits=[round(float(v)) for v in V[i]], total=total[i], **{k: deep(S[i], k) for k in ('east', 'west', 'pit', 'shop')}) for i, (n, p) in enumerate(PLANS)])
    for p in out['plans']: print('%-14s %6d m3  东行线 %.0f cm 西行线 %.0f 下沉广场 %.0f  ' % (p['name'], p['total'], p['east'], p['west'], p['pit']), {n: v for n, v in zip(site.names, p['exits']) if v > 5})
    print('晚装', out['late']); print('两两组合', [(SHORT[a], SHORT[c], v) for a, c, v in sorted(out['pairs'], key=lambda q: q[2])]); return out

def tonight(site):
    six = (0, 1, 3, 4, 6, 7); combos = [c for k in range(7) for c in itertools.combinations(six, k)]; sizes = (0, 1, 2)
    jobs = [(158, 8, 30, tuple(2 if i == 2 or i in c else g if i == 5 else 0 for i in range(8)), 0) for g in sizes for c in combos]; V = run(site, jobs)[0].sum(1).round().astype(int).reshape(len(sizes), -1)
    for g, v in zip(sizes, V):
        for k in range(5): q = [i for i, c in enumerate(combos) if len(c) == k]; best = sorted(q, key=lambda i: v[i])[:2]; print('开口第 %d 档，当晚装 %d 处：' % (g, k), '；'.join('、'.join(SHORT[j] for j in combos[i]) + ' %d' % v[i] for i in best), '| 不关出口最好', min((v[i], '、'.join(SHORT[j] for j in combos[i])) for i in q if not {6, 7} & set(combos[i])) if k < 5 else '', '| 最差', max((v[i], '、'.join(SHORT[j] for j in combos[i])) for i in q))
    return dict(combos=[list(c) for c in combos], sizes=sizes, total=V.tolist(), levels=[list(j[3]) for j in jobs])

def storms(site):
    names = [n for n, _ in PLANS]; V = run(site, [(*s, p, 0) for s in STORMS for _, p in PLANS])[0].sum(1).round().astype(int).reshape(len(STORMS), -1)
    print(names); [print(s, v.tolist()) for s, v in zip(STORMS, V)]; return dict(names=names, storms=STORMS, total=V.tolist())

def fine(_):
    keep = [('没有措施', N), ('官方三项', OFF), ('只做：石壆开口', one(5)), ('只做：广场南侧', one(4)), ('官方三项＋石壆开口', OPEN)]; out = {}
    for dx in (4, 2): s = M.build(dx); V = run(s, [(158, 8, 30, p, 0) for _, p in keep])[0]; out[dx] = [round(float(v)) for v in V.sum(1)]; print(dx, 'm 格', dict(zip([k for k, _ in keep], out[dx])))
    return dict(names=[k for k, _ in keep], coarse=out[4], fine=out[2])

if __name__ == '__main__':
    site = export_site.load(); out = sys.argv[1]
    for k in sys.argv[2:] or ('plans', 'tonight', 'storms', 'fine'): t = time.time(); json.dump(globals()[k](site), open(f'{out}/{k}.json', 'w', encoding='utf-8'), ensure_ascii=False); print('%s：%.0f 秒\n' % (k, time.time() - t), flush=True)
