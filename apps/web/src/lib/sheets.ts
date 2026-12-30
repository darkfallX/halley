/** The sheets of the front page's pile, in their order, each with its ground. Every other page lies on the ground of its sheet. */
export const SHEETS = [
  { id: 'get', name: 'Get it', ground: 'inky', pages: ['addon', 'fix'] },
  { id: 'check', name: 'Check', ground: 'ice', pages: ['account', 'swaps', 'size'] },
  { id: 'proof', name: 'Proof', ground: 'mist', pages: ['incidents', 'receipt'] },
  { id: 'break', name: 'Break it in secret', ground: 'blush', pages: ['break', 'round'] },
  { id: 'build', name: 'Build', ground: 'inky', pages: ['build', 'fly', 'plan'] },
] as const
export type Sheet = (typeof SHEETS)[number]
/** What the bar has room for on a phone. */
export const IN_BAR: readonly Sheet['id'][] = ['get', 'check', 'proof', 'build']

/** Which sheet a page belongs to. A page that does not exist belongs to none. */
export const sheetOf = (pathname: string): Sheet | undefined => {
  const page = pathname.split('/')[1]
  return SHEETS.find(s => (s.pages as readonly string[]).includes(page ?? ''))
}
