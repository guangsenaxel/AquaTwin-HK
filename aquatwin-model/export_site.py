"""把沙盘导出成网页和各处共用的一份 JSON（契约 terrain 2.0），以及从这份 JSON 读回来。python3 export_site.py"""
import json, os
import numpy as np
import make_site as M
from swe import Site, NONE

PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'aquatwin-web', 'src', 'data', 'terrain-wts.json')
SHORT = dict(b3='B3 楼梯', steps='百步梯', south='南馆石屎栏', north='A、E 前墙', plaza='广场南侧', median='石壆开口', doorAE='A、E 出口板', doorD1='D1 出口板')

def export(site, path=PATH):
    n = site.ground.shape[0]; r3 = lambda a: [round(float(v), 3) for v in np.asarray(a).ravel()]; idx = lambda m: [int(i) for i in np.flatnonzero(m)]
    faces = [[int(k), int(r), int(c), round(float(site.walls[k, r, c]), 3)] for k, r, c in np.argwhere(site.walls > NONE)]
    sites = []
    for s in site.sites:
        q = dict(id=s['key'], name=s['name'], short=SHORT[s['key']], kind=s['kind'], levels=list(s['levels']), note=s['note'])
        if s['kind'] == 'sill': q['exits'] = [site.names[e] for e in s['exits']]
        elif s['kind'] == 'gap': q['faces'] = [[*map(int, f)] for f in s['faces']]
        else: q['faces'] = [[*map(int, f), round(b, 3)] for f, b in zip(s['faces'], s['base'])]
        where = next(v[3] for v in M.SITES if v[0] == s['key'])      # 真实长度；格边是锯齿形的，数格边会偏长
        q['lengthM'] = round(sum(float(np.hypot(b[0] - a[0], b[1] - a[1])) for l in where for a, b in zip(l, l[1:])), 1) if s['kind'] == 'wall' else round(sum(w for k, (_, _, w, _) in zip(site.names, site.exits) if k in q.get('exits', [])), 1)
        sites.append(q)
    d = dict(terrainVersion='2.0', id='wts-lidar2020-4m', name='黄大仙站', synthetic=False, nx=n, nz=n, cellM=site.dx, originHK1980=[M.X0, M.Y1],
             source='地面和地表高程：香港特别行政区政府土木工程拓展署 2020 年 LiDAR，经空间数据共享平台（CSDI）取得，知识产权归政府和有关机构所有。x>838250 的建筑轮廓：© OpenStreetMap 贡献者（ODbL）。',
             groundM=r3(site.ground), edgeM=[r3(e) for e in site.edge], building=idx(site.building), roofM=[round(float(v), 1) for v in site.height[site.building]], catchCells=[int(v) for v in site.catch.ravel()],
             inflow=[[int(i), round(float(site.inflow.flat[i]), 6)] for i in np.flatnonzero(site.inflow)], upstreamKm2=round(site.area, 2), walls=faces,
             exits=[dict(id=k, row=int(r), col=int(c), widthM=w, sillM=round(float(v), 3), offsetM=round(o, 3)) for k, (r, c, w, v), o in zip(site.names, site.exits, site.offset)],
             regions={k: idx(v) for k, v in site.masks.items()}, sites=sites)
    json.dump(d, open(path, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':')); return d

def load(path=PATH):
    d = json.load(open(path, encoding='utf-8')); n = d['nx']; b = np.zeros(n * n, bool); b[d['building']] = True; f = np.zeros(n * n); w = np.full((2, n, n), NONE)
    for i, v in d['inflow']: f[i] = v
    for k, r, c, t in d['walls']: w[k, r, c] = t
    s = Site(np.reshape(d['groundM'], (n, n)), b.reshape(n, n), d['edgeM'], d['cellM'], [(e['row'], e['col'], e['widthM'], e['sillM']) for e in d['exits']], f.reshape(n, n), w)
    s.catch = np.reshape(d['catchCells'], (n, n)).astype(float); s.names = [e['id'] for e in d['exits']]; s.offset = [e['offsetM'] for e in d['exits']]
    s.masks = {k: np.isin(np.arange(n * n), v).reshape(n, n) for k, v in d['regions'].items()}
    s.sites = [dict(key=q['id'], name=q['name'], kind=q['kind'], levels=q['levels'], faces=[tuple(v[:3]) for v in q.get('faces', [])], base=[v[3] for v in q.get('faces', []) if len(v) > 3], exits=[s.names.index(e) for e in q.get('exits', [])]) for q in d['sites']]
    return s

if __name__ == '__main__':
    a = M.build(4); d = export(a); b = load(); p = (2, 1, 2, 1, 2, 2, 1, 2)
    print(f"{os.path.getsize(PATH)/1024:.0f} KB；读回来地面最大差 {abs(a.ground-b.ground).max()*1000:.2f} mm，墙 {np.abs(M.plan(a, p)[0]-M.plan(b, p)[0]).max()*1000:.2f} mm，门槛 {np.abs(M.plan(a, p)[1]-M.plan(b, p)[1]).max()*1000:.2f} mm，屋顶雨水分配一致 {np.array_equal(a.catch, b.catch)}")
