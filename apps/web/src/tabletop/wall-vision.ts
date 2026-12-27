import { crossing, distanceToSegment, type Segment, type Point } from '../../../api/src/barrier-geometry'
import type { Sector } from './token-vision'

// Raios dos dois lados de cada extremidade preservam vãos estreitos e quinas.
export function clippedSector(area: Sector, walls: Segment[]): Point[] | undefined {
  if (!walls.length || !area.radius || !area.angle) return
  const nearby = walls.filter(wall => distanceToSegment(area, wall) < area.radius)
  if (!nearby.length) return
  const span = area.angle * Math.PI / 180, start = area.direction - span / 2
  const count = Math.ceil(area.angle / 3)
  const angles = new Set(Array.from({ length: count + 1 }, (_, i) => span * i / count))
  for (const { a, b } of nearby) {
    for (const p of [a, b]) {
      const angle = Math.atan2(p.y - area.y, p.x - area.x) - start
      const offset = (angle + 4 * Math.PI) % (2 * Math.PI)
      if (offset > span) continue
      angles.add(Math.max(0, offset - .00001))
      angles.add(Math.min(span, offset + .00001))
    }
  }
  const points = [...angles].sort((a, b) => a - b).map(offset => {
    const dx = Math.cos(start + offset) * area.radius, dy = Math.sin(start + offset) * area.radius
    const end = { x: area.x + dx, y: area.y + dy }
    let fraction = 1
    for (const edge of nearby) fraction = Math.min(fraction, crossing(area, end, edge))
    return { x: area.x + fraction * dx, y: area.y + fraction * dy }
  })
  if (area.angle < 360) points.unshift({ x: area.x, y: area.y })
  return points
}
