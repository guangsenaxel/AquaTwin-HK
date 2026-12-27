"""用双精度基准生成网页测试用的标准答案：python3 make_fixtures.py [序号]。先下 1 分钟雨，再按方案算 3 分钟。"""
import json, os, struct, sys
import numpy as np
import export_site, make_site as M, swe

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'aquatwin-web', 'tests', 'fixtures')
CASES = [('none', (0,) * 8, dict(rainMmH=158, inflowM3s=8, drainMmH=30)), ('official', M.OFFICIAL, dict(rainMmH=158, inflowM3s=20, drainMmH=0)), ('mixed', (1, 0, 1, 2, 1, 2, 1, 2), dict(rainMmH=200, inflowM3s=20, drainMmH=10))]

def write(name, header, frames):
    j = json.dumps(header, ensure_ascii=False).encode(); j += b' ' * (-len(j) % 4); q = np.round(frames / header['scale']); assert abs(q).max() < 32767, abs(frames).max()
    open(f'{OUT}/{name}.bin', 'wb').write(b'AQT1' + struct.pack('<I', len(j)) + j + q.astype('<i2').tobytes())

if __name__ == '__main__':
    s = export_site.load(); os.makedirs(OUT, exist_ok=True)
    for name, levels, sc in ([CASES[int(sys.argv[1])]] if len(sys.argv) > 1 else CASES):
        r = swe.simulate(s, sc['rainMmH'], sc['inflowM3s'], sc['drainMmH'], M.plan(s, levels), minutes=3, spin=1)
        header = dict(frameVersion='2.0', terrainId='wts-lidar2020-4m', source='physics-reference', nx=128, nz=128, cellM=4, minutes=[0, 3], fields=['h', 'hu', 'hv'], dtype='int16', scale=2.5e-4, scenario=dict(sc, minutes=3),
                      actions=[dict(siteId=q['key'], level=l) for q, l in zip(s.sites, levels) if l], exitsM3=[[round(float(v), 4) for v in r['exits'][m]] for m in (0, 3)])
        write(name, header, r['frames'][[0, 3]]); print(name, '进站', r['exits'][-1].round(2), '步数', r['steps'], '收支误差 %.1e' % r['balance'])
