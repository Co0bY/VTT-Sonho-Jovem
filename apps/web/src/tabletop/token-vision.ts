import { clippedSector } from './wall-vision'
import type { Camera } from './geometry'
import type { Scene } from './types'
import type { Sector, TokenVisibility } from '../../../api/src/token-vision'
export { distancePixels, tokenVisibility, tokenPointVisible, type Sector } from '../../../api/src/token-vision'

const memory = new WeakMap<HTMLCanvasElement, { bits: string; mask: HTMLCanvasElement }>()

function exploredMask(canvas: HTMLCanvasElement, data: NonNullable<Scene['fog']>['explored']) {
  const cached = memory.get(canvas)
  if (cached?.bits === data.bits && cached.mask.width === data.width && cached.mask.height === data.height) return cached.mask
  const mask = document.createElement('canvas')
  mask.width = data.width
  mask.height = data.height
  const context = mask.getContext('2d')!
  const pixels = context.createImageData(data.width, data.height)
  const bytes = atob(data.bits)
  for (let i = 0; i < data.width * data.height; i++) {
    if (bytes.charCodeAt(i >> 3) & (1 << (i & 7))) pixels.data[i * 4 + 3] = 255
  }
  context.putImageData(pixels, 0, 0)
  memory.set(canvas, { bits: data.bits, mask })
  return mask
}

export function drawTokenFog(canvas: HTMLCanvasElement, scene: Scene, camera: Camera, visibility: TokenVisibility,
  buffers: HTMLCanvasElement[], width: number, height: number, master: boolean) {
  const preview = master && visibility.sight.length > 0
  canvas.hidden = !scene.battle_fog && !preview
  if (canvas.hidden || !width || !height) return
  const contexts = [canvas, ...buffers].map(layer => {
    if (layer.width !== width || layer.height !== height) { layer.width = width; layer.height = height }
    const context = layer.getContext('2d')!
    context.globalCompositeOperation = 'source-over'
    context.clearRect(0, 0, width, height)
    return context
  })
  const [fog, bright, dim, cut, visible] = contexts
  if (!fog || !bright || !dim || !cut || !visible) return

  function fill(context: CanvasRenderingContext2D, area: Sector) {
    if (area.radius <= 0 || area.angle <= 0) return
    const x = camera.x + area.x * camera.scale, y = camera.y + area.y * camera.scale
    const halfAngle = area.angle * Math.PI / 360
    context.beginPath()
    const polygon = clippedSector(area, visibility.blockers)
    if (polygon) {
      for (const p of polygon) context.lineTo(camera.x + p.x * camera.scale, camera.y + p.y * camera.scale)
    } else {
      if (area.angle < 360) context.moveTo(x, y)
      context.arc(x, y, area.radius * camera.scale, area.direction - halfAngle, area.direction + halfAngle)
    }
    context.closePath()
    context.fill()
  }

  if (visibility.ambient === 'bright') bright.fillRect(0, 0, width, height)
  if (visibility.ambient === 'dim') dim.fillRect(0, 0, width, height)
  visibility.brightLights.forEach(light => fill(bright, light))
  visibility.dimLights.forEach(light => fill(dim, light))
  dim.globalCompositeOperation = 'destination-out'
  dim.drawImage(buffers[0]!, 0, 0)
  const mapWidth = scene.width * camera.scale, mapHeight = scene.height * camera.scale
  if (scene.battle_fog) {
    fog.fillStyle = master ? 'rgba(0,0,0,.2)' : '#000'
    fog.fillRect(camera.x, camera.y, mapWidth, mapHeight)
    if (!master && scene.fog) {
      const data = scene.fog.explored
      fog.globalCompositeOperation = 'destination-out'
      fog.globalAlpha = .42
      fog.drawImage(exploredMask(canvas, data), camera.x, camera.y,
        data.width * data.step * camera.scale, data.height * data.step * camera.scale)
      fog.globalAlpha = 1
    }
  }
  for (const view of visibility.sight) {
    fill(visible, view.origin)
    if (visibility.ambient === 'dark' && view.dark.radius > 0) {
      cut.globalCompositeOperation = 'source-over'
      cut.clearRect(0, 0, width, height)
      fill(cut, view.dark)
      cut.globalCompositeOperation = 'destination-out'
      cut.drawImage(buffers[0]!, 0, 0)
      cut.drawImage(buffers[1]!, 0, 0)
      visible.drawImage(buffers[2]!, 0, 0)
    }
    for (const [zone, buffer] of [[view.bright, buffers[0]!], [view.dim, buffers[1]!]] as const) {
      cut.globalCompositeOperation = 'source-over'
      cut.clearRect(0, 0, width, height)
      fill(cut, zone)
      cut.globalCompositeOperation = 'source-in'
      cut.drawImage(buffer, 0, 0)
      visible.drawImage(buffers[2]!, 0, 0)
    }
  }
  const mask = buffers[3]!
  if (preview) {
    // O contorno acompanha a união das áreas iluminadas e da visão no escuro.
    visible.globalCompositeOperation = 'source-in'
    visible.fillStyle = '#59ffdf'
    visible.fillRect(0, 0, width, height)
    fog.save()
    fog.beginPath()
    fog.rect(camera.x, camera.y, mapWidth, mapHeight)
    fog.clip()
    fog.shadowColor = '#123e44'
    fog.shadowBlur = 4
    for (const [x, y] of [[-2,0],[2,0],[0,-2],[0,2]] as const) fog.drawImage(mask, x, y)
    fog.restore()
  }
  fog.globalCompositeOperation = 'destination-out'
  fog.drawImage(mask, 0, 0)
  fog.globalCompositeOperation = 'source-over'
}
