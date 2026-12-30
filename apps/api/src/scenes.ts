import { BadRequestException, Injectable, NotFoundException, ConflictException } from '@nestjs/common'
import type { PoolClient } from 'pg'
import { randomUUID } from 'node:crypto'
import type { BarrierUndo } from './barriers'
import type { Barrier } from './barrier-geometry'
import type { AmbientLight } from './token-vision'
import { Database } from './database'
import { integer } from './tabletop-rules'
import { sceneSize, sceneError } from './scene-dimensions'
const floorNumber = (value: unknown) => integer(value, 1, 2_147_483_647, 'Andar') // PostgreSQL integer
type Connection = Pick<PoolClient, 'query'>
export const UNITS = ['mm','cm','m','km','in','ft','yd','mi']
export function ambientLight(value: unknown): AmbientLight | undefined {
  if (value === undefined || value === 'bright' || value === 'dim' || value === 'dark') return value
  throw new BadRequestException('Escolha luz plena, luz baixa ou escuridão.')
}
export type SceneRow = { floor_parent:string|null; floor_number:number; barrier_undo:BarrierUndo[]; barriers:Barrier[]; ambient_light:AmbientLight; battle_fog:boolean; folder_id:string|null; width:number;height:number;id: string; campaign_id: string; name: string; cell_size: number; grid_type:'square'|'hex'|'none'; grid_visible: boolean; grid_color:string; grid_opacity:number; snap: boolean; distance_per_cell: number; distance_unit: string; background_file: string | null; background_transform: {x:number;y:number;width:number;height:number;rotation?:number} | null }
@Injectable()
export class Scenes {
  constructor(private readonly db: Database) {}
  async active(campaign: string): Promise<SceneRow> {
    const client = await this.db.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('SELECT id FROM campaigns WHERE id=$1 FOR UPDATE', [campaign])
      let result = await client.query('SELECT s.* FROM tabletop_scenes s JOIN tabletop_active_scenes a ON a.scene_id=s.id WHERE a.campaign_id=$1', [campaign])
      if (!result.rows[0]) {
        result = await client.query('SELECT * FROM tabletop_scenes WHERE campaign_id=$1 AND floor_parent IS NULL ORDER BY created_at,id LIMIT 1',[campaign])
        if (!result.rows[0]) result = await client.query('INSERT INTO tabletop_scenes(id,campaign_id) VALUES($1,$2) RETURNING *', [randomUUID(), campaign])
        await client.query('INSERT INTO tabletop_active_scenes VALUES($1,$2)', [campaign,result.rows[0].id])
      }
      await client.query('COMMIT'); return result.rows[0]
    } catch (error) { await client.query('ROLLBACK'); throw error } finally { client.release() }
  }
  async floors(root: SceneRow, userId: string, master: boolean) {
    const result = await this.db.pool.query<SceneRow & { occupied: boolean; chosen: boolean }>(`
      SELECT s.*, v.floor_number=s.floor_number AS chosen,
        (s.background_file IS NOT NULL OR jsonb_array_length(s.barriers)>0
          OR EXISTS(SELECT 1 FROM tabletop_stairs WHERE scene_id=s.id)
          OR EXISTS(SELECT 1 FROM tabletop_objects o WHERE o.scene_id=s.id AND ($3 OR o.layer<>'mestre'))
          OR EXISTS(SELECT 1 FROM tabletop_tokens t WHERE t.scene_id=s.id AND
            ($3 OR (t.layer<>'mestre' AND (NOT s.battle_fog OR t.owner_id=$2))))) AS occupied
      FROM tabletop_scenes s LEFT JOIN tabletop_floor_views v ON v.root_id=$1 AND v.user_id=$2
      WHERE s.id=$1 OR s.floor_parent=$1 ORDER BY s.floor_number`, [root.id,userId,master])
    const levels = result.rows.filter(level => level.occupied)
    const selected = result.rows.find(level => level.chosen && (master || level.occupied))
    const current = selected ?? (master ? root : levels[0] ?? root)
    const scene = { ...current, name: root.name, folder_id: root.folder_id }
    return { root, scene, createdLevels: master ? result.rows.map(level => level.floor_number) : undefined, levels: levels.map(level => level.floor_number),
      below: levels.filter(level => level.floor_number < scene.floor_number) }
  }

  private async ensureFloor(root: SceneRow, floor: number, connection: Connection = this.db.pool) {
    if (floor > 1) {
      await connection.query(`INSERT INTO tabletop_scenes
        (id,campaign_id,name,floor_parent,floor_number,width,height,cell_size,grid_type,grid_visible,grid_color,
         grid_opacity,snap,distance_per_cell,distance_unit,battle_fog,ambient_light)
        SELECT $1,campaign_id,$1::uuid::text,id,$2,width,height,cell_size,grid_type,grid_visible,grid_color,
          grid_opacity,snap,distance_per_cell,distance_unit,battle_fog,ambient_light
        FROM tabletop_scenes WHERE id=$3 FOR SHARE
        ON CONFLICT (floor_parent,floor_number) DO NOTHING`, [randomUUID(),floor,root.id])
    }
  }

  async setStair(root: SceneRow, scene: SceneRow, body: Record<string, unknown>) {
    if (scene.grid_type !== 'square') throw new BadRequestException('Use uma grade quadrada.')
    const col = integer(body.col, 0, Math.floor(scene.width / scene.cell_size)-1, 'Coluna')
    const row = integer(body.row, 0, Math.floor(scene.height / scene.cell_size)-1, 'Linha')
    if (body.remove === true) {
      await this.db.pool.query(`DELETE FROM tabletop_stairs WHERE (scene_id=$1 OR destination=$1)
        AND col=$2 AND row_index=$3`, [scene.id,col,row])
    } else {
      const upper = floorNumber(scene.floor_number + 1)
      await this.ensureFloor(root,upper)
      try {
        await this.db.pool.query(`INSERT INTO tabletop_stairs(scene_id,destination,col,row_index)
          SELECT ends.a,ends.b,$4,$5 FROM tabletop_scenes s
          CROSS JOIN LATERAL (VALUES ($1::uuid,s.id),(s.id,$1::uuid)) ends(a,b)
          WHERE s.floor_parent=$2 AND s.floor_number=$3`, [scene.id,root.id,upper,col,row])
      } catch (error) {
        if ((error as {code?:string}).code === '23505') throw new ConflictException('Já existe uma escada nesse quadrado em um dos andares.')
        throw error
      }
    }
    return { ok: true }
  }

  async createFloor(root: SceneRow, userId: string) {
    const client = await this.db.pool.connect()
    try {
      await client.query('BEGIN')
      // Serialize concurrent clicks from different tabs before reading the highest floor.
      const locked = await client.query('SELECT id FROM tabletop_scenes WHERE id=$1 FOR UPDATE',[root.id])
      if (!locked.rowCount) throw new NotFoundException('Cenário indisponível.')
      const {rows} = await client.query(`SELECT max(floor_number) AS highest FROM tabletop_scenes
        WHERE id=$1 OR floor_parent=$1`, [root.id])
      const floor = floorNumber(rows[0].highest + 1)
      await this.ensureFloor(root,floor,client)
      await this.saveFloorView(root,userId,floor,client)
      await client.query('COMMIT')
      return {ok:true}
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally { client.release() }
  }

  async selectFloor(root: SceneRow, userId: string, levels: number[], value: unknown) {
    const floor = floorNumber(value)
    if (!levels.includes(floor)) throw new NotFoundException('Andar indisponível.')
    return this.saveFloorView(root,userId,floor,this.db.pool)
  }

  private async saveFloorView(root: SceneRow, userId: string, floor: number, connection: Connection) {
    await connection.query(`INSERT INTO tabletop_floor_views(root_id,user_id,floor_number) VALUES ($1,$2,$3)
      ON CONFLICT (root_id,user_id) DO UPDATE SET floor_number=excluded.floor_number`,[root.id,userId,floor])
    return { ok: true }
  }

  async find(campaign: string, scene: string): Promise<SceneRow> {
    if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(scene)) throw new BadRequestException('Cenário inválido.')
    const { rows } = await this.db.pool.query('SELECT * FROM tabletop_scenes WHERE id=$1 AND campaign_id=$2', [scene,campaign])
    if (!rows[0]) throw new NotFoundException('Cenário não encontrado nesta mesa.')
    return rows[0]
  }
  present(scene: SceneRow) {
    return { id: scene.id, root_id: scene.floor_parent ?? scene.id, floor_number: scene.floor_number, ambient_light:scene.ambient_light, battle_fog:scene.battle_fog, folder_id:scene.folder_id, name: scene.name, cell_size: scene.cell_size, grid_type:scene.grid_type, grid_visible: scene.grid_type!=='none', grid_color:scene.grid_color, grid_opacity:scene.grid_opacity, snap: scene.snap, distance_per_cell: scene.distance_per_cell, distance_unit: scene.distance_unit, width: scene.width, height: scene.height, columns: Math.ceil(scene.width/scene.cell_size), rows:Math.ceil(scene.height/scene.cell_size),
      background_transform: scene.background_transform, background_url: scene.background_file ? `/api/campaigns/${scene.campaign_id}/tabletop/scenes/${scene.id}/background/${scene.background_file}` : null }
  }
  async folderId(campaign:string,value:unknown):Promise<string|null>{
    if(value===null||value===undefined)return null
    if(typeof value!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value))throw new BadRequestException('Pasta inválida.')
    const result=await this.db.pool.query('SELECT id FROM tabletop_scene_folders WHERE id=$1 AND campaign_id=$2',[value,campaign])
    if(!result.rowCount)throw new NotFoundException('Pasta não encontrada nesta mesa.')
    return value
  }
  async update(campaign: string, sceneId: string, body: Record<string, unknown>) {
    if (body.battle_fog !== undefined && typeof body.battle_fog !== 'boolean') throw new BadRequestException('Névoa de batalha inválida.')
    const current = await this.find(campaign,sceneId)
    if (current.floor_parent) throw new BadRequestException('Edite as configurações do cenário principal.')
    const folder=body.folder_id===undefined?current.folder_id:await this.folderId(campaign,body.folder_id)
    const size=sceneSize(body,current)
    const cell = integer(body?.cell_size,32,128,'Tamanho do grid')
    const name = body?.name === undefined ? current.name : body.name
    const distance = body?.distance_per_cell === undefined ? current.distance_per_cell : body.distance_per_cell
    const gridType=body.grid_type===undefined?(body.grid_visible===false?'none':body.grid_visible===true&&current.grid_type==='none'?'square':current.grid_type):body.grid_type
    if(typeof gridType!=='string'||!['square','hex','none'].includes(gridType))throw new BadRequestException('Selecione grid quadrado, hexagonal ou nenhum.')
    const color=body.grid_color===undefined?current.grid_color:body.grid_color
    const opacity=body.grid_opacity===undefined?current.grid_opacity:body.grid_opacity
    if(typeof color!=='string'||!/^#[0-9a-fA-F]{6}$/.test(color))throw new BadRequestException('Use uma cor de grid no formato #RRGGBB.')
    if(typeof opacity!=='number'||!Number.isFinite(opacity)||opacity<0||opacity>1)throw new BadRequestException('A opacidade do grid deve estar entre 0 e 1.')
    const unit = body?.distance_unit === undefined ? current.distance_unit : body.distance_unit
    if (typeof name !== 'string' || !name.trim() || name.trim().length>100) throw new BadRequestException('Nome de cenário inválido.')
    if (typeof distance !== 'number' || !Number.isFinite(distance) || distance<=0 || distance>1e9) throw new BadRequestException('A distância por quadrado deve ser maior que zero e no máximo 1 bilhão.')
    if (typeof unit !== 'string' || !UNITS.includes(unit)) throw new BadRequestException('Unidade de distância inválida.')
    if ((body.grid_visible!==undefined&&typeof body.grid_visible!=='boolean') || typeof body?.snap !== 'boolean') throw new BadRequestException('Configuração de grid inválida.')
    try { await this.db.pool.query('UPDATE tabletop_scenes SET name=CASE WHEN id=$7 THEN $1 ELSE name END,cell_size=$2,grid_visible=$3,snap=$4,distance_per_cell=$5,distance_unit=$6,width=$9,height=$10,grid_color=$11,grid_opacity=$12,grid_type=$13,folder_id=$14,battle_fog=COALESCE($15,battle_fog),ambient_light=COALESCE($16,ambient_light) WHERE (id=$7 OR floor_parent=$7) AND campaign_id=$8', [name.trim(),cell,gridType!=='none',body.snap,distance,unit,sceneId,campaign,size.width,size.height,color.toLowerCase(),opacity,gridType,folder,body.battle_fog,ambientLight(body.ambient_light)]) } catch(error) { if((error as {code?:string}).code==='23505') throw new ConflictException('Já existe um cenário com esse nome nesta mesa.');sceneError(error) }
    return { ok: true }
  }
}
