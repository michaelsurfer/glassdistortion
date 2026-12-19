import { getReedEdges } from './reedDistribution.js'

/**
 * Draw a 1-based index on each reed along the top of a 2D canvas.
 * Uses the canvas's bitmap size so it lines up with the WebGL output.
 * Set clearCanvas=true only for transparent overlays; never when drawing on top of an image.
 */
export function drawReedNumbers(
  context,
  width,
  height,
  reedCount,
  distribution = 0,
  clearCanvas = false
) {
  const edges = getReedEdges(reedCount, distribution)

  if (clearCanvas) {
    context.clearRect(0, 0, width, height)
  }

  const topPadding = 6

  context.textAlign = 'center'
  context.textBaseline = 'top'
  context.lineJoin = 'round'

  for (let index = 0; index < edges.length - 1; index += 1) {
    const reedStart = edges[index] * width
    const reedEnd = edges[index + 1] * width
    const reedWidth = Math.max(1, reedEnd - reedStart)
    const fontSize = Math.max(8, Math.min(18, reedWidth * 0.5))
    const label = String(index + 1)
    const x = (reedStart + reedEnd) * 0.5
    const y = topPadding

    context.font = `600 ${fontSize}px "DM Sans", sans-serif`
    context.lineWidth = Math.max(2, fontSize * 0.22)
    context.strokeStyle = 'rgba(0, 0, 0, 0.7)'
    context.fillStyle = 'rgba(255, 255, 255, 0.95)'
    context.strokeText(label, x, y)
    context.fillText(label, x, y)
  }
}

/**
 * Copy a WebGL canvas into a new 2D canvas and stamp reed numbers on top.
 */
export function compositeWithReedNumbers(sourceCanvas, reedCount, distribution = 0) {
  const output = document.createElement('canvas')
  output.width = sourceCanvas.width
  output.height = sourceCanvas.height

  const context = output.getContext('2d')
  context.drawImage(sourceCanvas, 0, 0)
  // Do not clear — that would wipe the copied image and leave only numbers.
  drawReedNumbers(
    context,
    output.width,
    output.height,
    reedCount,
    distribution,
    false
  )
  return output
}
