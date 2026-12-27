"""用 0.5 m LiDAR 生成沙盘地面的光影图。python3 -I make_texture.py
西侧 400 m 用地表模型（看得见树、车、路缘），再往东没有地表数据，用地面模型。"""
import os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image
from scipy import ndimage as nd
import make_site as M, terrain as T

# 龙翔道南北边线（只用来把路面画深一些，不参与计算）
ROAD = (((837850, 838070, 838100, 838160, 838362), (822528, 822524, 822524.3, 822527.5, 822530)), ((837850, 837945, 838098, 838182, 838362), (822496, 822500, 822502, 822502, 822503)))

if __name__ == '__main__':
    z = T.crop(T.mosaic('dtm'), M.X0, M.Y1, M.SIZE, M.SIZE).copy(); s = T.crop(T.mosaic('dsm'), M.X0, M.Y1, 400, M.SIZE)
    top = z.copy(); top[:, :800] = z[:, :800] + np.clip(s - z[:, :800], 0, 9)      # 9 m 以上是楼，画面上另有立体盒子
    def shade(a, k):
        gy, gx = np.gradient(a, .5); n = np.stack([-gx * k, gy * k, np.ones_like(a)]); n /= np.sqrt((n ** 2).sum(0)); light = sum(w * (n * (np.array(d) / np.linalg.norm(d))[:, None, None]).sum(0).clip(0) for w, d in ((.75, (-1, 1, 1.5)), (.25, (1, .3, 1.5)))); return light / light.max()
    g = .62 * shade(top, .55) + .38 * shade(nd.gaussian_filter(z, 4), 2.2)
    m = nd.uniform_filter(top, 5); rough = nd.gaussian_filter(np.sqrt(np.maximum(0, nd.uniform_filter(top * top, 5) - m * m)), 1.5)
    tree = np.clip((rough - .25) / .5, 0, 1) * np.clip((top - z - 1.5) / 2, 0, 1); q = np.clip((z - 9) / 30, 0, 1)[..., None]
    base = np.array([214, 222, 222]) * (1 - q) + np.array([236, 230, 216]) * q; green = np.array([196, 212, 190]); c = base * (1 - .8 * tree[..., None]) + green * .8 * tree[..., None]
    y, x = M.Y1 - (np.arange(1024) + .5) / 2, M.X0 + (np.arange(1024) + .5) / 2; road = (y[:, None] < np.interp(x, *ROAD[0])) & (y[:, None] > np.interp(x, *ROAD[1])); c = np.where((road & (tree < .3) & (top - z < 2.5))[..., None], c * .74, c)
    img = np.clip(c * (.42 + .72 * g[..., None]), 0, 255).astype(np.uint8); out = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'aquatwin-web', 'src', 'data', 'ground-wts.jpg')
    Image.fromarray(img).save(out, quality=82, optimize=True); print(os.path.getsize(out) // 1024, 'KB', img.shape, '亮度', img.mean().round(0))
