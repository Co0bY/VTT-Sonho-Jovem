export type Point = { x: number; y: number }
export type Segment = { a: Point; b: Point; winding?: number }
export type Barrier = {
  id: string
  kind: 'wall' | 'door' | 'window'
  points: Point[]
  showInterior?: boolean
  interactive: boolean
  transparent: boolean
  open: boolean
}

export function barrierPoints(barrier: Barrier) {
  if (barrier.kind !== 'door' || !barrier.open) return barrier.points
  const hinge = barrier.points[0]!
  return barrier.points.map(p => ({ x: hinge.x - (p.y - hinge.y), y: hinge.y + (p.x - hinge.x) }))
}

export function segments(points: Point[]): Segment[] {
  return points.slice(1).map((b, index) => ({ a: points[index]!, b }))
}

export function closedOutline(points: Point[]) {
  return points.length >= 4 && points[0]!.x === points.at(-1)!.x && points[0]!.y === points.at(-1)!.y
}

export function sightBlockers(barriers: Barrier[]) {
  return barriers.filter(b => b.kind === 'wall' || (b.kind === 'door' && !b.transparent))
    .flatMap(b => {
      const edges = segments(barrierPoints(b))
      if (b.kind === 'wall' && b.showInterior && closedOutline(b.points)) {
        const area = edges.reduce((sum, { a, b }) => sum + a.x * b.y - a.y * b.x, 0)
        for (const edge of edges) edge.winding = Math.sign(area)
      }
      return edges
    })
}

export function distanceToSegment(p: Point, { a, b }: Segment) {
  const dx = b.x - a.x, dy = b.y - a.y
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)))
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t)
}

// Fração do trajeto até o cruzamento. Infinito significa que não há interseção.
export function crossing(from: Point, to: Point, { a, b, winding }: Segment) {
  const x = to.x - from.x, y = to.y - from.y, dx = b.x - a.x, dy = b.y - a.y
  const det = x * dy - y * dx
  // Só as arestas de visão recebem orientação. Ignore a entrada, pare na saída.
  if (winding && winding * det < 0) return Infinity
  if (Math.abs(det) < 1e-9) return Infinity
  const u = ((a.x - from.x) * y - (a.y - from.y) * x) / det
  if (u < -1e-8 || u > 1 + 1e-8) return Infinity
  const t = ((a.x - from.x) * dy - (a.y - from.y) * dx) / det
  return t > 1e-8 && t <= 1 + 1e-8 ? t : Infinity
}

export function blocksMove(barriers: Barrier[], from: Point, to: Point, radius: number) {
  const path = { a: from, b: to }
  return barriers.some(barrier => {
    if (barrier.kind === 'window' && barrier.open) return false
    return segments(barrierPoints(barrier)).some(edge => {
      if (crossing(from, to, edge) <= 1) return true
      // Um token já sobreposto pode se afastar da estrutura.
      const limit = Math.min(radius, distanceToSegment(from, edge)) - 1e-6
      return distanceToSegment(to, edge) < limit || distanceToSegment(edge.a, path) < limit ||
        distanceToSegment(edge.b, path) < limit
    })
  })
}

export function inReach(barrier: Barrier, token: Point, cell: number) {
  return segments(barrier.points).some(edge => distanceToSegment(token, edge) <= cell * 1.5)
}
