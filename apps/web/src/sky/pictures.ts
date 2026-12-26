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
/** Four times the detail costs about one megabyte. That is for wide screens, and never for someone who asked to save data. */
export const wantsSharp = (width: number, line: Line | undefined) => width > 820 && !line?.saveData
