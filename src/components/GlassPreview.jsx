import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { Box, IconButton, Tooltip, Typography } from '@mui/material'
import FullscreenOutlinedIcon from '@mui/icons-material/FullscreenOutlined'
import FullscreenExitOutlinedIcon from '@mui/icons-material/FullscreenExitOutlined'
import { GlassRenderer } from '../glass/GlassRenderer.js'
import { drawReedNumbers } from '../glass/reedNumbers.js'

const PREVIEW_MAX_WIDTH = 1100
const LIVE_MAX_EDGE = 960

// Stop every track on a media stream so the camera light turns off.
function stopMediaStream(stream) {
  if (!stream) {
    return
  }
  stream.getTracks().forEach((track) => {
    track.stop()
  })
}

// Wait until the video element has real frame dimensions.
function waitForVideoDimensions(videoElement) {
  if (videoElement.videoWidth > 0 && videoElement.videoHeight > 0) {
    return Promise.resolve()
  }

  return new Promise((resolve, reject) => {
    const timeoutId = window.setTimeout(() => {
      cleanup()
      reject(new Error('Camera started but no video frames arrived.'))
    }, 8000)

    function onReady() {
      if (videoElement.videoWidth > 0 && videoElement.videoHeight > 0) {
        cleanup()
        resolve()
      }
    }

    function cleanup() {
      window.clearTimeout(timeoutId)
      videoElement.removeEventListener('loadedmetadata', onReady)
      videoElement.removeEventListener('loadeddata', onReady)
      videoElement.removeEventListener('playing', onReady)
    }

    videoElement.addEventListener('loadedmetadata', onReady)
    videoElement.addEventListener('loadeddata', onReady)
    videoElement.addEventListener('playing', onReady)
    onReady()
  })
}

// Return the current fullscreen element, including Safari's prefixed API.
function getFullscreenElement() {
  return document.fullscreenElement || document.webkitFullscreenElement || null
}

// Fit preview drawing into the available container.
function getDrawSize(
  sourceWidth,
  sourceHeight,
  containerWidth,
  containerHeight,
  isFullscreen
) {
  if (!sourceWidth || !sourceHeight || !containerWidth) {
    return { width: 1, height: 1 }
  }

  if (isFullscreen) {
    const availableHeight = containerHeight || sourceHeight
    const scale = Math.min(
      containerWidth / sourceWidth,
      availableHeight / sourceHeight
    )
    return {
      width: Math.max(1, Math.round(sourceWidth * scale)),
      height: Math.max(1, Math.round(sourceHeight * scale)),
    }
  }

  const availableWidth = Math.min(containerWidth, PREVIEW_MAX_WIDTH)
  const scale = Math.min(
    1,
    availableWidth / sourceWidth,
    LIVE_MAX_EDGE / Math.max(sourceWidth, sourceHeight)
  )

  return {
    width: Math.max(1, Math.round(sourceWidth * scale)),
    height: Math.max(1, Math.round(sourceHeight * scale)),
  }
}

// Capture the current video frame as a JPEG file.
async function captureFrameAsFile(videoElement, shouldMirror) {
  const width = videoElement.videoWidth
  const height = videoElement.videoHeight

  if (!width || !height) {
    throw new Error('Camera frame is not ready yet.')
  }

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height

  const context = canvas.getContext('2d')
  // Mirror selfie cameras so the saved photo matches the live preview.
  if (shouldMirror) {
    context.translate(width, 0)
    context.scale(-1, 1)
  }
  context.drawImage(videoElement, 0, 0, width, height)

  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (!result) {
          reject(new Error('Could not capture photo.'))
          return
        }
        resolve(result)
      },
      'image/jpeg',
      0.95
    )
  })

  return new File([blob], `camera-${Date.now()}.jpg`, { type: 'image/jpeg' })
}

