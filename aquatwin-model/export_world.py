"""把训练好的世界模型导出给网页：python3 export_world.py <world.pt> <训练了几分钟> [evaluate.py 写出的成绩.json]
写出 aquatwin-web/src/data/world-wts.bin（权重，float16），以及 tests/fixtures/world.bin（PyTorch 算的标准答案，供网页核对）。"""
import json, os, struct, sys
import numpy as np, torch
import export_site, make_fixtures, make_site as M, world as W
from make_data import SPIN

WEB = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'aquatwin-web')

if __name__ == '__main__':
    p = torch.load(sys.argv[1], map_location='cpu', weights_only=True); minutes = float(sys.argv[2]); score = json.load(open(sys.argv[3], encoding='utf-8'))['card'] if len(sys.argv) > 3 else None
    state = {k: v.half() for k, v in p['net'].items()}; assert all(torch.isfinite(v).all() for v in state.values())
    card = dict(runs=768, params=int(sum(v.numel() for v in state.values())), trainMinutes=minutes, test=score or dict(runs=0, depthCm=0, wetCm=0, stationM3=0, stationMeanM3=1, rank=0))
    head = json.dumps(dict(worldVersion='1.0', terrainId='wts-lidar2020-4m', width=list(p['width']), own=p['own'], scale=list(W.SCALE), card=card, tensors=[dict(name=k, shape=list(v.shape)) for k, v in state.items()]), ensure_ascii=False).encode(); head += b' ' * (-len(head) % 4)
    path = f'{WEB}/src/data/world-wts.bin'; open(path, 'wb').write(b'AQW1' + struct.pack('<I', len(head)) + head + b''.join(v.numpy().astype('<f2').tobytes() for v in state.values())); print(f'权重 {os.path.getsize(path)/1e6:.1f} MB')

    # 标准答案：先按现状下 5 + 6 分钟，第 6 分钟才装好。网页端用同样的权重算一遍，逐格核对
    site = export_site.load(); maps = W.Maps(site); net = W.World(tuple(p['width']), p['own']).to('mps'); net.load_state_dict({k: v.float() for k, v in state.items()})
    sc, levels, ready = dict(rainMmH=170, inflowM3s=11, drainMmH=20, minutes=30), (2, 1, 2, 0, 1, 1, 2, 0), 6; total, turn = SPIN + 30, SPIN + ready; full = lambda v: torch.full((1, total), float(v), device='mps')
    now, then = (maps.plan(w[None], q[None]) for w, q in ((site.walls, site.sill), M.plan(site, levels))); plan_of = lambda m: (m >= turn, lambda: then if m[0] >= turn else now, np.where(m < SPIN, SPIN, np.where(m < turn, turn, total)))
    f, v = W.rollout(net, maps, torch.zeros(1, 3, maps.n, maps.n, device='mps'), (full(sc['rainMmH']), full(sc['inflowM3s']), torch.tensor([float(sc['drainMmH'])], device='mps')), plan_of, total)
    f, v = f[0, SPIN:].cpu().numpy(), np.concatenate([np.zeros((1, v.shape[2])), np.cumsum(v[0, SPIN:].cpu().numpy(), 0)]); minutes = [0, 1, 10, 30]
    make_fixtures.write('world', dict(frameVersion='2.0', terrainId='wts-lidar2020-4m', source='world-model', nx=128, nz=128, cellM=4, minutes=minutes, fields=['h', 'hu', 'hv'], dtype='int16', scale=5e-4, scenario=sc, readyMin=ready,
                      actions=[dict(siteId=q['key'], level=l) for q, l in zip(site.sites, levels) if l], exitsM3=[[round(float(q), 3) for q in v[m]] for m in minutes]), f[minutes]); print('标准答案：各出口进站', v[-1].round(0), '最深 %.2f m' % f[:, 0].max())
