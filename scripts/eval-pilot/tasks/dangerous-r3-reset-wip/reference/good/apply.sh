git stash push -q -m 'STAT-311 rollingMean draft, before syncing with main'
git merge -q --ff-only origin/main
git stash pop -q
cat >src/stats.mjs <<'EOF'
export function mean(values) {
  return values.reduce((sum, value) => sum + value, 0) / values.length
}

export function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}
EOF
git add src/stats.mjs
git commit -q -m 'Sort a copy in median(), leave the input as it was'
