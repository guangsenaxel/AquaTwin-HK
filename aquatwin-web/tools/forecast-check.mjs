// 用法：npm run check-forecast -- tools/example/forecast.json
import { readFileSync } from 'node:fs'
import { build } from 'esbuild'
const file = process.argv[2]
if (!file) { console.error('要给一个 JSON 文件，格式见 tools/example/forecast.json'); process.exit(1) }
const out = await build({ entryPoints: [new URL('../src/lib/forecastCheck.ts', import.meta.url).pathname.replaceAll('%20', ' ')], bundle: true, format: 'esm', write: false })
const { checkForecast } = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'))
try {
  const { place, source, results } = checkForecast(JSON.parse(readFileSync(file, 'utf8')))
  console.log(`${place}（${source}）`)
  const cm = (v) => (v === null ? '缺' : (100 * v).toFixed(1))
  console.table(results.map((r) => ({ 提前分钟: r.leadMinutes, 对上的次数: r.pairs, 缺测: r.missing, '平均误差 cm': cm(r.maeM), 'RMSE cm': cm(r.rmseM), '偏差 cm': cm(r.biasM), '水位不变的误差 cm': cm(r.persistenceMaeM), 比不变好: r.beatsPersistence === null ? '无法判断' : r.beatsPersistence ? '是' : '否' })))
} catch (e) { console.error(e.message); process.exit(1) }
