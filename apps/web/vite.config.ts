import { readFile, readdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { brotliCompress, gzip } from 'node:zlib'
import react from '@vitejs/plugin-react'
import { type Plugin, defineConfig, runnerImport } from 'vite'

/** Saves a small copy beside every text file, so that the server never has to squeeze one while a visitor waits. */
function squeeze(): Plugin {
  let folder = ''
  return {
    name: 'squeeze',
    apply: 'build',
    configResolved: config => void (folder = resolve(config.root, config.build.outDir)),
    async closeBundle() {
      const names = (await readdir(folder, { recursive: true })).filter(name => /\.(js|css|html|svg)$/.test(name))
      await Promise.all(
        names.map(async name => {
          const file = resolve(folder, name)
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

/** Puts the first words, and the look of them, into the page itself, so that both are there with the first answer. */
function firstWords(): Plugin {
  let root = ''
  return {
    name: 'first-words',
    apply: 'build',
    configResolved: config => void (root = config.root),
    transformIndexHtml: {
      order: 'post',
      async handler(html, { bundle }) {
        const { module } = await runnerImport<typeof import('./src/first.tsx')>('./src/first.tsx', { root, configFile: false })
        const files = Object.values(bundle ?? {})
        const look = (_link: string, name: string) => {
          const sheet = files.find(file => file.fileName === name)
          if (sheet?.type !== 'asset') throw new Error(`the page asks for ${name}, which was not built`)
          return `<style>${sheet.source}</style>`
        }
        // The page starts the program only after its first picture. It can be on its way before that.
        const start = files.find(file => file.type === 'chunk' && file.name === 'start')
        if (!start) throw new Error('the program was not built as src/start.tsx')
        const needed = new Set([start.fileName])
        for (const name of needed) {
          const file = bundle?.[name]
          if (file?.type === 'chunk') for (const more of file.imports) needed.add(more)
        }
        const links = [...needed].filter(name => !html.includes(name)).map(name => `<link rel="modulepreload" crossorigin href="/${name}">`)
        // Its largest words are the first thing to see, so their letters come with the page as well.
        const letters = files.filter(file => /nunito-latin-(500|800)-normal.*\.woff2$/.test(file.fileName))
        links.push(...letters.map(file => `<link rel="preload" as="font" type="font/woff2" crossorigin href="/${file.fileName}">`))
        const early = `${links.join('\n    ')}\n    </head>`
        return module
          .withFirstWords(html)
          .replace('</head>', () => early)
          .replace(/<link rel="stylesheet"[^>]* href="\/([^"]+)">/g, look)
      },
    },
  }
}

// `pnpm --filter @orbit/web dev` reloads as you edit, and asks a running server for everything else.
export default defineConfig({
  plugins: [react(), firstWords(), squeeze()],
  server: { proxy: { '/v1': process.env.API ?? 'http://127.0.0.1:8787' } },
  build: { target: 'es2022' },
})
