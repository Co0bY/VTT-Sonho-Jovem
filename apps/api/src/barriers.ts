import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { closedOutline, barrierPoints, inReach, segments, type Point, type Barrier } from './barrier-geometry'
import type { SceneRow } from './scenes'
import { eraseAt } from './eraser'

export type BarrierUndo = {
  id: string
  removed: { index: number; barrier: Barrier }[]
  added: string[]
}

function undoChange(current: Barrier[], entry: BarrierUndo) {
  const added = new Set(entry.added)
  const restored = current.filter(b => !added.has(b.id))
  for (const { index, barrier } of entry.removed) {
    // A abertura pode ter sido acionada por um jogador depois da edição.
    const live = current.find(b => b.id === barrier.id && b.kind === barrier.kind)
    restored.splice(index, 0, { ...barrier, open: live?.open ?? barrier.open })
  }
  return restored
}

function validated(input: Partial<Barrier>, scene: SceneRow, id: string, open: boolean): Barrier {
  const { kind, points, interactive, transparent } = input
  if ((kind !== 'wall' && kind !== 'door' && kind !== 'window') ||
    typeof interactive !== 'boolean' || typeof transparent !== 'boolean' ||
    !Array.isArray(points) || points.length < 2 || points.length > 257 ||
    points.some(p => !Number.isFinite(p?.x) || !Number.isFinite(p?.y) || p.x < 0 || p.y < 0 ||
      p.x > scene.width || p.y > scene.height) ||
    segments(points).some(({ a, b }) => Math.hypot(a.x - b.x, a.y - b.y) < 1)) {
    throw new BadRequestException('Confira o tipo e os pontos da estrutura dentro do mapa.')
  }
  return { id, kind, ...(kind === 'wall' && input.showInterior === true && closedOutline(points) ? { showInterior: true } : {}),
    points: points.map(({ x, y }) => ({ x, y })), interactive: kind !== 'wall' && interactive,
    transparent: kind === 'door' && transparent, open: kind !== 'wall' && open }
}

export async function changeBarrier(pool: Pool, scene: SceneRow, master: boolean, userId: string,
  body: { path?: Point[]; radius?: number; partial?: boolean; action?: string; id?: string; sceneId?: string; barrier?: Partial<Barrier>; open?: boolean }) {
  if (body?.sceneId !== scene.id) throw new ConflictException('O cenário ativo mudou.')
  let barriers = [...scene.barriers]
  const history = [...scene.barrier_undo]
  const index = barriers.findIndex(b => b.id === body.id)
  const existing = barriers[index]
  if (body.action !== 'toggle' && !master) throw new ForbiddenException('Somente o mestre pode editar estruturas.')
  if (body.action === 'undo') {
    const last = history.pop()
    if (!last || last.id !== body.id) throw new ConflictException('O histórico mudou. Atualize a mesa e tente novamente.')
    barriers = undoChange(barriers, last)
  } else if (body.action === 'erase') {
    const { path, radius, partial } = body
    if (!Array.isArray(path) || !path.length || path.length > 512 || typeof partial !== 'boolean'
      || typeof radius !== 'number' || !Number.isFinite(radius) || radius < 1 || radius > 512
      || path.some(p => !Number.isFinite(p?.x) || !Number.isFinite(p?.y))) {
      throw new BadRequestException('Traço de borracha inválido.')
    }
    for (const point of path) barriers = eraseAt(barriers, point, radius, partial)
    for (const barrier of barriers) if (!barrier.id) barrier.id = randomUUID()
  } else if (body.action === 'create') {
    barriers.push(validated(body.barrier ?? {}, scene, randomUUID(), false))
  } else {
    if (!existing) throw new NotFoundException('Estrutura não encontrada neste cenário.')
    if (body.action === 'remove') barriers.splice(index, 1)
    else if (body.action === 'edit') {
      barriers[index] = validated(body.barrier ?? {}, scene, existing.id, existing.open && body.barrier?.kind === existing.kind)
    } else if (body.action === 'toggle' && existing.kind !== 'wall') {
      if (body.open !== existing.open) throw new ConflictException('A abertura já mudou de estado.')
      if (!master) {
        if (!existing.interactive) throw new ForbiddenException('O mestre não permitiu esta interação.')
        const { rows } = await pool.query("SELECT x,y FROM tabletop_tokens WHERE scene_id=$1 AND owner_id=$2 AND layer='geral'", [scene.id, userId])
        if (!rows.some(t => inReach(existing, t, scene.cell_size))) throw new ForbiddenException('Aproxime seu token da abertura.')
      }
      barriers[index] = { ...existing, open: !existing.open }
    } else throw new BadRequestException('Ação de estrutura inválida.')
  }
  if (body.action !== 'undo' && body.action !== 'toggle') {
    const kept = new Set(barriers)
    const previous = new Set(scene.barriers)
    const removed = scene.barriers.flatMap((barrier, index) => kept.has(barrier) ? [] : [{ index, barrier }])
    const added = barriers.filter(b => !previous.has(b)).map(b => b.id)
    if (!added.length && !removed.length) return { ok: true }
    history.push({ id: randomUUID(), removed, added })
    if (history.length > 30) history.shift()
  }
  if (barriers.reduce((sum, b) => sum + b.points.length - 1, 0) > 1024) {
    throw new BadRequestException('O cenário atingiu o limite de 1024 segmentos.')
  }
  if (body.action === 'undo' && barriers.some(b => b.points.some(p => p.x > scene.width || p.y > scene.height))) {
    throw new BadRequestException('Amplie o mapa para restaurar a estrutura nos limites anteriores.')
  }
  if (barriers.some(b => barrierPoints(b).some(p => p.x < 0 || p.y < 0 || p.x > scene.width || p.y > scene.height))) {
    throw new BadRequestException('O giro da porta sairia do mapa. Inverta o desenho da porta.')
  }
  const result = await pool.query(`UPDATE tabletop_scenes SET barriers=$1::jsonb, barrier_undo=$7::jsonb
    WHERE id=$2 AND campaign_id=$3 AND barriers=$4::jsonb AND width=$5 AND height=$6 AND (barrier_undo->-1->>'id') IS NOT DISTINCT FROM $8::text`,
    [JSON.stringify(barriers), scene.id, scene.campaign_id, JSON.stringify(scene.barriers), scene.width, scene.height,
      JSON.stringify(history), scene.barrier_undo.at(-1)?.id ?? null])
  if (!result.rowCount) throw new ConflictException('O mapa foi alterado. Tente novamente.')
  return { ok: true }
}
