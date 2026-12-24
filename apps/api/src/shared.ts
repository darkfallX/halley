/** Everyone who asks within `ms` gets the same answer, and everyone who asks while it is being worked out waits for that one. */
export function shared<T>(ms: number, work: () => Promise<T>): () => Promise<T> {
  let last: { until: number; answer: Promise<T> } | null = null
  return () => {
    if (last && Date.now() < last.until) return last.answer
    const mine = { until: Infinity, answer: work() }
    last = mine
    // The time counts from when the answer is there, however long it took. A failure is never kept.
    mine.answer.then(
      () => (mine.until = Date.now() + ms),
      () => last === mine && (last = null),
    )
    return mine.answer
  }
}
