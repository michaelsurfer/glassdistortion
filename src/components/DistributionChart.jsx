import { useEffect, useRef } from 'react'
import { Box, Slider, Typography } from '@mui/material'
import { getReedWidths } from '../glass/reedDistribution.js'

// Draw a bar chart of current reed widths.
function drawDistributionChart(canvas, reedCount, distribution) {
  const context = canvas.getContext('2d')
  const width = canvas.width
  const height = canvas.height
  const widths = getReedWidths(reedCount, distribution)
  const maxWidth = Math.max(...widths, 0.0001)

  context.clearRect(0, 0, width, height)
  context.fillStyle = 'rgba(255,255,255,0.04)'
  context.fillRect(0, 0, width, height)

  const gap = 1
  const barSlot = width / widths.length

  for (let index = 0; index < widths.length; index += 1) {
    const barHeight = (widths[index] / maxWidth) * (height - 10)
    const x = index * barSlot + gap
    const y = height - barHeight - 4
    const barWidth = Math.max(1, barSlot - gap * 2)

    context.fillStyle = 'rgba(196, 149, 106, 0.9)'
    context.fillRect(x, y, barWidth, barHeight)
  }
}

// Interactive chart: drag left/right to morph reed widths from uniform to normal.
function DistributionChart({ reedCount, distribution, onChange }) {
  const canvasRef = useRef(null)
  const draggingRef = useRef(false)

  // Redraw the chart whenever reed count or distribution changes.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }

    const pixelRatio = window.devicePixelRatio || 1
    const cssWidth = canvas.clientWidth || 260
    const cssHeight = 88
    canvas.width = Math.round(cssWidth * pixelRatio)
    canvas.height = Math.round(cssHeight * pixelRatio)
    drawDistributionChart(canvas, reedCount, distribution)
  }, [reedCount, distribution])

  // Convert a pointer x position into a 0..1 distribution mix.
  function updateFromPointer(event) {
    const canvas = canvasRef.current
    if (!canvas) {
      return
    }

    const bounds = canvas.getBoundingClientRect()
    const nextValue = (event.clientX - bounds.left) / Math.max(bounds.width, 1)
    onChange(Math.max(0, Math.min(1, nextValue)))
  }

  const mixLabel =
    distribution <= 0.02
      ? 'Uniform'
      : distribution >= 0.98
        ? 'Normal'
        : `${Math.round(distribution * 100)}% normal`

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', gap: 1 }}>
        <Typography variant="body2" sx={{ fontWeight: 500 }}>
          Reed width distribution
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {mixLabel}
        </Typography>
      </Box>

      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: 0.75,
        }}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={(event) => {
            draggingRef.current = true
            event.currentTarget.setPointerCapture(event.pointerId)
            updateFromPointer(event)
          }}
          onPointerMove={(event) => {
            if (draggingRef.current) {
              updateFromPointer(event)
            }
          }}
          onPointerUp={() => {
            draggingRef.current = false
          }}
          onPointerCancel={() => {
            draggingRef.current = false
          }}
          style={{
            width: '100%',
            height: 88,
            borderRadius: 8,
            cursor: 'ew-resize',
            border: '1px solid rgba(255,255,255,0.08)',
            touchAction: 'none',
          }}
        />
        <Box
          sx={{
            display: 'flex',
            justifyContent: 'space-between',
          }}
        >
          <Typography variant="caption" color="text.secondary">
            Uniform
          </Typography>
          <Typography variant="caption" color="text.secondary">
            Normal
          </Typography>
        </Box>
      </Box>

      <Slider
        size="small"
        min={0}
        max={1}
        step={0.01}
        value={distribution}
        onChange={(_event, nextValue) => onChange(nextValue)}
      />
    </Box>
  )
}

export default DistributionChart
