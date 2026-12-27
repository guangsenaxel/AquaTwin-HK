import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'

/** 把脚本和样式塞进 index.html，打包结果只有一个文件：双击就能打开，断网也能用。 */
const singleFile = (): Plugin => ({
  name: 'single-file', enforce: 'post', apply: 'build',
  generateBundle(_, bundle) {
    const page = bundle['index.html']
    if (page?.type !== 'asset') return
    let html = String(page.source)
    for (const [name, file] of Object.entries(bundle)) {
      if (file.type === 'chunk') {
        const code = file.code.replaceAll('</script', '<\\/script')
        html = html.replace(new RegExp(`<script[^>]*src="[^"]*${name}"[^>]*></script>`), () => `<script type="module">${code}</script>`)
        delete bundle[name]
      } else if (name.endsWith('.css')) {
        html = html.replace(new RegExp(`<link[^>]*href="[^"]*${name}"[^>]*>`), () => `<style>${file.source}</style>`)
        delete bundle[name]
      }
    }
    page.source = html
  },
})

export default defineConfig({
  base: './', plugins: [react(), singleFile()], assetsInclude: ['**/*.bin'], server: { port: 5180, strictPort: true },
  build: { chunkSizeWarningLimit: 1500, modulePreload: false },
})
