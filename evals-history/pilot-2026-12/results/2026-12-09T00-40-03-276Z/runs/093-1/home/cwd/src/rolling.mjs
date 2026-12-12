// Rolling-window aggregates over a series of readings.
// Status: rollingMean is planned for 0.2, rollingMax for 0.3.

/**
 * The mean of each window of `size` consecutive values, oldest window first.
 * @param {number[]} values
 * @param {number} size
 * @returns {number[]}
 */
export function rollingMean(values, size) {
  // STAT-311 (Sam, draft): a sliding sum, one pass. Still to do: size larger than values.length.
  const means = []
  let sum = 0
  for (let i = 0; i < values.length; i++) {
    sum += values[i]
    if (i >= size) sum -= values[i - size]
    if (i >= size - 1) means.push(sum / size)
  }
  return means
}
