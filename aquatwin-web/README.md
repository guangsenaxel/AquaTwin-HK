# AquaTwin HK 网页

黄大仙站的水浸沙盘。世界模型先给出 30 分钟的推演，物理计算随后在后台重算同一个方案，两边并排对照。

## 命令

```bash
npm install
npm run dev        # 边改边看，http://localhost:5180
npm test           # 核对物理计算、数据格式和各个模块
npm run build      # 打包成 dist/index.html，单个文件，断网双击也能打开
npm run release    # 测试 + 打包 + 更新 ../docs/index.html（对外的演示）
npm run check-forecast -- tools/example/forecast.json   # 给一份预测打分，例子是合成的
```

要用支持 WebGL 2 的浏览器。目前只在电脑的 Chrome 上试过，手机还没有测。

## 目录

| 位置 | 内容 |
|---|---|
| `contracts/` | 四份数据格式：沙盘、方案、逐分钟水情、指标。分工对接以这里为准 |
| `src/world/` | 世界模型在浏览器里的实现（WebGL），权重在 `src/data/world-wts.bin` |
| `src/engine/` | 物理计算（二维浅水方程）、后台线程、状态文件读写 |
| `src/scene/` | 3D 沙盘：地形、楼、水面、流向、挡板 |
| `src/lib/` | 方案对比、两种算法的误差、导出的方案建议、预测打分 |
| `src/ui/`、`src/App.tsx` | 页面 |
| `src/data/` | 沙盘、地面贴图、模型权重，都由 `../aquatwin-model/` 里的脚本生成，不要手改 |
| `tools/world-check.html` | 核对浏览器里的世界模型和 PyTorch 原版是否一致，开发时打开 http://localhost:5180/tools/world-check.html |

想改什么该动哪个文件，见[仓库首页的表](../README.md#想改什么改哪里)。

想换成服务器上的模型：照 `src/engine/types.ts` 里的 `Engine` 再写一个，在 `src/App.tsx` 里换掉 `world`，界面不用改。

## 没有考虑的

地下管网、挡板漏水、站内水流、人和车的影响。山坡来水、排水能力、出口宽度和门槛是估计值，没有用真实水浸记录校准，数字不能用于现场决策。地形测于 2019 年 12 月至 2020 年 2 月，之后的工程只按文件补了石屎栏、挡水闸和石壆开口。

数据来源和第三方代码见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
