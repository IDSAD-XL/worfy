// Tokens in short, as every screen writes them (worfy-polish ticket 534): one place chooses the unit, after the number
// is rounded, so no screen reads `1000K` where the next one reads `1.0M`.

/** `850`, `12K`, `4.2M`. */
export function tokensShort(tokens: number): string {
  if (Math.round(tokens) < 1000) return String(Math.round(tokens))
  const thousands = Math.round(tokens / 1000)
  return thousands < 1000 ? `${thousands}K` : `${(tokens / 1_000_000).toFixed(1)}M`
}

/** The same to a tenth of a thousand, for numbers read next to one another: `850`, `84.2K`, `200K`, `1M`, `1.2M`. */
export function tokensFine(tokens: number): string {
  if (Math.round(tokens) < 1000) return String(Math.round(tokens))
  const thousands = Number((tokens / 1000).toFixed(1))
  return thousands < 1000 ? `${thousands}K` : `${Number((tokens / 1_000_000).toFixed(1))}M`
}