// Main preview: still images or live camera, both with glass distortion.
const GlassPreview = forwardRef(function GlassPreview(
  {
    imageSource,
    settings,
    cameraActive,
    facingMode,
    onCameraError,
    onCameraReadyChange,
  },
  ref
) {
  const canvasRef = useRef(null)
  const overlayRef = useRef(null)
  const videoRef = useRef(null)
  const containerRef = useRef(null)
  const rendererRef = useRef(null)
  const streamRef = useRef(null)
  const rafRef = useRef(0)
  const animationRafRef = useRef(0)
  const settingsRef = useRef(settings)
  const imageRef = useRef(imageSource)
  const facingModeRef = useRef(facingMode)

  const [cameraReady, setCameraReady] = useState(false)
  const [statusMessage, setStatusMessage] = useState('')
  const [isFullscreen, setIsFullscreen] = useState(false)
  const isFullscreenRef = useRef(false)

  isFullscreenRef.current = isFullscreen

  settingsRef.current = settings
  imageRef.current = imageSource
  facingModeRef.current = facingMode

  // Expose capture to the parent Take photo button.
  useImperativeHandle(ref, () => ({
    async capturePhoto() {
      if (!videoRef.current || !cameraActive) {
        throw new Error('Camera is not active.')
      }
      return captureFrameAsFile(videoRef.current, facingModeRef.current === 'user')
    },
  }))

  // Create the WebGL renderer once the canvas mounts.
  useEffect(() => {
    if (!canvasRef.current) {
      return undefined
    }

    let renderer = null

    try {
      canvasRef.current.style.display = 'block'
      renderer = new GlassRenderer(canvasRef.current)
      rendererRef.current = renderer
    } catch (error) {
      console.error(error)
      rendererRef.current = null
      onCameraError?.(error.message || 'WebGL preview failed.')
    }

    return () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      renderer?.destroy()
      if (rendererRef.current === renderer) {
        rendererRef.current = null
      }
    }
  }, [])

  // Build the settings used for still vs live camera rendering.
  function getRenderSettings() {
    if (cameraActive) {
      return {
        ...settingsRef.current,
        rotate180: false,
        mirrorX: facingModeRef.current === 'user',
      }
    }

    return {
      ...settingsRef.current,
      rotate180: false,
      mirrorX: false,
    }
  }

  // Keep the number overlay matched to the WebGL canvas bitmap size.
  function syncReedNumberOverlay() {
    const webglCanvas = canvasRef.current
    const overlayCanvas = overlayRef.current
    const currentSettings = settingsRef.current

    if (!webglCanvas || !overlayCanvas || !currentSettings) {
      return
    }

    if (webglCanvas.width < 2 || webglCanvas.height < 2) {
      overlayCanvas.width = 1
      overlayCanvas.height = 1
      return
    }

    if (
      overlayCanvas.width !== webglCanvas.width ||
      overlayCanvas.height !== webglCanvas.height
    ) {
      overlayCanvas.width = webglCanvas.width
      overlayCanvas.height = webglCanvas.height
    }

    const context = overlayCanvas.getContext('2d')
    drawReedNumbers(
      context,
      overlayCanvas.width,
      overlayCanvas.height,
      currentSettings.reedCount,
      currentSettings.distribution || 0,
      true
    )
  }

  // Draw a still image into the preview canvas.
  function drawStillPreview() {
    const renderer = rendererRef.current
    const container = containerRef.current
    const image = imageRef.current

    if (!renderer || !image || !container || cameraActive) {
      return
    }

    const size = getDrawSize(
      image.width,
      image.height,
      container.clientWidth,
      container.clientHeight,
      isFullscreenRef.current
    )
    renderer.render(getRenderSettings(), size.width, size.height, false)
    syncReedNumberOverlay()
  }

  // Start / stop the camera when cameraActive or facingMode changes.
  useEffect(() => {
    if (!cameraActive) {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      stopMediaStream(streamRef.current)
      streamRef.current = null
      if (videoRef.current) {
        videoRef.current.srcObject = null
      }
      setCameraReady(false)
      setStatusMessage('')
      onCameraReadyChange?.(false)
      if (imageRef.current) {
        rendererRef.current?.setImage(imageRef.current)
        drawStillPreview()
      }
      return undefined
    }

    let cancelled = false
    let running = false

    async function startCamera() {
      setCameraReady(false)
      onCameraReadyChange?.(false)
      setStatusMessage('Starting camera…')
      stopMediaStream(streamRef.current)
      streamRef.current = null

      if (!navigator.mediaDevices?.getUserMedia) {
        const message = 'Camera access is not supported in this browser.'
        setStatusMessage('')
        onCameraError?.(message)
        return
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: {
            facingMode: { ideal: facingMode },
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
        })

        if (cancelled) {
          stopMediaStream(stream)
          return
        }

        const video = videoRef.current
        const renderer = rendererRef.current
        const container = containerRef.current

        if (!video || !renderer || !container) {
          stopMediaStream(stream)
          throw new Error('Camera preview was not ready.')
        }

        streamRef.current = stream
        video.srcObject = stream
        video.muted = true
        video.playsInline = true
        await video.play()
        await waitForVideoDimensions(video)

        if (cancelled) {
          return
        }

        setCameraReady(true)
        onCameraReadyChange?.(true)
        setStatusMessage('')
        running = true

        function drawLiveFrame() {
          if (!running || cancelled) {
            return
          }

          if (video.readyState >= 2 && video.videoWidth > 0) {
            const uploaded = renderer.updateFrame(video)
            if (uploaded) {
              const size = getDrawSize(
                video.videoWidth,
                video.videoHeight,
                container.clientWidth,
                container.clientHeight,
                isFullscreenRef.current
              )
              renderer.render(getRenderSettings(), size.width, size.height, false)
              syncReedNumberOverlay()
            }
          }

          rafRef.current = requestAnimationFrame(drawLiveFrame)
        }

        rafRef.current = requestAnimationFrame(drawLiveFrame)
      } catch (error) {
        console.error(error)
        setCameraReady(false)
        onCameraReadyChange?.(false)
        setStatusMessage('')
        onCameraError?.(
          error?.message?.includes('frames')
            ? error.message
            : 'Could not open the camera. Allow camera permission and try again.'
        )
      }
    }

    startCamera()

    return () => {
      cancelled = true
      running = false
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current)
        rafRef.current = 0
      }
      stopMediaStream(streamRef.current)
      streamRef.current = null
      if (videoRef.current) {
        videoRef.current.srcObject = null
      }
    }
  }, [cameraActive, facingMode])

  // Upload still texture then redraw whenever the source image changes.
  useEffect(() => {
    if (cameraActive) {
      return undefined
    }

    if (!rendererRef.current || !imageSource) {
      return undefined
    }

    rendererRef.current.setImage(imageSource)
    drawStillPreview()

    const container = containerRef.current
    if (!container) {
      return undefined
    }

    const observer = new ResizeObserver(() => {
      drawStillPreview()
    })
    observer.observe(container)

    return () => observer.disconnect()
  }, [imageSource, cameraActive])

  // When settings change in still mode, redraw. Live mode reads settings each frame.
  useEffect(() => {
    if (!cameraActive) {
      drawStillPreview()
    }
  }, [settings, cameraActive])

  // Animate random growing specular colors on still images.
  useEffect(() => {
    if (cameraActive || !imageSource || !settings.randomSpecular) {
      return undefined
    }

    let running = true

    // Keep redrawing so the highlight color can grow along each reed.
    function animateStillPreview() {
      if (!running) {
        return
      }
      drawStillPreview()
      animationRafRef.current = requestAnimationFrame(animateStillPreview)
    }

    animationRafRef.current = requestAnimationFrame(animateStillPreview)

    return () => {
      running = false
      if (animationRafRef.current) {
        cancelAnimationFrame(animationRafRef.current)
        animationRafRef.current = 0
      }
    }
  }, [cameraActive, imageSource, settings.randomSpecular])

  // Keep React state in sync with the browser fullscreen mode.
  useEffect(() => {
    function handleFullscreenChange() {
      const fullscreenNow = getFullscreenElement() === containerRef.current
      setIsFullscreen(fullscreenNow)
    }

    document.addEventListener('fullscreenchange', handleFullscreenChange)
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange)

    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange)
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange)
    }
  }, [])

  // Redraw after entering or leaving fullscreen so the canvas refits.
  useEffect(() => {
    if (!cameraActive) {
      drawStillPreview()
    }
  }, [isFullscreen, cameraActive])

  // Enter or exit fullscreen for the preview container.
  async function toggleFullscreen() {
    const container = containerRef.current
    if (!container) {
      return
    }

    try {
      if (getFullscreenElement() === container) {
        if (document.exitFullscreen) {
          await document.exitFullscreen()
        } else if (document.webkitExitFullscreen) {
          document.webkitExitFullscreen()
        }
        return
      }

      if (container.requestFullscreen) {
        await container.requestFullscreen()
      } else if (container.webkitRequestFullscreen) {
        container.webkitRequestFullscreen()
      }
    } catch (error) {
      console.error(error)
    }
  }

  const showEmptyState = !imageSource && !cameraActive
  const showCanvas = Boolean(imageSource) || cameraActive

  return (
    <Box
      ref={containerRef}
      sx={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: isFullscreen ? '100vh' : 360,
        width: isFullscreen ? '100vw' : '100%',
        height: isFullscreen ? '100vh' : 'auto',
        borderRadius: isFullscreen ? 0 : 2,
        overflow: 'hidden',
        background:
          'radial-gradient(circle at 30% 20%, rgba(255,255,255,0.08), transparent 45%), linear-gradient(160deg, #1a1714 0%, #0d0c0b 55%, #151210 100%)',
        border: isFullscreen ? 'none' : '1px solid rgba(255,255,255,0.08)',
      }}
    >
      {/* Full-size but invisible: tiny video elements often stop decoding frames. */}
      <video
        ref={videoRef}
        playsInline
        muted
        autoPlay
        style={{
          position: 'absolute',
          inset: 0,
          width: '100%',
          height: '100%',
          objectFit: 'cover',
          opacity: 0,
          pointerEvents: 'none',
        }}
      />

      {showEmptyState && (
        <Typography
          variant="body1"
          color="text.secondary"
          sx={{ padding: 4, textAlign: 'center' }}
        >
          Upload a photo or pick a sample to preview the glass distortion.
        </Typography>
      )}

      {cameraActive && !cameraReady && (
        <Typography
          variant="body1"
          color="text.secondary"
          sx={{ position: 'absolute', zIndex: 2, padding: 4, textAlign: 'center' }}
        >
          {statusMessage || 'Starting camera…'}
        </Typography>
      )}

      {showCanvas && (
        <Tooltip title={isFullscreen ? 'Exit full screen' : 'Full screen'}>
          <IconButton
            onClick={toggleFullscreen}
            sx={{
              position: 'absolute',
              top: 10,
              right: 10,
              zIndex: 3,
              backgroundColor: 'rgba(15,14,12,0.72)',
              color: '#f3ebe2',
              '&:hover': {
                backgroundColor: 'rgba(15,14,12,0.9)',
              },
            }}
          >
            {isFullscreen ? <FullscreenExitOutlinedIcon /> : <FullscreenOutlinedIcon />}
          </IconButton>
        </Tooltip>
      )}

      <Box
        sx={{
          position: 'relative',
          display: showCanvas ? 'block' : 'none',
          width: isFullscreen ? 'auto' : '100%',
          maxWidth: '100%',
          maxHeight: isFullscreen ? '100%' : 'none',
          lineHeight: 0,
          opacity: cameraActive && !cameraReady ? 0.25 : 1,
        }}
      >
        <canvas
          ref={canvasRef}
          style={{
            // Keep display:block so the WebGL context stays valid.
            display: 'block',
            width: isFullscreen ? 'auto' : '100%',
            height: 'auto',
            maxWidth: '100%',
            maxHeight: isFullscreen ? '100vh' : 'none',
          }}
        />
        <canvas
          ref={overlayRef}
          style={{
            position: 'absolute',
            left: 0,
            top: 0,
            width: '100%',
            height: '100%',
            pointerEvents: 'none',
          }}
        />
      </Box>
    </Box>
  )
})

export default GlassPreview
