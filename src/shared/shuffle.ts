// Models tend to put the correct option first, so the app shuffles
// multiple-choice options itself and tracks where the answer ends up.

/** Options that only make sense in their position ("All of the above") stay at the end. */
const PINNED = /^(all|none|both|neither) of (the )?(above|these)|^(both|all) (a|b|c|d)\b/i

export function shuffleOptions(options: string[], correctIndex: number): { options: string[]; correctIndex: number } {
  const idx = options.map((_, i) => i)
  const free = idx.filter((i) => !PINNED.test(options[i].trim()))
  const pinned = idx.filter((i) => PINNED.test(options[i].trim()))
  for (let i = free.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[free[i], free[j]] = [free[j], free[i]]
  }
  const order = [...free, ...pinned]
  return { options: order.map((i) => options[i]), correctIndex: order.indexOf(correctIndex) }
}
