"""训练世界模型。python3 train_world.py <数据目录> <输出目录> <训练多少分钟> [随机种子]
先学推一段（5 分钟），再逐步加长，最后每次都从头推完整场、误差一路回传，和实际使用时的情形一致。"""
import glob, os, sys, time
import numpy as np, torch
import export_site, make_site as M, world as W
from make_data import SPIN, T

DEV = 'mps'
STAGES = ((.25, 1, 24), (.45, 2, 16), (.7, 4, 10), (1.01, 9, 6))      # (训练进度到多少为止, 连推几段, 每次几条)

class Floods:
    """把一批推演读进内存，并备好每个方案的图层"""
    def __init__(s, files, site, maps):
        d = [np.load(f) for f in files]; cat = lambda k: np.concatenate([q[k] for q in d])
        s.frames = torch.empty(sum(len(q['drain']) for q in d), T + 1, 3, maps.n, maps.n, dtype=torch.float16); i = 0
        for q in d: part = torch.from_numpy(q['frames']); s.frames[i:i + len(part)] = part; i += len(part)      # 逐个读入，内存只占一份
        s.exits, s.rain, s.inflow, s.drain, s.change = (cat(k).astype(np.float32 if k != 'change' else int) for k in ('exits', 'rain', 'inflow', 'drain', 'change'))
        s.before, s.after = cat('before'), cat('after'); s.count = len(s.drain); plans = [(site.walls, site.sill)] + [M.plan(site, p) for p in np.concatenate([s.before, s.after])]; s.crest, s.layers, s.sill = [], [], []
        for i in range(0, len(plans), 64):
            q = maps.plan(np.stack([p[0] for p in plans[i:i + 64]]), np.stack([p[1] for p in plans[i:i + 64]])); [a.append(v.cpu()) for a, v in zip((s.crest, s.layers, s.sill), q)]
        s.crest, s.layers, s.sill = (torch.cat(a) for a in (s.crest, s.layers, s.sill))

    def plan_of(s, run):
        """这些推演在第 m 分钟用哪个方案、用到第几分钟：0 现状，之后是方案甲，中途换成方案乙"""
        def f(m):
            key = np.where(m < SPIN, 0, np.where(m < s.change[run], 1 + run, 1 + s.count + run)); i = torch.as_tensor(key)
            return key, lambda: (s.crest[i].to(DEV), s.layers[i].to(DEV), s.sill[i].to(DEV)), np.where(m < SPIN, SPIN, np.where(m < s.change[run], s.change[run], T))
        return f
    def storm(s, run): return tuple(torch.as_tensor(a[run], device=DEV) for a in (s.rain, s.inflow, s.drain))
    def start(s, run, m): return s.frames[torch.as_tensor(run), torch.as_tensor(m)].to(DEV).float()
    def truth(s, run, m):
        """接下来 5 分钟的真实水情和各出口平均流量 m3/s"""
        k = m[:, None] + np.arange(W.HOLD); r = run[:, None]; return s.frames[torch.as_tensor(r), torch.as_tensor(np.minimum(k + 1, T))].to(DEV).float(), torch.as_tensor(s.exits[r, np.minimum(k, T - 1)] / 60, device=DEV)


def weights(site):
    """重点看马路、店前、下沉广场和出口"""
    w = np.where(site.building, 0, 1.0); [w.__setitem__(m, 4.0) for m in site.masks.values()]
    for r, c, *_ in site.exits: w[max(0, r - 1):r + 2, c - 1:c + 2] = np.maximum(w[max(0, r - 1):r + 2, c - 1:c + 2], 6 * ~site.building[max(0, r - 1):r + 2, c - 1:c + 2])
    return torch.tensor(w / w.mean(), dtype=torch.float32, device=DEV)[None, None, None]


def predict(net, data, maps, runs):
    """从干地推完 35 分钟，返回 (水情 [N, 36, 3, n, n]，每分钟各出口进水 [N, 35, 出口])"""
    F, V = [], []
    for i in range(0, len(runs), 32): q = runs[i:i + 32]; f, v = W.rollout(net, maps, data.start(q, np.zeros(len(q), int)), data.storm(q), data.plan_of(q), T); F.append(f.cpu()); V.append(v.cpu())
    return torch.cat(F), torch.cat(V).numpy()

def spearman(a, b): r = lambda q: np.argsort(np.argsort(q)); return float(np.corrcoef(r(a), r(b))[0, 1])

