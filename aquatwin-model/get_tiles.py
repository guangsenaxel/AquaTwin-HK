"""从香港政府空间数据共享平台（CSDI）下载沙盘用到的 7 幅 0.5 m LiDAR，共 39 MB，解压后 55 MB。python3 get_tiles.py
只有改地形、矮墙、出口、措施的位置，或者要算 2 m 细格时才需要。已经有的图幅会跳过。"""
import io, os, sys, urllib.parse, urllib.request, zipfile
from terrain import DATA

BASE = 'https://bulkdata.csdi.gov.hk/cedd/lidar/2020'
TILES = [('dtm', '11NE1A(e837n823,e838n824)'), ('dtm', '11NE1B(e838n823,e839n824)'), ('dtm', '11NE1C(e837n822,e838n823)'), ('dtm', '11NE1D(e838n822,e839n823)'),
         ('dtm', '11NE6A(e837n822,e838n822)'), ('dtm', '11NE6B(e838n822,e839n822)'), ('dsm', '11NE6A(e837n822,e838n822)')]

if __name__ == '__main__':
    for kind, name in TILES:
        folder = os.path.join(DATA, f'{kind}_{name[:6]}', 'unzipped'); path = os.path.join(folder, name + '.tif'); url = f'{BASE}{kind}/{urllib.parse.quote(name)}.zip'
        if os.path.exists(path): print(kind, name, '已经有了'); continue
        try:
            with urllib.request.urlopen(url, timeout=60) as r: data = zipfile.ZipFile(io.BytesIO(r.read())).read(name + '.tif')
        except (OSError, zipfile.BadZipFile, KeyError) as e: sys.exit(f'下载失败：{e}\n可以用浏览器打开 {url}\n解压出的 .tif 放到 {folder}')
        os.makedirs(folder, exist_ok=True); open(path + '.part', 'wb').write(data); os.replace(path + '.part', path); print(kind, name, f'{len(data) / 1e6:.0f} MB')
