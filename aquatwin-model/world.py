"""世界模型：给定当前水情、接下来几分钟的雨和来水、当前立着的挡板，算出之后 5 分钟里每一分钟的水情；反复调用就得到整场推演。

状态 s = (水深 h, 单宽流量 hu, hv)，128×128 格，每格 4 m。
动作 a = 薄墙顶部高程和出口门槛（和物理求解器用的是同一份）。方案可以在任何一分钟改：从改动那一刻的水情重新起步。
网络是四层 U 形卷积网络，不用归一化层（它会把整张图的数值搅在一起，水量会跟着漂）。每一层都直接看到地形、建筑、墙和出口。
落下的雨和排走的水是已知量，直接加减，网络只管水往哪流。进站水量也不由网络猜，而是用预测水深按和物理求解器相同的堰流公式算出来。"""
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
import swe

HOLD = 5                                    # 网络一次推几分钟
SCALE = [.02 + .01 * j for j in range(HOLD)]    # 第 1…5 分钟相对现在的变化量级：水深 m，单宽流量 m2/s
STATE, SITE, PLAN, FORCE = 9, 11, 3, 5 + 2 * HOLD


class Maps:
    """从沙盘算出网络要看的固定图层，以及每个方案对应的图层"""
    def __init__(s, site, device='mps'):
        t = lambda a: torch.as_tensor(np.asarray(a, np.float32), device=device)
        b = site.building; z = np.where(b, 0, site.ground - 15.0); n = z.shape[0]; s.n, s.dx, s.device = n, site.dx, device
        s.open = t(~b)[None, None]; s.z = t(z)[None, None]
        shut_e = np.ones((n, n)); shut_e[:, :-1] = b[:, :-1] | b[:, 1:]; shut_s = np.ones((n, n)); shut_s[:-1] = b[:-1] | b[1:]     # 建筑和窗口边不能过水
        s.shut = t(np.stack([shut_e, shut_s]))[None]
        s.base = torch.maximum(torch.cat([s.z, s.z], 1), torch.cat([F.pad(s.z[..., 1:], (0, 1)), F.pad(s.z[..., 1:, :], (0, 0, 0, 1))], 1))     # 格边两侧较高的地面
        diff = torch.cat([F.pad(s.z[..., 1:] - s.z[..., :-1], (0, 1)), F.pad(s.z[..., 1:, :] - s.z[..., :-1, :], (0, 0, 0, 1))], 1) * (1 - s.shut)
        catch = t(site.catch * ~b)[None, None]; s.weir = t(site.weir)[None, None]; s.catch = catch; s.feed = t(site.inflow)[None, None] / site.dx ** 2
        edge = np.zeros((n, n)); edge[0] = edge[-1] = 1; edge[:, 0] = edge[:, -1] = 1
        s.site = torch.cat([s.open, (s.z / 5).clamp(-2, 2), diff.clamp(-1, 1), s.shut, (catch / 4).clamp(0, 3), s.weir / 7, (s.feed * 160).clamp(0, 3), t(edge)[None, None], (s.z.abs() < 1).float() * s.open], 1)
        s.cells = [(r, c, swe.WEIR * w) for r, c, w, _ in site.exits]

    def plan(s, walls, sill):
        """walls [B, 2, n, n] 绝对高程（没有墙是 -1000），sill [B, n, n]。返回 (格边挡水高程, 给网络看的图层, 门槛)"""
        w = torch.as_tensor(walls, dtype=torch.float32, device=s.device) - 15.0; sill = torch.as_tensor(sill, dtype=torch.float32, device=s.device)[:, None]
        crest = torch.maximum(w, s.base); return crest, torch.cat([(crest - s.base).clamp(0, 1.5) * (1 - s.shut), sill * (s.weir > 0)], 1), sill

    def features(s, x, crest):
        """当前水情的图层：水深、流量，以及每条格边两侧高出墙顶的水头，能不能翻过去一看便知"""
        h, q = x[:, :1], x[:, 1:]; w = h + s.z
        we = torch.cat([F.pad(w[..., 1:], (0, 1)), F.pad(w[..., 1:, :], (0, 0, 0, 1))], 1); own, other = (w - crest).clamp(min=0), (we - crest).clamp(min=0); live = 1 - s.shut
        return torch.cat([h * 2, (h * 20).clamp(max=1), q * 2, ((own - other) * live * 3).clamp(-2, 2), (torch.maximum(own, other) * live * 3).clamp(max=2), (h * 4 + .01).sqrt() - .1], 1)

    def forcing(s, rain, inflow, drain):
        """接下来 5 分钟平均落到每格的雨、放进来的水、最多排走的水（m/min），再加全图一样的数：平均雨强、平均来水，以及逐分钟偏离平均多少。rain、inflow [B, 5]，drain [B]"""
        v = lambda q: q[:, None, None, None]; r, q = rain.mean(1), inflow.mean(1); flat = torch.cat([r[:, None] / 100, q[:, None] / 10, (rain - r[:, None]) / 50, (inflow - q[:, None]) / 5], 1)
        return torch.cat([v(r) / 6e4 * s.catch * 50, (v(q) * 60 * s.feed).clamp(max=6) * .5, v(drain) / 6e4 * s.catch * 50, flat[:, :, None, None].expand(-1, -1, s.n, s.n)], 1)

    def exits(s, h, sill):
        """各出口此刻的进水流量 m3/s。h [B, n, n]"""
        return torch.stack([k * (h[:, r, c] - sill[:, 0, r, c]).clamp(min=0) ** 1.5 for r, c, k in s.cells], -1)

    def flows(s, x, y, sill):
        """5 分钟里每一分钟的平均进水流量：取这一分钟首尾的平均。x 起点水情，y 逐分钟水情，返回 [B, 5, 出口数]"""
        q = [s.exits(x[:, 0], sill)] + [s.exits(y[:, j, 0], sill) for j in range(y.shape[1])]; return torch.stack([(a + b) / 2 for a, b in zip(q, q[1:])], 1)


