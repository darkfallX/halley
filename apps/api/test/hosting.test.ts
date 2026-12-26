import { readFile } from 'node:fs/promises'
import { matchesGlob } from 'node:path'
import { expect, it } from 'vitest'

it('updates the public copy whenever something in the container changes, and for nothing else', async () => {
  const inside = (await readFile('.dockerignore', 'utf8')).split('\n').flatMap(line => (line.startsWith('!') ? [line.slice(1).trim()] : []))
  const { build } = JSON.parse(await readFile('railway.json', 'utf8')) as { build: { watchPatterns: string[] } }
  const watched = (path: string) => build.watchPatterns.some(pattern => matchesGlob(`/${path}`, pattern))
  expect(inside).toContain('apps')
  // A name without a dot is a folder.
  expect(inside.map(name => (name.includes('.') ? name : `${name}/deep/inside.ts`)).filter(path => !watched(path))).toEqual([])
  expect(['Dockerfile', '.dockerignore', 'railway.json'].filter(path => !watched(path))).toEqual([])
  expect(['README.md', 'docs/checks.md', 'contracts/orbit-guard/src/lib.rs'].filter(watched)).toEqual([])
})
