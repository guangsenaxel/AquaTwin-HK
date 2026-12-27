# 第三方代码声明

## AirLab（BayHack 2026 B3）

来源：https://gitee.com/bayhack/bayhack-2026-b3-airlab （master 分支，提交 0d43aa3），MIT 许可证。

下列 7 个文件改写自该项目，文件里也注明了出处：

| 本项目文件 | 来源文件 | 改了什么 |
|---|---|---|
| `src/scene/flowTrace.ts` | `web/frontend/src/scene/streamTrace.ts` | 三维改二维，温度换成水深 |
| `src/scene/flowLayer.ts` | `web/frontend/src/scene/streamLayer.ts` | 箭头贴在水面上，快慢按实际流速 |
| `src/engine/useRuns.ts`、`src/engine/worker.ts` | `web/frontend/src/meeting/usePhysical.ts`、`physical.worker.ts` | 按完整输入缓存；同一套排队逻辑给世界模型和物理计算共用，换方案时直接停掉旧的后台线程 |
| `src/lib/compare.ts` 的 `changes()` | `web/frontend/src/live/summary.ts` | 设备参数换成措施档位 |
| `src/lib/report.ts` | `web/frontend/src/meeting/report.ts` | 内容重写，增加“变差”一栏和两种算法的对照 |
| `src/lib/forecastCheck.ts` | `astra/research/forecast-check.cjs` | 温度换成水深，小时换成分钟 |

对比页的思路（同一起点、同一时间轴、多个方案）也参考了该项目的 `Meeting.tsx`，代码是重写的。
没有使用该项目的气流求解器、优化器和模型文件。

```
MIT License

Copyright (c) 2026 monyhzc

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## 数据

- 地面和地表高程（`src/data/terrain-wts.json`、`src/data/ground-wts.jpg`）：由香港特别行政区政府土木工程拓展署 2020 年 LiDAR 加工而成，经空间数据共享平台（CSDI，https://portal.csdi.gov.hk ）取得，按该平台的使用条款使用。数据的知识产权归香港特别行政区政府和有关机构所有，不适用本仓库的 MIT 许可。政府和 CSDI 门户是数据来源，不代表认可本项目。
- 沙田坳道以东（x > 838250）的建筑轮廓：© OpenStreetMap 贡献者，开放数据库许可证（ODbL），https://www.openstreetmap.org/copyright 。`aquatwin-model/make_site.py` 里的 `TRACED` 和沙盘里由它得出的建筑格，仍按 ODbL 提供，不适用本仓库的 MIT 许可。

## 运行时依赖

打包后的网页里含有下列代码，都是 MIT 许可证，条文与上面的全文相同：

- React、React DOM、Scheduler：Copyright (c) Facebook, Inc. and its affiliates.
- Three.js：Copyright © 2010-2024 three.js authors
