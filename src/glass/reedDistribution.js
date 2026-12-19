const MAX_REED_COUNT = 80
const NORMAL_SIGMA = 0.2

// Gaussian bell used to make center reeds wider than edge reeds.
function gaussianPdf(position, sigma) {
  const exponent = -0.5 * ((position - 0.5) / sigma) ** 2
  return Math.exp(exponent)
}

// Build normalized reed widths that morph from uniform to normal.
export function getReedWidths(reedCount, distribution) {
  const count = Math.max(1, Math.min(MAX_REED_COUNT, Math.round(reedCount)))
  const mixAmount = Math.max(0, Math.min(1, distribution || 0))
  const uniformWidth = 1 / count
  const gaussianWeights = []
  let gaussianSum = 0

  for (let index = 0; index < count; index += 1) {
    const center = (index + 0.5) / count
    const weight = gaussianPdf(center, NORMAL_SIGMA)
    gaussianWeights.push(weight)
    gaussianSum += weight
  }

  const widths = []
  for (let index = 0; index < count; index += 1) {
    const normalWidth = gaussianWeights[index] / Math.max(gaussianSum, 0.0001)
    widths.push(uniformWidth * (1 - mixAmount) + normalWidth * mixAmount)
  }

  return widths
}

// Convert reed widths into left-edge positions, including a final 1.0 edge.
export function getReedEdges(reedCount, distribution) {
  const widths = getReedWidths(reedCount, distribution)
  const edges = [0]
  let cursor = 0

  for (let index = 0; index < widths.length; index += 1) {
    cursor += widths[index]
    edges.push(cursor)
  }

  edges[edges.length - 1] = 1
  return edges
}
