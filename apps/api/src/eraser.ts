import { barrierPoints, distanceToSegment, segments, type Barrier, type Point } from './barrier-geometry.ts'

// Interseção do círculo da borracha com cada segmento do traço.
function cutWall(points: Point[], center: Point, radius: number) {
  const pieces: Point[][] = []
  let current: Point[] = []
  function finish() {
    if (current.length > 1) pieces.push(current)
    current = []
  }
  function append(p: Point) {
    const last = current.at(-1)
    if (!last || Math.hypot(last.x - p.x, last.y - p.y) >= 1) current.push(p)
  }
  for (const { a, b } of segments(points)) {
    const dx = b.x - a.x, dy = b.y - a.y
    const length = Math.hypot(dx, dy)
    const offset = ((center.x - a.x) * dx + (center.y - a.y) * dy) / length
    const distance = ((center.x - a.x) * dy - (center.y - a.y) * dx) / length
    const half = Math.sqrt(Math.max(0, radius * radius - distance * distance))
    const enter = (offset - half) / length, exit = (offset + half) / length
    if (!half || enter >= 1 || exit <= 0) {
      append(a)
      append(b)
      continue
    }
    if (enter > 0) {
      append(a)
      append({ x: a.x + dx * enter, y: a.y + dy * enter })
    }
    finish()
    if (exit < 1) {
      append({ x: a.x + dx * exit, y: a.y + dy * exit })
      append(b)
    }
  }
  finish()
  return pieces
}

export function eraseAt(barriers: Barrier[], center: Point, radius: number, partial: boolean) {
  return barriers.flatMap(barrier => {
    const touches = (points: Point[]) => segments(points).some(edge => distanceToSegment(center, edge) < radius - 1e-6)
    if (!touches(barrier.points) && !(barrier.open && barrier.kind === 'door' && touches(barrierPoints(barrier)))) return [barrier]
    if (!partial || barrier.kind !== 'wall') return []
    return cutWall(barrier.points, center, radius).map(points => ({ ...barrier, ...(barrier.showInterior ? { showInterior: false } : {}), points, id: '' }))
  })
}