def score(P, V, data, site, runs):
    """水深误差（cm，全场 / 有水处 / 马路店前）和进站水量误差（m3），都从第 0 分钟方案就位后算起"""
    R = data.frames[torch.as_tensor(runs), :, 0].float(); P = P[:, :, 0]; true = data.exits[runs]; g = torch.tensor(~site.building); e = (P - R)[:, SPIN + 1:]; wet = ((R[:, SPIN + 1:] > .02) | (P[:, SPIN + 1:] > .02)) & g; key = torch.tensor(np.logical_or.reduce(list(site.masks.values())))
    a, b = V[:, SPIN:].sum((1, 2)), true[:, SPIN:].sum((1, 2)); return dict(all=100 * float((e[:, :, g] ** 2).mean().sqrt()), wet=100 * float((e[wet] ** 2).mean().sqrt()), key=100 * float((e[:, :, key] ** 2).mean().sqrt()), volume=float(np.abs(a - b).mean()), mean=float(b.mean()), station=a, true=b)


if __name__ == '__main__':
    src, out, limit, seed = sys.argv[1], sys.argv[2], float(sys.argv[3]) * 60, int(sys.argv[4]) if len(sys.argv) > 4 else 0
    os.makedirs(out, exist_ok=True); torch.manual_seed(seed); rng = np.random.default_rng(seed); site = export_site.load(); maps = W.Maps(site)
    data = Floods(sorted(glob.glob(f'{src}/train*.npz')), site, maps); test = Floods([f'{src}/rank00.npz'], site, maps); net = W.World().to(DEV); ema = W.World().to(DEV); ema.load_state_dict(net.state_dict())
    keep = [p for n, p in net.named_parameters() if n != 'own']; opt = torch.optim.AdamW([dict(params=keep, weight_decay=1e-4), dict(params=[net.own], weight_decay=0)], lr=1e-3, betas=(.9, .98), fused=True); wmap = weights(site); began = time.time(); step = 0; log = []; spent = 0; shown = 0; skipped = 0
    print(f'{data.count} 次推演训练，参数 {sum(p.numel() for p in net.parameters())/1e4:.0f} 万', flush=True)
    while spent < limit:
        frac = spent / limit; _, count, B = next(s for s in STAGES if frac < s[0]); lr = 1.2e-3 * min(1, (step + 1) / 100) * max(.01, .5 + .5 * np.cos(np.pi * min(1, frac))); [g.__setitem__('lr', lr) for g in opt.param_groups]
        run = rng.integers(data.count, size=B); m = np.where(rng.random(B) < (.25 if count < 9 else .8), 0, rng.integers(T - 1, size=B)); loss, parts = 0, 0
        for at, x, y, take, sill in W.blocks(net, maps, data.start(run, m), m, data.storm(run), data.plan_of(run), T, count, True):
            goal, volume = data.truth(run, at); valid = torch.as_tensor(np.arange(W.HOLD) < take[:, None], device=DEV).float(); share = valid[:, :, None, None, None]
            depth = ((y[:, :, :1] - goal[:, :, :1]).abs() * wmap * share).mean((2, 3, 4)).sum() / .01; flux = ((y[:, :, 1:] - goal[:, :, 1:]).abs() * wmap * share).mean((2, 3, 4)).sum() / .02
            flow = ((maps.flows(x, y, sill) - volume).abs().sum(2) * valid).sum(); mass = ((y[:, :, 0] - goal[:, :, 0]).sum((2, 3)).abs() * valid).sum() * 16 / 400
            loss = loss + depth + .3 * flux + .5 * flow + .05 * mass; parts = parts + valid.sum()
        loss = loss / parts; opt.zero_grad(); loss.backward(); norm = torch.nn.utils.clip_grad_norm_(net.parameters(), 1.0)
        if step % 20 == 0: skipped += int(not torch.isfinite(norm))     # 每 20 步抽查一次，梯度坏了要看得见
        opt.step() if torch.isfinite(norm) else None
        step += 1; log.append(loss.detach())
        with torch.no_grad(): d = min(.998, step / (step + 20)); torch._foreach_lerp_(list(ema.parameters()), list(net.parameters()), 1 - d)
        if step % 25 == 0: spent = time.time() - began
        if step in (1, 50, 100, 200, 400, 800): print(f'  第 {step} 步 损失 {torch.stack(log[-20:]).mean().item():.2f}（{time.time()-began:.0f} 秒）', flush=True)
        if spent - shown > limit / 14 or spent >= limit:
            shown = spent; r = score(*predict(ema, test, maps, np.arange(64)), test, site, np.arange(64)); torch.save(dict(net=ema.state_dict(), width=net.width, own=net.own_channels, step=step), f'{out}/world.pt')
            print(f"{step} 步 {spent/60:.1f} 分（连推 {count} 段）：损失 {torch.stack(log[-100:]).mean().item():.2f} | 测试 水深误差 {r['all']:.2f} cm，有水处 {r['wet']:.1f}，马路店前 {r['key']:.1f}；进站误差 {r['volume']:.0f}/{r['mean']:.0f} m3；抽查到 {skipped} 次坏梯度；排序相关 {spearman(r['station'][:32], r['true'][:32]):.3f} {spearman(r['station'][32:], r['true'][32:]):.3f}", flush=True)
