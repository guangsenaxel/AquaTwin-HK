"""读 CSDI 的 0.5 米 LiDAR 图幅（GeoTIFF，香港 1980 坐标）。x 向东，y 向北，单位 m。"""
import glob, os
import numpy as np
from PIL import Image
Image.MAX_IMAGE_PIXELS = None
HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, '..', 'data', 'csdi_lidar_2020')

def read(path):
    im = Image.open(path); t = im.tag_v2; px = t[33550][0]; x0, y0 = t[33922][3:5]
    a = np.array(im, dtype=np.float64); a[(a < -100) | (a > 2000)] = np.nan
    return a, x0, y0, px

def mosaic(kind):
    """把同类图幅拼起来，返回 (数组, 西边界 x, 北边界 y, 像素 m)。没有图幅的地方是 nan。"""
    paths = glob.glob(glob.escape(DATA) + f'/{kind}_*/unzipped/*.tif')
    if not paths: raise SystemExit(f'没有找到 {kind} 图幅，先运行 python3 get_tiles.py')
    tiles = [read(p) for p in paths]
    px = tiles[0][3]; x0 = min(t[1] for t in tiles); y1 = max(t[2] for t in tiles)
    x1 = max(t[1] + t[0].shape[1] * px for t in tiles); y0 = min(t[2] - t[0].shape[0] * px for t in tiles)
    out = np.full((round((y1 - y0) / px), round((x1 - x0) / px)), np.nan)
    for a, x, y, _ in tiles:
        r, c = round((y1 - y) / px), round((x - x0) / px); out[r:r + a.shape[0], c:c + a.shape[1]] = a
    return out, x0, y1, px

def crop(m, x0, y1, w, h):
    """取西北角为 (x0, y1)、宽 w 高 h 的一块"""
    a, X, Y, px = m; r, c = round((Y - y1) / px), round((x0 - X) / px)
    return a[r:r + round(h / px), c:c + round(w / px)]
