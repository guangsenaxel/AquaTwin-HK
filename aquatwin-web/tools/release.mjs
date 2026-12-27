// 把打包好的单个文件放到仓库的 docs/，在线演示（GitHub Pages）就从那里发布。用法：npm run release
import { copyFileSync, mkdirSync, statSync, writeFileSync } from 'node:fs'

const docs = new URL('../../docs/', import.meta.url), page = new URL('index.html', docs)
mkdirSync(docs, { recursive: true })
copyFileSync(new URL('../dist/index.html', import.meta.url), page)
copyFileSync(new URL('../THIRD_PARTY_NOTICES.md', import.meta.url), new URL('THIRD_PARTY_NOTICES.md', docs))
writeFileSync(new URL('.nojekyll', docs), '')
console.log(`docs/index.html 已更新（${(statSync(page).size / 1e6).toFixed(1)} MB）。提交并合并到 main 后，在线演示会自动更新。`)
