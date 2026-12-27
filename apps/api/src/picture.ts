import { A_LOSS, type Mirror, gone, waysToEuros } from '@orbit/sdk'

const SENT = '10000000000'
const safe = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
/** Whole base units with 7 decimals, to the cent and never up. */
const euros = (atoms: string) => (Number(BigInt(atoms) / 100_000n) / 100).toFixed(2)

/**
 * What 1,000 dollars lose on their way into euros on the real network, as a picture that a README can show. It says when we looked,
 * because a copy of it may be kept for a while. When we cannot see, it says that, and no number.
 */
export function lossesPicture(mirror: Pick<Mirror, 'latest' | 'routes' | 'current'>): string {
  const ways = mirror.current ? waysToEuros(mirror, SENT) : []
  const worst = ways.filter(w => w.lossBps !== null).at(-1)
  const lost = worst && worst.lossBps! >= A_LOSS
  const title = !worst
    ? 'We cannot see the real network right now, so we will not guess.'
    : lost
      ? `${gone(SENT, worst.lossBps!)} of $1,000, lost on the wrong way.`
      : 'Every way takes $1,000 right now.'
  const lanes = ways.map((w, i) => {
    const [y, whole] = [132 + i * 62, 840]
    const part = w.lossBps === null ? 0 : Math.max(9, Math.round(whole * (1 - w.lossBps / 10_000)))
    const bad = w.lossBps !== null && w.lossBps >= A_LOSS
    const says =
      w.lossBps === null ? (w.refused ? 'refused' : 'cannot tell') : w.lossBps === 0 ? 'nothing lost' : `${gone(SENT, w.lossBps)} lost`
    const arrives = w.arrives === null ? '' : `, ${euros(w.arrives)} euros arrive`
    return `<text x="30" y="${y}"><tspan class="b">${safe(w.name)}</tspan><tspan class="s">${arrives}</tspan></text>
<text x="870" y="${y}" text-anchor="end" class="b${bad ? ' r' : ''}">${says}</text>
<rect x="30" y="${y + 13}" width="${whole}" height="9" rx="4.5" class="${bad ? 'red' : 'line'}"/>
${part ? `<rect x="30" y="${y + 13}" width="${part}" height="9" rx="4.5" class="ink"/>` : ''}`
  })
  const seen = mirror.latest ? `Seen on ${mirror.latest.at.slice(0, 10)} at ${mirror.latest.at.slice(11, 16)} UTC. ` : ''
  const often = lost && worst.hours > 1 ? `The same in ${worst.hours} of the last 24 hours. ` : ''
  const height = 132 + ways.length * 62
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 ${height + 10}" width="900" height="${height + 10}" role="img" aria-label="${safe(title)}">
<style>
text{font:500 17px Nunito,ui-rounded,"Segoe UI",system-ui,sans-serif;fill:#0a0d14}.b{font-weight:800}.s{fill:#566173}
.t{font-size:31px;font-weight:800;letter-spacing:-.6px}.r{fill:#d92a1c}.ink{fill:#0a0d14}.line{fill:#e4e8ee}.red{fill:#d92a1c}.bg{fill:#fff}
@media(prefers-color-scheme:dark){text{fill:#f6f7f9}.s{fill:#a3acba}.r{fill:#ff5b4d}.ink{fill:#f6f7f9}.line{fill:#272b34}.red{fill:#ff5b4d}.bg{fill:#08090c}}
</style>
<rect class="bg" width="900" height="${height + 10}" rx="18"/>
<text x="30" y="50" class="t${lost ? ' r' : ''}">${title}</text>
<text x="30" y="82" class="s">Dollars into euros on the real Stellar network, every way at the same minute.</text>
${lanes.join('\n')}
<text x="30" y="${height - 10}" class="s" style="font-size:15px">${seen}${often}Halley only looks, and sends no real money.</text>
</svg>`
}
