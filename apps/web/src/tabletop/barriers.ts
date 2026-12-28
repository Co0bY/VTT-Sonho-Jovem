import type { Graphics } from 'pixi.js'
import { closedOutline, barrierPoints, distanceToSegment, segments, type Barrier, type Point } from '../../../api/src/barrier-geometry.ts'
export type { Barrier }
export type Brush = 'line' | 'pencil' | keyof typeof shapes | 'edit' | 'eraser'
export type WallOptions = Pick<Barrier, 'kind' | 'interactive' | 'transparent' | 'showInterior'> & { brush: Brush; snap: boolean; partial: boolean }
export type WallAction = { action: 'undo' | 'toggle' | 'remove' | 'edit' | 'create'; id?: string; barrier?: Partial<Barrier>; open?: boolean }
  | { action: 'erase'; path: Point[]; radius: number; partial: boolean }
export const kindNames = { wall: 'Parede', window: 'Janela', door: 'Porta' }
export const brushes = { line: 'Linha', pencil: 'Lápis', edit: 'Editar', eraser: 'Borracha' }

export const shapes = {
  rectangle: ['Retângulo', 'M2 5H22V19H2Z'],
  square: ['Quadrado', 'M3 3H21V21H3Z'],
  circle: ['Círculo', 'M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20'],
  ellipse: ['Elipse', 'M12 5a10 7 0 1 0 0 14a10 7 0 1 0 0-14'],
  triangle: ['Triângulo', 'M12 3L22 21H2Z'],
  diamond: ['Losango', 'M12 2L22 12L12 22L2 12Z'],
  hexagon: ['Hexágono', 'M2 12L7 3H17L22 12L17 21H7Z'],
}

export function shape(brush: Brush, start: Point, end: Point, sampled: Point[]) {
  if (brush === 'circle' || brush === 'square') {
    const dx = end.x - start.x, dy = end.y - start.y
    const side = Math.min(Math.abs(dx), Math.abs(dy))
    end = { x: start.x + Math.sign(dx) * side, y: start.y + Math.sign(dy) * side }
  }
  const x = (start.x + end.x) / 2, y = (start.y + end.y) / 2
  if (brush === 'rectangle' || brush === 'square') return [start, { x: end.x, y: start.y }, end, { x: start.x, y: end.y }, start]
  if (brush === 'triangle') return [{ x, y: start.y }, { x: end.x, y: end.y }, { x: start.x, y: end.y }, { x, y: start.y }]
  if (brush === 'diamond') return [{ x, y: start.y }, { x: end.x, y }, { x, y: end.y }, { x: start.x, y }, { x, y: start.y }]
  if (brush === 'hexagon') {
    const left = (start.x + x) / 2, right = (end.x + x) / 2
    return [{ x: start.x, y }, { x: left, y: start.y }, { x: right, y: start.y }, { x: end.x, y },
      { x: right, y: end.y }, { x: left, y: end.y }, { x: start.x, y }]
  }
  if (brush === 'ellipse' || brush === 'circle') {
    const points = Array.from({ length: 40 }, (_, i) => ({
      x: x + (end.x - x) * Math.cos(i * Math.PI / 20),
      y: y + (end.y - y) * Math.sin(i * Math.PI / 20),
    }))
    return [...points, points[0]!]
  }
  if (brush === 'pencil') return [...sampled, end]
  return [start, end]
}

type Grip = { point: Point; index: number; insert: boolean }

function grips(points: Point[], scale: number): Grip[] {
  const result = points.map((point, index) => ({ point, index, insert: false }))
  if (closedOutline(points)) result.pop()
  segments(points).forEach(({ a, b }, index) => {
    if (Math.hypot(a.x - b.x, a.y - b.y) * scale < 22) return
    result.push({ point: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, index: index + 1, insert: true })
  })
  return result
}

export function connectionPoint(walls: Barrier[], at: Point, scale: number) {
  let nearest: Point | undefined
  let limit = 9
  for (const wall of walls) {
    if (wall.kind !== 'wall') continue
    for (const { point } of grips(wall.points, scale)) {
      const distance = Math.hypot(point.x - at.x, point.y - at.y) * scale
      if (distance <= limit) {
        nearest = point
        limit = distance
      }
    }
  }
  return nearest
}

export function wallGrip(points: Point[], at: Point, scale: number, control: boolean) {
  const distance = (p: Point) => Math.hypot(p.x - at.x, p.y - at.y)
  const nearest = grips(points, scale).filter(g => distance(g.point) * scale <= 7 && (!control || !g.insert))
    .sort((a, b) => distance(a.point) - distance(b.point))[0]
  if (nearest || !control) return nearest
  const edges = segments(points)
  const edge = edges.reduce((best, e) => distanceToSegment(at, e) < distanceToSegment(at, best) ? e : best)
  const { a, b } = edge
  const dx = b.x - a.x, dy = b.y - a.y
  const t = ((at.x - a.x) * dx + (at.y - a.y) * dy) / (dx * dx + dy * dy)
  if (t <= 0 || t >= 1) return
  return { point: { x: a.x + dx * t, y: a.y + dy * t }, index: edges.indexOf(edge) + 1, insert: true }
}

export function stretch(points: Point[], grip: Grip, target: Point) {
  const next = [...points]
  if (grip.insert) next.splice(grip.index, 0, target)
  else {
    next[grip.index] = target
    if (!grip.index && closedOutline(points)) next[next.length - 1] = target
  }
  return next
}

export function hitBarrier(barriers: Barrier[], at: Point, tolerance: number, interactiveOnly = false) {
  return [...barriers].reverse().find(b => {
    if (interactiveOnly && b.kind === 'wall') return false
    const edges = segments(barrierPoints(b))
    if (b.open && b.kind === 'door') edges.push(...segments(b.points))
    return edges.some(edge => distanceToSegment(at, edge) <= tolerance)
  })
}

export function drawBarrier(g: Graphics, b: Barrier, scale: number, selected: boolean, handle: boolean, showPoints = selected) {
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
  if (showPoints && b.kind === 'wall') {
    for (const { point, insert } of grips(points, scale)) {
      g.circle(point.x, point.y, (insert ? 3.5 : 4.5) / scale)
        .fill(insert ? 0x38264b : 0xf5eaff).stroke({ color: insert ? 0xd8afff : 0x593483, width: 1.5 / scale })
    }
  }
  if (handle && b.kind !== 'wall') {
    const edge = segments(b.points)[Math.floor((b.points.length - 1) / 2)]!
    const x = (edge.a.x + edge.b.x) / 2, y = (edge.a.y + edge.b.y) / 2
    g.circle(x,y,8 / scale).fill(0x191423).stroke({ color, width: 1.5 / scale })
    g.moveTo(x - 4 / scale,y).lineTo(x + 4 / scale,y)
    if (!b.open) g.moveTo(x,y - 4 / scale).lineTo(x,y + 4 / scale)
    g.stroke({ width: 2 / scale, color })
  }
}
