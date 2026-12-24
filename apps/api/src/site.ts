import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import files from '@fastify/static'
import type { FastifyInstance } from 'fastify'

/** The page may only talk to us, and to the public records it checks receipts against. */
const POLICY = [
  "default-src 'self'",
  "connect-src 'self' https://horizon-testnet.stellar.org https://rpc.testnet.arc.io",
  "style-src 'self' 'unsafe-inline'", // the sky moves things by setting their style
  "img-src 'self' data: blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

/** Serves the built website. Any address that is not a file is one of its pages. */
export async function siteRoutes(app: FastifyInstance, folder: string) {
  const root = resolve(folder)
  if (!existsSync(join(root, 'index.html'))) {
    app.get('/', { schema: { hide: true } }, async (_request, reply) => reply.type('text/plain').send('The website has not been built yet. Run: pnpm build\nThe API is ready at /v1/status\n'))
    return false
  }
  await app.register(files, {
    root,
    wildcard: false,
    cacheControl: false,
    setHeaders(reply, path) {
      const named = path.replaceAll('\\', '/')
      // Built files carry a fingerprint in their name, so they never change.
      reply.header('cache-control', named.includes('/assets/') ? 'public, max-age=31536000, immutable' : named.endsWith('.html') ? 'no-cache' : 'public, max-age=86400')
      if (named.endsWith('.html')) reply.header('content-security-policy', POLICY)
      reply.header('x-content-type-options', 'nosniff')
      reply.header('referrer-policy', 'no-referrer')
    },
  })
  return true
}
