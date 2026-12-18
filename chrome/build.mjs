// 打包到 dist/：在 chrome://extensions 打开开发者模式，选择“加载已解压的扩展程序”指向它
import { context } from 'esbuild'
import { cp, readFile, rm, writeFile } from 'node:fs/promises'

const { version } = JSON.parse(await readFile('package.json', 'utf8'))

await rm('dist', { recursive: true, force: true })
await cp('static', 'dist', { recursive: true })
const manifest = JSON.parse(await readFile('static/manifest.json', 'utf8'))
await writeFile('dist/manifest.json', JSON.stringify({ ...manifest, version }, null, 2))

const ctx = await context({
  entryPoints: {
    background: 'src/background/index.ts',
    content: 'src/content/index.ts',
    sidepanel: 'src/sidepanel/index.ts',
  },
  bundle: true,
  // 内容脚本不能是 ES 模块，统一打包成 iife
  format: 'iife',
  target: 'chrome123',
  charset: 'utf8',
  outdir: 'dist',
  logLevel: 'info',
})
if (process.argv.includes('--watch')) {
  await ctx.watch()
} else {
  await ctx.rebuild()
  await ctx.dispose()
}
