import { Graphics } from 'pixi.js'
import { barrierPoints, distanceToSegment, segments, type Barrier, type Point } from '../../../api/src/barrier-geometry'
export type { Barrier }
export type Brush = 'line' | 'pencil' | 'rectangle' | 'ellipse' | 'triangle' | 'edit' | 'eraser'
export type WallOptions = Pick<Barrier, 'kind' | 'interactive' | 'transparent'> & { brush: Brush; snap: boolean; partial: boolean }
export type WallAction = { action: 'undo' | 'toggle' | 'remove' | 'edit' | 'create'; id?: string; barrier?: Partial<Barrier>; open?: boolean }
  | { action: 'erase'; path: Point[]; radius: number; partial: boolean }
export const kindNames = { wall: 'Parede', window: 'Janela', door: 'Porta' }
export const brushes = { line: 'Linha', pencil: 'Lápis', rectangle: 'Retângulo', ellipse: 'Elipse', triangle: 'Triângulo', edit: 'Editar', eraser: 'Borracha' }

export function shape(brush: Brush, start: Point, end: Point, sampled: Point[]) {
  const x = (start.x + end.x) / 2, y = (start.y + end.y) / 2
  if (brush === 'rectangle') return [start, { x: end.x, y: start.y }, end, { x: start.x, y: end.y }, start]
  if (brush === 'triangle') return [{ x, y: start.y }, { x: end.x, y: end.y }, { x: start.x, y: end.y }, { x, y: start.y }]
  if (brush === 'ellipse') {
    const points = Array.from({ length: 40 }, (_, i) => ({
      x: x + (end.x - x) * Math.cos(i * Math.PI / 20),
      y: y + (end.y - y) * Math.sin(i * Math.PI / 20),
    }))
    return [...points, points[0]!]
  }
  if (brush === 'pencil') return [...sampled, end]
  return [start, end]
}

export function hitBarrier(barriers: Barrier[], at: Point, tolerance: number, interactiveOnly = false) {
  return [...barriers].reverse().find(b => {
    if (interactiveOnly && b.kind === 'wall') return false
    const edges = segments(barrierPoints(b))
    if (b.open && b.kind === 'door') edges.push(...segments(b.points))
    return edges.some(edge => distanceToSegment(at, edge) <= tolerance)
  })
}

export function drawBarrier(g: Graphics, b: Barrier, scale: number, selected: boolean, handle: boolean) {
  const points = barrierPoints(b)
  const color = selected ? 0xffffff : { wall: 0xb3a5c7, door: 0xf1b566, window: 0x6ae3f3 }[b.kind]
  const width = Math.max(3 / scale, 4)
  const path = (vertices: Point[]) => {
    g.moveTo(vertices[0]!.x, vertices[0]!.y)
    for (const p of vertices.slice(1)) g.lineTo(p.x, p.y)
    return g
  }
  if (points.length < 2) return
  if (b.open) path(b.points).stroke({ width: 2 / scale, color, alpha: .4 })
  if (!(b.kind === 'window' && b.open)) {
    path(points).stroke({ width: width + 2 / scale, color: 0x17121d, join: 'round' })
    path(points).stroke({ width, color, join: 'round' })
    if (b.kind === 'window' || b.transparent) path(points).stroke({ width: width / 3, color: 0x235269 })
  }
  if (b.kind === 'door') g.circle(points[0]!.x, points[0]!.y, width).fill(0x322436).stroke({ color, width: 1.5 / scale })
  if (selected) for (const p of [points[0]!, points.at(-1)!]) g.circle(p.x,p.y,4 / scale).fill(color)
  if (handle && b.kind !== 'wall') {
    const edge = segments(b.points)[Math.floor((b.points.length - 1) / 2)]!
    const x = (edge.a.x + edge.b.x) / 2, y = (edge.a.y + edge.b.y) / 2
    g.circle(x,y,8 / scale).fill(0x191423).stroke({ color, width: 1.5 / scale })
    g.moveTo(x - 4 / scale,y).lineTo(x + 4 / scale,y)
    if (!b.open) g.moveTo(x,y - 4 / scale).lineTo(x,y + 4 / scale)
    g.stroke({ width: 2 / scale, color })
  }
}
