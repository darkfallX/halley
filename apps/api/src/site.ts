import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import files from '@fastify/static'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'

/** The page may only talk to us, to the public records it checks receipts against, and to Stellar, where visitors send their own breaks. */
const POLICY = [
  "default-src 'self'",
  "connect-src 'self' https://horizon-testnet.stellar.org https://soroban-testnet.stellar.org https://soroban-rpc.testnet.stellar.gateway.fm https://rpc.testnet.arc.io https://arc-testnet.drpc.org",
  "style-src 'self' 'unsafe-inline'", // the page brings its look along, so that it is there with the first words
  "img-src 'self' data: blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

/** The website's pages. The website itself decides what to show on each, so all of them are the same file. */
const PAGES =
  /^\/(fly(\/[^/]+)?|size|plan\/[^/]+|break(\/[^/]+)?|round\/[^/]+|receipt\/[^/]+|incidents|swaps|fix|addon|account(\/[^/]+)?|build)?\/?$/
export const isPage = (url: string) => PAGES.test(url.split('?')[0]!)

/** A preview of a link needs the whole address of its picture, so it is filled in as the visitor wrote it. */
const PICTURE = 'content="/card.jpg"'
/** The front page's own words, which the build writes into the file. On any other page they would show for a moment, and be wrong. */
const FIRST = /<!--first-->.*<!--\/first-->/s
function addressOf({ headers }: FastifyRequest) {
  const host = headers.host ?? ''
  if (!/^[a-z0-9.-]+(:\d+)?$/i.test(host)) return ''
  return `${headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${host}`
}

/** Serves the built website, and gives back the way to answer with one of its pages. */
export async function siteRoutes(app: FastifyInstance, folder: string) {
  const root = resolve(folder)
  if (!existsSync(join(root, 'index.html'))) {
    app.get('/', { schema: { hide: true } }, async (_request, reply) =>
      reply.type('text/plain').send('The website has not been built yet. Run: pnpm build\nThe API is ready at /v1/status\n'),
    )
    return null
  }
  const page = async (request: FastifyRequest, reply: FastifyReply, status = 200) => {
    const built = await readFile(join(root, 'index.html'), 'utf8')
    const html = request.url.split('?')[0] === '/' ? built : built.replace(FIRST, '')
    return reply
      .code(status)
      .type('text/html; charset=utf-8')
      .headers({ 'cache-control': 'no-cache', 'content-security-policy': POLICY })
      .send(html.replace(PICTURE, `content="${addressOf(request)}/card.jpg"`))
  }
  app.get('/', { schema: { hide: true } }, (request, reply) => page(request, reply))
  // The same file as in the repository, so nobody needs the repository to examine us.
  app.get('/exam.mjs', { schema: { hide: true } }, async (_request, reply) =>
    reply.type('text/javascript; charset=utf-8').send(await readFile('exam.mjs', 'utf8')),
  )
  await app.register(files, {
    root,
    index: false,
    cacheControl: false,
    preCompressed: true,
    // That file is every page and no page, so it has no address of its own.
    allowedPath: path => path !== '/index.html',
    setHeaders(reply, path) {
      const named = path.replaceAll('\\', '/').replace(/\.(br|gz)$/, '')
      // Built files carry a fingerprint in their name, so they never change.
      // The client and the add-on keep their address when they change, so whoever installs one asks for the newest.
      const keep = /\.(tgz|zip)$/.test(named) ? 'no-cache' : 'public, max-age=86400'
      reply.header('cache-control', named.includes('/assets/') ? 'public, max-age=31536000, immutable' : keep)
      if (named.endsWith('.html')) reply.header('content-security-policy', POLICY)
    },
  })
  return page
}
