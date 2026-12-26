/**
 * Where a page starts. `before` is the page this visitor comes from, if any, and `y` is how far down they are.
 * Another page starts at its top, or at the part that the link names. The first one was there before this program, so somebody may be reading it already, and stays.
 * Only a jump to a scene can get lost: a browser waits with it, and by then this program has replaced the scene. So we do it, but
 * not for someone who comes back to a page (`arrived` is then "reload" or "back_forward"), whom the browser takes to where they were.
 */
export function startAt(before: string | null, hash: string, y: number, arrived: string | undefined): 'top' | 'scene' | null {
  if (before !== null) return hash ? 'scene' : 'top'
  return hash && y === 0 && arrived === 'navigate' ? 'scene' : null
}
