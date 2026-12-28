import { randomUUID } from 'node:crypto'
import { ConflictException } from '@nestjs/common'
import { integer } from './tabletop-rules'

export type MapPing = { id: string; x: number; y: number; color: string }

export class MapPings {
  private readonly scenes = new Map<string, Map<string, MapPing>>()

  list(sceneId: string) {
    return Array.from(this.scenes.get(sceneId)?.values() ?? [])
  }

  send(scene: { id: string; width: number; height: number }, user: { id: string; ruler_color: string },
    input: { sceneId?: unknown; x?: unknown; y?: unknown }) {
    if (input?.sceneId !== scene.id) throw new ConflictException('O cenário mudou antes do ping.')
    const ping = {
      id: randomUUID(), color: user.ruler_color,
      x: integer(input.x, 0, scene.width, 'Posição X'),
      y: integer(input.y, 0, scene.height, 'Posição Y'),
    }
    const active = this.scenes.get(scene.id) ?? new Map<string, MapPing>()
    this.scenes.set(scene.id, active)
    active.set(user.id, ping)
    // Duas rodadas de atualização da mesa, sem gravar os pings no banco.
    setTimeout(() => {
      if (active.get(user.id) !== ping) return
      active.delete(user.id)
      if (!active.size) this.scenes.delete(scene.id)
    }, 4000).unref()
    return ping
  }
}
