/** Fetches the price. A site's own rules may forbid its page to ask us, so the add-on asks. Nothing about the user or the payment goes along. */
chrome.runtime.onMessage.addListener((message, _from, answer) => {
  if (message !== 'price') return false
  fetch(`${SERVER}/v1/price`, { credentials: 'omit', signal: AbortSignal.timeout(10_000) })
    .then(async got => answer(got.ok ? await got.json() : null))
    .catch(() => answer(null))
  return true
})
