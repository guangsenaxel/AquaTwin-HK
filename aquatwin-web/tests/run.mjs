// Node 20 不能直接运行 TypeScript，先用 Vite 自带的 esbuild 打包，再交给 node --test。
import { build } from 'esbuild'
import { readdirSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'

const only = process.argv[2]
const files = readdirSync('tests').filter((f) => f.endsWith('.test.ts') && (!only || f.includes(only)))
const outdir = 'node_modules/.aquatwin-tests'
rmSync(outdir, { recursive: true, force: true })
await build({ entryPoints: files.map((f) => 'tests/' + f), outdir, bundle: true, platform: 'node', format: 'esm', outExtension: { '.js': '.mjs' }, logLevel: 'warning' })
const { status } = spawnSync(process.execPath, ['--test', ...files.map((f) => `${outdir}/${f.replace('.ts', '.mjs')}`)], { stdio: 'inherit' })
process.exit(status ?? 1)
