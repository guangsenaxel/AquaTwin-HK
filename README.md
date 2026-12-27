# AquaTwin HK

香港黄大仙站的水浸沙盘。选一场雨、选几处挡水措施，世界模型不到半秒就推演出接下来 30 分钟水往哪流、车站进多少水，物理计算随后在后台复核。

*A 3D flood sandbox of Wong Tai Sin MTR station, Hong Kong. Pick a storm and a set of flood barriers: a learned world model predicts the next 30 minutes in under half a second, then a physics solver re-checks it.*

![页面截图：左边是 3D 沙盘和曲线，右边是方案对比](docs/screenshot.jpg)

> **只能用来比较方案，不是水浸预报。** 地形是政府实测的；山坡来水、排水能力、出口宽度和门槛是估计值，还没有用真实水深校准过。

## 打开演示

| 方式 | 怎么做 |
|---|---|
| 直接打开 | 点右上角 Code → Download ZIP，解压后双击 `docs/index.html`。不用安装，断网也能用 |
| 在线打开 | https://guangsenaxel.github.io/AquaTwin-HK/ （要先按下面的步骤开启一次） |
| 边改边看 | 见“修改网页” |

请用电脑上的 Chrome 或 Edge。手机和其他浏览器还没有测过。

第一次打开可以试：在右侧“我的方案”里点“只挡广场南侧”，看车站进水为什么反而变多；再点“并排看”和“看误差”，看世界模型和物理计算差多少。

**开启在线演示**（只做一次，要仓库管理员）：Settings → Pages → Source 选 Deploy from a branch → Branch 选 `main`，文件夹选 `/docs` → Save。一两分钟后网址生效，以后 `main` 上的 `docs/index.html` 一更新，网址跟着更新。`docs/` 是纯静态网页，放到别的静态网站服务上也能用。

## 修改网页

