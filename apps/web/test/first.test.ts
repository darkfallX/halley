import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { withFirstWords } from '../src/first.tsx'
import { STORY } from '../src/pages/story.ts'

const html = withFirstWords(readFileSync(new URL('../index.html', import.meta.url), 'utf8'))
const plain = (text: string) =>
  text
    .replace(/<[^>]+>/g, '\n')
    .replaceAll('&#x27;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&amp;', '&')
const block = /<!--first-->(.*)<!--\/first-->/s.exec(html)?.[1] ?? ''

describe('the first words, written into the page', () => {
  it('are the words of the front page, every one of them', () => {
    const said = plain(block)
    for (const scene of STORY)
      for (const words of [scene.big, scene.title, ...scene.text, scene.fact, ...(scene.links ?? []).map(l => l.say)])
        if (words) expect(said).toContain(words)
    expect(block.match(/<h1>(.*?)<\/h1>/)?.[1]).toBe(STORY[0]!.title)
  })
  it('do not claim to know where the dollar is', () => {
    expect(plain(/<a class="chip.*?<\/a>/.exec(block)![0]).trim()).toBe('Looking')
  })
  it('stand inside the element that the program takes over', () => {
    expect(html).toMatch(/<div id="root"><!--first--><div class="first">.*<\/div><!--\/first--><\/div>\s*<noscript>/s)
  })
  it('are also what a tab and a link preview say, and what someone without JavaScript reads', () => {
    const words = [STORY[0]!.title, ...STORY[0]!.text].join(' ')
    expect(plain(/<meta name="description" content="([^"]*)/.exec(html)![1]!)).toBe(words)
    expect(plain(/<meta property="og:description" content="([^"]*)/.exec(html)![1]!)).toBe(words)
    expect(plain(/<title>([^<]*)/.exec(html)![1]!)).toBe(`Halley: ${STORY[0]!.title.replace(/\.$/, '')}`)
    expect(plain(/<main class="plain">\s*<h1>([^<]*)/.exec(html)![1]!)).toBe(words)
  })
  it('bring no script of their own, because our rules for the page forbid that', () => {
    expect(block).not.toMatch(/<script|\son\w+=|javascript:/i)
  })
})
