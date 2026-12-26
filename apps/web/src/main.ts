import '@fontsource/nunito/latin-500.css'
import '@fontsource/nunito/latin-700.css'
import '@fontsource/nunito/latin-800.css'
import './style.css'

// A tap on the button before the program is here. It answers at once, and `Start` goes on from there.
addEventListener('click', event => {
  const button = (event.target as Element).closest<HTMLButtonElement>('.first .ring button')
  if (!button) return
  document.documentElement.dataset.tapped = 'yes'
  button.disabled = true
  button.textContent = 'Taking a copy'
})

// The first words are in the page already. Let the browser draw them before the program takes the whole of a slow phone.
let started = false
const start = () => {
  if (!started) void import('./start.tsx')
  started = true
}
// "paint" is reported once the picture is really on the screen. A tab in the background draws none, and an old browser says nothing.
new PerformanceObserver(start).observe({ type: 'paint', buffered: true })
setTimeout(start, document.hidden ? 0 : 1_500)