先装 [Git](https://git-scm.com) 和 [Node.js](https://nodejs.org)（20 以上，官网的 LTS 版就行），然后：

```bash
git clone https://github.com/guangsenaxel/AquaTwin-HK.git
cd AquaTwin-HK/aquatwin-web
npm install
npm run dev
```

打开 http://localhost:5180 ，改代码存盘后页面自动刷新。

改好以后更新演示：

```bash
npm run release
```

它依次跑测试、打包、更新 `docs/index.html`。测试不过就会停下，不会更新。更新后双击 `docs/index.html` 检查一遍再提交。

## 它怎么工作

```mermaid
flowchart LR
  A["政府 LiDAR 地形<br/>0.5 m 一个点"] --> B["沙盘<br/>128×128 格，每格 4 m"]
  B --> C["物理计算<br/>二维浅水方程"]
  C --> D["960 场推演<br/>768 场训练，192 场只用来考"]
  D --> E["世界模型<br/>U 形卷积网络，161 万参数"]
  E -->|先给结果| F["网页"]
  C -->|随后复核| F
```

- **物理计算**慢但可靠：把地面切成格子，一小步一小步算相邻两格之间流过多少水。矮墙和挡板比一格窄得多，所以记在格与格的交界线上。
- **世界模型**从物理推演里学“现在的水情，加上这场雨和这些挡板，5 分钟后会怎样”，再把结果当成新的“现在”接着推，连推 7 次。网络只学水往哪边流、流多少；落下的雨、排走的水、各出口进水直接按公式算。
- **网页**里两样都有：世界模型用显卡先给结果，物理计算用处理器在后台重算同一个方案，两边对不上时以物理计算为准。

## 想改什么，改哪里

网页（路径都在 `aquatwin-web/src/` 下，存盘就能看到）：

| 想改 | 文件 | 搜索 |
|---|---|---|
| 一打开时的雨量、来水、排水 | `App.tsx` | `rainMmH: 158` |
| 滑块的范围和提示文字 | `ui/Panels.tsx` | `const storms` |
| 预设方案按钮 | `App.tsx` | `const presets` |
| 右侧面板的文字和表格 | `ui/Panels.tsx` | |
| 水深的颜色和范围 | `scene/water.ts` | `depthStops`、`DEPTH_MAX_M` |
| 水面和墙的高度放大几倍 | `scene/ground.ts` | `EXAGGERATION` |
| 3D 场景的标签、灯光、视角 | `scene/stage.ts` | |
| 水流箭头 | `scene/flowLayer.ts` | |
| 导出的方案建议 | `lib/report.ts` | |
| 排版和配色 | `style.css` | |

地形和模型（在 `aquatwin-model/` 下，改完要重做后面的步骤）：

| 想改 | 文件 | 要重做什么 |
|---|---|---|
| 措施的名称和说明文字 | `make_site.py` 的 `SITES`，3D 图上的短名在 `export_site.py` 的 `SHORT` | 下载原图后运行 `export_site.py` |
| 地形修正、矮墙、出口、措施的位置和档位 | `make_site.py` 开头的清单 | 沙盘、标准答案、数据、训练，全部重做 |
| 训练方法 | `train_world.py` | 训练、打分、导出 |
| 世界模型的结构 | `world.py` 和网页的 `src/world/gpu.ts`（网络）、`src/world/layers.ts`（输入），一起改 | 同上，再打开 `tools/world-check.html` 核对两边一致 |
| 物理公式 | `swe.py`、`swe_metal.py` 和网页的 `src/engine/swe.ts`，三份一起改 | 核对、标准答案、数据、训练，全部重做 |

每一步的命令在 [aquatwin-model/README.md](aquatwin-model/README.md)，全部重做约 1 小时。地形和基准求解器任何电脑都能跑；造数据、训练、找方案要用苹果芯片的 Mac。

八处措施怎么组合、什么时候装好都不用重新训练。雨量和来水别超出训练时的范围（雨量最高 220 mm/h，来水最高 22 m³/s，排水 0–60 mm/h），超出以后世界模型不可靠。

## 一起改的约定

1. 先请仓库管理员在 Settings → Collaborators 里加上你，才能往这个仓库推代码。
2. 每人开自己的分支，改完推上来开 Pull Request，另一个人看过再合并到 `main`。
3. `docs/index.html`、`aquatwin-web/src/data/` 里的文件都是脚本生成的，不要手改。
4. 只由一个人在合并以后运行 `npm run release`。如果 `docs/index.html` 冲突了，留哪一份都行，再运行一次就对了。
5. 要改数据格式，先改 [aquatwin-web/contracts/](aquatwin-web/contracts/CONTRACT.md)，测试会核对两边是否一致。

## 现在的成绩和限制

和物理计算相比，在训练时没见过的 192 场推演上：

| | 世界模型 |
|---|---|
| 有水处的水深误差 | 1.6 cm |
| 车站进水的平均误差 | 121 m³（平均进水 2,780 m³） |
| 给 32 种方案排名，1 是完全一致 | 0.99 |
| 网页里推一个方案（M4 笔记本） | 0.3–0.4 秒，物理计算 7–14 秒 |

前者用显卡、后者用处理器，用时不能直接当成“快多少倍”。

还没有做到的：用真实水深校准；地下管网；站内水流；挡板漏水；2020 年之后的地形变化（几项挡水工程除外）。世界模型不保证水量严格守恒，所以最后总要物理计算复核。

## 目录

| 位置 | 内容 |
|---|---|
| `docs/` | 对外发布的演示，单个网页文件 |
| `aquatwin-web/` | 网页、3D 沙盘、浏览器里的世界模型和物理计算。[说明](aquatwin-web/README.md) |
| `aquatwin-model/` | 地形处理、物理计算、造数据、训练、找方案。[说明](aquatwin-model/README.md) |

## 数据和许可

- **代码**：MIT，见 [LICENSE](LICENSE)。其中 7 个文件改写自 AirLab（MIT），清单见 [THIRD_PARTY_NOTICES.md](aquatwin-web/THIRD_PARTY_NOTICES.md)。
- **地形**：香港特别行政区政府土木工程拓展署 2020 年 LiDAR，经空间数据共享平台（CSDI）取得，按该平台的[使用条款](https://portal.csdi.gov.hk/csdi-webpage/doc/TNC)使用。知识产权归政府和有关机构所有，不属于上面的 MIT 许可，转用时要注明来源。
- **沙田坳道以东的建筑轮廓**：© [OpenStreetMap](https://www.openstreetmap.org/copyright) 贡献者，按开放数据库许可证（ODbL）使用。
- **已有的挡水措施**：依据黄大仙区议会文件第 [14/2024](https://www.districtcouncils.gov.hk/wts/doc/2024_2027/sc/dc_meetings_doc/26740/DC_M2_014.pdf)、[22/2024](https://districtcouncils.gov.hk/wts/doc/2024_2027/tc/dc_meetings_doc/26743/DC_M3_022.pdf)、[19/2025](https://www.districtcouncils.gov.hk/wts/doc/2024_2027/sc/dc_meetings_doc/28966/DC_M9_019.pdf)、[13/2026](https://www.districtcouncils.gov.hk/wts/doc/2024_2027/tc/dc_meetings_doc/31345/DC_M14_013.pdf) 号。文件没给坐标和尺寸的，由我们按地形推断。