class Block(nn.Module):
    def __init__(s, c):
        super().__init__(); s.a = nn.Conv2d(c, c, 3, padding=1); s.b = nn.Conv2d(c, c, 3, padding=1); s.k = nn.Parameter(torch.tensor(.2))
    def forward(s, x): return x + s.k * s.b(F.silu(s.a(F.silu(x))))


class World(nn.Module):
    def __init__(s, width=(32, 64, 96, 128), own=8):
        super().__init__(); w = width; s.width, s.own_channels = width, own; look = SITE + PLAN + own
        s.own = nn.Parameter(torch.randn(1, own, 128, 128) * .1)                 # 每格自己的记忆：站点专用
        s.head = nn.Conv2d(STATE + FORCE, w[0], 3, padding=1)
        s.see = nn.ModuleList([nn.Conv2d(look * (1 if i == 0 else 2), c, 1 if i else 3, padding=0 if i else 1) for i, c in enumerate(w)])
        s.down = nn.ModuleList([nn.Conv2d(w[i], w[i + 1], 2, stride=2) for i in range(3)])
        s.enc = nn.ModuleList([nn.Sequential(*[Block(c) for _ in range(1 if i == 0 else 2)]) for i, c in enumerate(w)])
        s.up = nn.ModuleList([nn.Conv2d(w[i + 1], w[i], 1) for i in range(3)]); s.dec = nn.ModuleList([Block(w[i]) for i in range(3)])
        s.out = nn.Conv2d(w[0], 3 * HOLD, 3, padding=1); nn.init.zeros_(s.out.weight); nn.init.zeros_(s.out.bias)

    def look(s, maps, plan_layers):
        """地形和方案在四个尺度上的样子。方案不变就不用重算"""
        q = torch.cat([maps.site.expand(len(plan_layers), -1, -1, -1), plan_layers, s.own.expand(len(plan_layers), -1, -1, -1)], 1); out = []
        for i, conv in enumerate(s.see): out.append(conv(q if i == 0 else torch.cat([F.avg_pool2d(q, 2 ** i), F.max_pool2d(q, 2 ** i)], 1)))
        return out

    def forward(s, state, force, seen):
        x = s.enc[0](s.head(torch.cat([state, force], 1)) + seen[0]); keep = [x]
        for i in range(3): x = s.enc[i + 1](s.down[i](x) + seen[i + 1]); keep.append(x)
        for i in (2, 1, 0): x = s.dec[i](F.interpolate(s.up[i](x), scale_factor=2, mode='nearest') + keep[i])
        return s.out(F.silu(x))


