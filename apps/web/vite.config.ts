import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, gzip } from 'node:zlib'
import react from '@vitejs/plugin-react'
import { type Plugin, defineConfig } from 'vite'

/** Saves a small copy beside every text file, so that the server never has to squeeze one while a visitor waits. */
function squeeze(): Plugin {
  let folder = ''
  return {
    name: 'squeeze',
    apply: 'build',
    configResolved: config => void (folder = join(config.root, config.build.outDir)),
    async closeBundle() {
      const names = (await readdir(folder, { recursive: true })).filter(name => /\.(js|css|html|svg)$/.test(name))
      await Promise.all(
        names.map(async name => {
          const file = join(folder, name)
          const text = await readFile(file)
          await Promise.all([
            promisify(brotliCompress)(text).then(small => writeFile(`${file}.br`, small)),
            promisify(gzip)(text, { level: 9 }).then(small => writeFile(`${file}.gz`, small)),
          ])
        }),
      )
    },
  }
}

// `pnpm --filter @orbit/web dev` reloads as you edit, and asks a running server for everything else.
export default defineConfig({
  plugins: [react(), squeeze()],
  server: { proxy: { '/v1': process.env.API ?? 'http://127.0.0.1:8787' } },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
})
