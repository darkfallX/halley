import type { Theme } from './controls.ts'

export type Picture = 'earth' | 'lights' | 'clouds' | 'moon'
/** What the first view cannot do without. By day, no city is lit. */
export const first = (theme: Theme): Picture[] => (theme === 'dark' ? ['earth', 'clouds', 'lights'] : ['earth', 'clouds'])

/** Fetches a picture and unpacks it away from the page's own thread, so that the page stays quick. The news about the dollar goes first. */
export async function fetchPicture(name: Picture, sharp = false): Promise<ImageBitmap> {
  const answer = await fetch(`/sky/${name}${sharp ? '-sharp' : ''}.webp`, { priority: 'low' })
  if (!answer.ok) throw new Error(`no picture of the ${name}`)
  return createImageBitmap(await answer.blob(), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
}

export type Pictures = Partial<Record<Picture, Promise<ImageBitmap>>>
/** Starts fetching at once. Whoever needs a picture waits for it, and hears if it did not come. */
export function fetchFirst(theme: Theme): Pictures {
  return Object.fromEntries(
    first(theme).map(name => {
      const picture = fetchPicture(name)
      picture.catch(() => {})
      return [name, picture]
    }),
  )
}

type Line = { saveData?: boolean }
/** Four times the detail costs about one megabyte. That is for wide screens on quick computers, and never for someone who asked to save data. */
export const wantsSharp = (width: number, line: Line | undefined, quick: boolean) => width > 820 && !line?.saveData && quick

/**
 * After take-off: the Moon, which the first view did not need, and then sharper pictures if this visitor gets them. A Moon that
 * does not come holds nothing else up, and is asked for once more at the end.
 */
export async function fetchRest(o: {
  have: ReadonlySet<Picture>
  more: (names: Picture[], sharp?: boolean) => Promise<void>
  sharper: () => Promise<boolean>
  pause: () => Promise<unknown>
  missing: (error: unknown) => void
}) {
  const moon = async () => {
    if (!o.have.has('moon')) await o.more(['moon'])
  }
  await moon().catch(o.missing)
  if (await o.sharper()) await o.more([...o.have], true).catch(o.missing)
  if (o.have.has('moon')) return
  await o.pause()
  await moon().catch(o.missing)
}