def ahead(net, maps, x, rain, inflow, drain, crest, seen, half=False):
    """往前推 5 分钟，返回 [B, 5, 3, n, n]。half：网络部分用 bfloat16 算，训练快三成"""
    with torch.autocast('mps', dtype=torch.bfloat16, enabled=half): d = net(maps.features(x, crest), maps.forcing(rain, inflow, drain), seen)
    j = torch.arange(1, HOLD + 1, device=x.device); d = d.float().reshape(len(x), HOLD, 3, maps.n, maps.n) * torch.tensor(SCALE, device=x.device)[None, :, None, None, None]
    source = (rain.cumsum(1) - drain[:, None] * j)[:, :, None, None, None] / 6e4 * maps.catch
    raw = (x[:, None, :1] + source).clamp(min=0) + d[:, :, :1]
    h = (raw + (raw.clamp(min=0) - raw).detach()) * maps.open       # 水深不能为负；截断时梯度照常通过，否则干地上永远学不会涨水
    return torch.cat([h, (x[:, None, 1:] + d[:, :, 1:]) * maps.open * (h > swe.DRY)], 2)


def blocks(net, maps, x, m, storm, plan_of, total, count, half=False):
    """每条样本从自己的第 m 分钟出发，一段一段往前推，方案变动时提前断开。storm = (rain [B, T], inflow [B, T], drain [B])。
    plan_of(m) 返回 (方案编号, 图层, 这个方案用到第几分钟)。逐段给出 (m, 起点水情, 5 分钟预测, 其中几分钟有效, 门槛)"""
    m = np.asarray(m).copy(); rain, inflow, drain = storm; row = torch.arange(len(m), device=x.device); last = None
    for _ in range(count):
        if (m >= total).all(): return
        key, plan, until = plan_of(np.minimum(m, total - 1)); take = np.clip(np.minimum(until, total) - m, 0, HOLD)
        if last is None or (key != last).any():
            crest, layers, sill = plan(); last = key
            with torch.autocast('mps', dtype=torch.bfloat16, enabled=half): seen = net.look(maps, layers)
        i = torch.as_tensor(np.minimum(m[:, None] + np.arange(HOLD), total - 1), device=x.device); y = ahead(net, maps, x, rain.gather(1, i), inflow.gather(1, i), drain, crest, seen, half)
        yield m.copy(), x, y, take, sill
        t = torch.as_tensor(take, device=x.device); x = torch.where((t > 0)[:, None, None, None], y[row, (t - 1).clamp(min=0)], x); m = m + take


@torch.no_grad()
def rollout(net, maps, x, storm, plan_of, total):
    """从第 0 分钟推到底。返回 [B, total + 1, 3, n, n] 和各出口每分钟进水 m3"""
    B = len(x); frames = torch.zeros(B, total + 1, 3, maps.n, maps.n, device=x.device); frames[:, 0] = x; volume = torch.zeros(B, total, len(maps.cells), device=x.device)
    for m, now, y, take, sill in blocks(net, maps, x, np.zeros(B, int), storm, plan_of, total, 4 * total):
        flow = maps.flows(now, y, sill)
        for b in range(B): k = take[b]; frames[b, m[b] + 1:m[b] + k + 1] = y[b, :k]; volume[b, m[b]:m[b] + k] = flow[b, :k] * 60
    return frames, volume


if __name__ == '__main__':
    import sys, time, export_site, make_site as M
    site = export_site.load(); maps = Maps(site); q = M.plan(site, M.OFFICIAL); B = int(sys.argv[1]) if len(sys.argv) > 1 else 64; net = World().to('mps'); P = maps.plan(np.stack([q[0]] * B), np.stack([q[1]] * B))
    storm = (torch.full((B, 35), 158., device='mps'), torch.full((B, 35), 8., device='mps'), torch.full((B,), 30., device='mps')); x = torch.zeros(B, 3, 128, 128, device='mps'); plan_of = lambda m: (np.zeros(B), lambda: P, np.where(m < 5, 5, 35))
    for k in range(3): torch.mps.synchronize(); t = time.time(); rollout(net, maps, x, storm, plan_of, 35); torch.mps.synchronize(); print('%d 个方案各 35 分钟 %.2f 秒' % (B, time.time() - t))
    print('参数 %.1f 万' % (sum(p.numel() for p in net.parameters()) / 1e4))
