import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import type { Pool } from 'pg'
import { barrierPoints, inReach, segments, type Barrier } from './barrier-geometry'
import type { SceneRow } from './scenes'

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
  return { id, kind, points: points.map(({ x, y }) => ({ x, y })), interactive: kind !== 'wall' && interactive,
    transparent: kind === 'door' && transparent, open: kind !== 'wall' && open }
}

export async function changeBarrier(pool: Pool, scene: SceneRow, master: boolean, userId: string,
  body: { action?: string; id?: string; sceneId?: string; barrier?: Partial<Barrier>; open?: boolean }) {
  if (body?.sceneId !== scene.id) throw new ConflictException('O cenário ativo mudou.')
  const barriers = [...scene.barriers]
  const index = barriers.findIndex(b => b.id === body.id)
  const existing = barriers[index]
  if (body.action !== 'toggle' && !master) throw new ForbiddenException('Somente o mestre pode editar estruturas.')
  if (body.action === 'create') {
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
  if (barriers.reduce((sum, b) => sum + b.points.length - 1, 0) > 1024) {
    throw new BadRequestException('O cenário atingiu o limite de 1024 segmentos.')
  }
  if (barriers.some(b => barrierPoints(b).some(p => p.x < 0 || p.y < 0 || p.x > scene.width || p.y > scene.height))) {
    throw new BadRequestException('O giro da porta sairia do mapa. Inverta o desenho da porta.')
  }
  const result = await pool.query(`UPDATE tabletop_scenes SET barriers=$1::jsonb
    WHERE id=$2 AND campaign_id=$3 AND barriers=$4::jsonb AND width=$5 AND height=$6`,
    [JSON.stringify(barriers), scene.id, scene.campaign_id, JSON.stringify(scene.barriers), scene.width, scene.height])
  if (!result.rowCount) throw new ConflictException('O mapa foi alterado. Tente novamente.')
  return { ok: true }
}
