import type { RunResult, Scenario, Terrain } from '../engine/types.ts'
import type { ModelCard } from '../world/model.ts'
import { sameOrder } from './check.ts'
import { changes, costText, deltas, format, headline, levelName, metricInfo, metricKeys, type Levels } from './compare.ts'

/**
 * 可打印的单文件报告，不引用外部脚本或字体。版式改写自 AirLab `meeting/report.ts`（MIT，见 THIRD_PARTY_NOTICES.md）。
 */
const esc = (v: string | number) => String(v).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
function table(head: string[], rows: (string | number)[][], marked = -1) {
  const row = (items: (string | number)[], tag: string) => items.map((v, i) => `<${tag}${i === marked ? ' class="mark"' : ''}>${esc(v)}</${tag}>`).join('')
  return `<table><thead><tr>${row(head, 'th')}</tr></thead><tbody>${rows.map((r) => `<tr>${row(r, 'td')}</tr>`).join('')}</tbody></table>`
}

export interface ReportPlan { name: string; levels: Levels; world: RunResult; physics?: RunResult }
/** 物理计算都算完了就以它为准，否则用世界模型，并写明还没复核 */
export function report(terrain: Terrain, scenario: Scenario, readyMin: number, plans: ReportPlan[], selected: number, card: ModelCard, when = new Date()): string {
  const checked = plans.every((p) => p.physics), use = (p: ReportPlan) => (checked ? p.physics! : p.world)
  const base = plans[0], chosen = plans[selected], total = (r: RunResult) => headline(r.metrics, 'stationM3')
  const list = deltas(use(base).metrics, use(chosen).metrics)
  const line = (d: (typeof list)[number]) => `${metricInfo[d.key].label} ${format(d.key, d.before)} → ${format(d.key, d.after)} ${metricInfo[d.key].unit}`
  const worse = list.filter((d) => d.trend === 'worse'), better = list.filter((d) => d.trend === 'better')
  const actions = changes(terrain.sites, {}, chosen.levels)
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>AquaTwin HK 方案建议 · ${esc(chosen.name)}</title>
<style>body{font:14px/1.7 system-ui,"PingFang SC","Microsoft YaHei",sans-serif;color:#15212a;max-width:760px;margin:40px auto;padding:0 20px}
h1{font-size:24px;line-height:1.3;margin:0 0 4px}h2{font-size:16px;margin:28px 0 6px}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
td,th{padding:6px 8px;text-align:right;border-bottom:1px solid #d5dde2}td:first-child,th:first-child{text-align:left}.mark{background:#eef3f8;font-weight:600}
.warn{border:1px solid #dc3c3d;border-radius:6px;padding:8px 12px;color:#9d2425}.note{color:#53636e}@media print{body{margin:0}h2{break-after:avoid}tr{break-inside:avoid}}</style>
<h1>${esc(chosen.name)}</h1><p class="note">AquaTwin HK 方案建议 · ${esc(when.toLocaleString('zh-CN'))}</p>
${terrain.synthetic ? '<p class="warn"><b>使用合成地形，不是黄大仙实测。</b>数字只用来演示方法，不能用于现场决策。</p>' : '<p class="warn"><b>来水量和排水能力是假设值，没有用实测水深校准。</b>数字用来比较方案的好坏，不是水浸预报。</p>'}
${checked ? '' : '<p class="warn"><b>物理计算还没算完，</b>下面是世界模型的预测，尚未复核。</p>'}
<h2>结论（和「${esc(base.name)}」相比）</h2>
${selected === 0 ? '<p>这是对照方案，没有任何措施。</p>' : `<p><b>变好：</b>${better.length ? better.map((d) => esc(line(d))).join('；') : '没有'}。</p><p><b>变差：</b>${worse.length ? worse.map((d) => esc(line(d))).join('；') : '没有'}。</p>`}
<h2>要做的事</h2>
${actions.length ? table(['措施', '档位'], actions.map((a) => [a.site.name, levelName(a.site, a.to)])) + `<p>${esc(costText(terrain, chosen.levels))}。${readyMin ? `按第 ${readyMin} 分钟才装好计算。` : '按一开始就装好计算。'}</p>` : '<p>无。</p>'}
<h2>${scenario.minutes} 分钟推演对比</h2>
${table(['指标', ...plans.map((p) => p.name)], metricKeys.map((k) => [`${metricInfo[k].label}${metricInfo[k].total ? '' : '（全程最高）'} / ${metricInfo[k].unit}`, ...plans.map((p) => format(k, headline(use(p).metrics, k)))]), selected + 1)}
<h2>两种算法对账：车站累计进水 / m³</h2>
${table(['算法', ...plans.map((p) => p.name)], [['世界模型', ...plans.map((p) => format('stationM3', total(p.world)))], ['物理计算', ...plans.map((p) => (p.physics ? format('stationM3', total(p.physics)) : '未算完'))]], selected + 1)}
${checked ? `<p>${sameOrder(plans.map((p) => total(p.world)), plans.map((p) => total(p.physics!))) ? '两种算法给三个方案的排名一致。' : '<b>两种算法给三个方案的排名不一致，以物理计算为准。</b>'}</p>` : ''}
<h2>降雨条件</h2><p>雨量 ${scenario.rainMmH} mm/h，山坡来水 ${scenario.inflowM3s} m³/s，排水能力 ${scenario.drainMmH} mm/h。各方案的雨和起始积水完全相同，只有措施不同。</p>
<h2>计算依据</h2><p>物理计算：二维浅水方程，${terrain.nx}×${terrain.nz} 网格，每格 ${terrain.cellM} m${checked ? `，水量收支误差不超过 ${(100 * Math.max(...plans.map((p) => p.physics!.balanceError ?? 0))).toExponential(0)}%` : ''}。世界模型：从 ${card.runs} 场物理推演训练的神经网络${card.test.runs ? `，在没见过的 ${card.test.runs} 场上有水处水深误差 ${card.test.wetCm.toFixed(1)} cm` : ''}。未考虑地下管网、挡板漏水和站内水流。</p>
<p class="note">${esc(terrain.source)}</p></html>`
}
