# AquaTwin HK 模型部分

从政府地形做出黄大仙站沙盘，用物理计算造数据，训练世界模型，再把结果写进 `../aquatwin-web/`。只改网页的话不用看这里。

## 准备

```bash
python3 -m pip install -r requirements.txt
```

- 用 Python 3.10 以上。Windows 上把下面的 `python3` 换成 `python`。
- 造数据、训练、打分、导出权重、找方案要用苹果芯片的 Mac：`swe_metal.py` 直接写给苹果显卡，其余几个脚本写明用 `mps`，改成 `cuda` 还没试过。其他脚本任何电脑都能跑。
- 地形原图一般用不到，沙盘已经导出在 `../aquatwin-web/src/data/terrain-wts.json`。只有重新导出沙盘、重做地面贴图、换成 2 m 细格时，才要先运行 `python3 get_tiles.py`，它从香港政府的 CSDI 平台下载 39 MB。

## 先确认能跑

```bash
python3 test_swe.py                                      # 求解器和有标准答案的算例比，任何电脑
python3 test_site.py still                               # 真实地形上静水不动，任何电脑
python3 test_site.py match                               # 显卡版和基准版对照，苹果芯片
python3 search.py weights/world.pt plans.json 158 8 30   # 用训练好的权重试遍 6,561 种方案，苹果芯片，约 3.5 分钟
```

最后一条的三个数是雨量 mm/h、山坡来水 m³/s、排水能力 mm/h，结果写进 `plans.json`。

## 从头做一遍

改了地形、矮墙、出口、措施的位置或档位，或者改了物理公式，就按顺序全部重做，约 1 小时：

```bash
python3 get_tiles.py                                     # 0 下载地形原图
python3 export_site.py                                   # 1 地形 → 沙盘
python3 make_fixtures.py                                 # 2 重算网页测试用的标准答案
python3 make_data.py runs 12 0                           # 3 造数据：3 批测试 + 12 批训练，约 4 分钟，3.4 GB
python3 train_world.py runs weights 45                   # 4 训练 45 分钟，写出 weights/world.pt
python3 evaluate.py weights/world.pt runs score.json     # 5 在没见过的推演上打分
python3 export_world.py weights/world.pt 45 score.json   # 6 把权重和成绩写进网页
cd ../aquatwin-web && npm run release                    # 7 测试、打包、更新演示
```

只改训练方法就从第 4 步开始。沙盘的范围或道路变了，再运行一次 `make_texture.py`。第 3 步用固定的随机种子，每次造出的雨和方案都相同。

现在这份权重的成绩（和物理计算比，不是和真实水浸比）：在没见过的 192 场推演上，水深误差 0.96 cm，有水处 1.6 cm；车站进水平均差 121 m³（平均进水 2,780 m³）；给 32 种方案排名的相关系数 0.99。

## 每个文件做什么

| 文件 | 内容 |
|---|---|
| `make_site.py` | **所有人工判断都在开头的清单里**：地形修正、建筑、矮墙、出口、八处措施 |
| `get_tiles.py`、`terrain.py` | 下载地形原图；读原图 |
| `export_site.py`、`make_texture.py` | 导出沙盘；生成地面贴图 |
| `swe.py` | 二维浅水方程，双精度，逐行可读，是核对基准 |
| `swe_metal.py` | 同一套公式的苹果显卡批量版 |
| `make_data.py` | 随机出雨和方案，批量推演，存成训练和测试数据 |
| `world.py` | 世界模型的结构，以及怎样连着往前推 |
| `train_world.py`、`evaluate.py`、`export_world.py` | 训练；打分；写进网页 |
| `search.py` | 世界模型试遍 6,561 种组合，挑出最好的一批交给物理计算复核 |
| `cases.py` | 物理计算的几组对比：各方案、晚几分钟装好、换九组雨量、换 2 m 细格 |
| `make_fixtures.py` | 给网页测试用的标准答案 |
| `test_swe.py`、`test_site.py` | 核对求解器 |

## 要记住的假设

山坡来水、排水能力、出口宽度和门槛、LiDAR 看不到的墙高都是估计值。没有地下管网，没有站内水流。没有用真实水深校准过，所以只能比较方案，不能当预报。

数据来源和许可见 [THIRD_PARTY_NOTICES.md](../aquatwin-web/THIRD_PARTY_NOTICES.md)。
