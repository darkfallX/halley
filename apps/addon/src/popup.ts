import type { Kept } from './names.ts'

const at = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const kept = (): Promise<Kept> => chrome.storage.local.get(['off', 'checked', 'raised'])

async function show() {
  const { off, checked = 0, raised = 0 } = await kept()
  at('state').textContent = off ? 'Off' : 'On'
  at('flip').textContent = off ? 'Switch it on' : 'Switch it off'
  const swaps = `${checked} ${checked === 1 ? 'swap' : 'swaps'} checked, ${raised} raised.`
  at('count').textContent = off ? 'Your swaps stay as the site writes them.' : checked ? swaps : 'Waiting for your first swap.'
}
at('flip').onclick = async () => chrome.storage.local.set({ off: !(await kept()).off })
at<HTMLAnchorElement>('more').href = `${SERVER}/addon`
chrome.storage.onChanged.addListener(() => void show())
void show()
