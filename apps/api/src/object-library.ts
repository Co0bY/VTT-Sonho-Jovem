import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { randomUUID } from 'node:crypto'
import { imageSize } from 'image-size'
import { Database } from './database'
import { Storage } from './storage'
import { layer } from './layers'
import { integer } from './tabletop-rules'
import type { ObjectLight } from './token-vision'

type Access = { master:boolean; campaign:{id:string;owner_id:string}; scene:{id:string;width:number;height:number} }
type Body = Record<string,unknown>

function nameOf(value: unknown) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length>100) throw new BadRequestException('Informe um nome com até 100 caracteres.')
  return value.trim()
}
function validId(id: unknown) {
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)) throw new BadRequestException('Objeto inválido.')
  return id
}
function measure(value:unknown, min:number, max:number) {
  if (typeof value!=='number' || !Number.isFinite(value) || value<min || value>max) throw new BadRequestException('Medida do objeto ou da luz inválida.')
  return value
}
export function objectLight(raw:unknown):ObjectLight|null {
  if (raw===null) return null
  if (!raw || typeof raw!=='object') throw new BadRequestException('Configure a luz do objeto.')
  const {bright,dim,angle,direction,color}=raw as Body
  if (typeof color!=='string' || !/^#[a-f0-9]{6}$/i.test(color)) throw new BadRequestException('Cor de luz inválida.')
  const light = {bright:measure(bright,0,1e9),dim:measure(dim,0,1e9),color,
    angle:integer(angle,1,360,'Abertura'),direction:integer(direction,0,360,'Direção')}
  if (!light.bright && !light.dim) throw new BadRequestException('Informe um alcance de luz maior que zero.')
  return light
}

@Injectable()
export class ObjectLibrary {
  constructor(private db:Database,private storage:Storage) {}

  private check(access:Access) {
    if (!access.master) throw new ForbiddenException('Somente o mestre pode gerenciar os objetos.')
    return access.campaign
  }
  async list(access:Access) {
    const {id}=this.check(access)
    const {rows}=await this.db.pool.query(`SELECT id,name,width,height,rotation,light FROM object_library
      WHERE campaign_id=$1 ORDER BY lower(name),id`,[id])
    return rows.map(item=>({...item,image_url:`/api/campaigns/${id}/tabletop/object-library/${item.id}/image`}))
  }
  private async find(access:Access,itemId:string) {
    const {id}=this.check(access)
    const {rows}=await this.db.pool.query('SELECT * FROM object_library WHERE campaign_id=$1 AND id=$2',[id,validId(itemId)])
    if (!rows.length) throw new NotFoundException('Objeto não encontrado na biblioteca.')
    return rows[0]
  }
  async image(access:Access,itemId:string) {
    const item=await this.find(access,itemId)
    const file=await this.storage.read(access.campaign.owner_id,access.campaign.id,'cenarios',item.filename)
    return {file,extension:item.filename.split('.').pop()}
  }
  async add(access:Access,body:Body,file?:Express.Multer.File) {
    const {id,owner_id}=this.check(access)
    const itemId=randomUUID()
    let name:string, filename:string, width:number, height:number, rotation=0, light=null
    if (body?.sourceId) {
      const {rows}=await this.db.pool.query('SELECT * FROM tabletop_objects WHERE id=$1 AND campaign_id=$2 AND scene_id=$3',
        [validId(body.sourceId),id,access.scene.id])
      if (!rows.length) throw new NotFoundException('Objeto não encontrado neste andar.')
      const source=rows[0]
      name=source.name
      width=source.width
      height=source.height
      rotation=source.rotation
      light=source.light
      filename=await this.storage.duplicateObject(owner_id,id,source.filename)
    } else {
      name=nameOf(body?.name)
      filename=await this.storage.saveImage(owner_id,id,'cenarios',file)
      const size=imageSize(file!.buffer)
      const scale=Math.min(1,640/size.width!,440/size.height!)
      width=Math.max(8,Math.round(size.width!*scale))
      height=Math.max(8,Math.round(size.height!*scale))
    }
    try {
      await this.db.pool.query(`INSERT INTO object_library(id,campaign_id,name,filename,width,height,rotation,light)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[itemId,id,name,filename,width,height,rotation,light])
    } catch(error) {
      await this.storage.remove(owner_id,id,'cenarios',filename)
      throw error
    }
    return {id:itemId}
  }
  async place(access:Access,itemId:string,body:Body) {
    const item=await this.find(access,itemId)
    const {scene,campaign}=access
    if(body?.sceneId!==scene.id) throw new BadRequestException('O andar ativo mudou.')
    const target=layer(body.layer)
    const scale=Math.min(1,scene.width/item.width,scene.height/item.height)
    const width=Math.max(8,item.width*scale),height=Math.max(8,item.height*scale)
    const x=Math.max(0,Math.min(scene.width-width,measure(body.x,0,scene.width)-width/2))
    const y=Math.max(0,Math.min(scene.height-height,measure(body.y,0,scene.height)-height/2))
    const id=randomUUID()
    const filename=await this.storage.duplicateObject(campaign.owner_id,campaign.id,item.filename)
    try {
      await this.db.pool.query(`INSERT INTO tabletop_objects(id,campaign_id,scene_id,name,layer,filename,x,y,width,height,rotation,light)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
        [id,campaign.id,scene.id,item.name,target,filename,x,y,width,height,item.rotation,item.light])
    } catch(error) {
      await this.storage.remove(campaign.owner_id,campaign.id,'cenarios',filename)
      throw error
    }
    return {id}
  }
  async configure(access:Access,itemId:string,body:Body,template:boolean) {
    const {id}=this.check(access)
    const args=[validId(itemId),id,nameOf(body?.name),objectLight(body.light)]
    const result=template
      ? await this.db.pool.query('UPDATE object_library SET name=$3,light=$4,width=$5,height=$6 WHERE id=$1 AND campaign_id=$2',
          [...args,measure(body.width,8,16384),measure(body.height,8,16384)])
      : await this.db.pool.query('UPDATE tabletop_objects SET name=$3,light=$4 WHERE id=$1 AND campaign_id=$2 AND scene_id=$5',[...args,access.scene.id])
    if (!result.rowCount) throw new NotFoundException('Objeto não encontrado.')
    return {ok:true}
  }
  async remove(access:Access,itemId:string) {
    const {id,owner_id}=this.check(access)
    const {rows}=await this.db.pool.query('DELETE FROM object_library WHERE campaign_id=$1 AND id=$2 RETURNING filename',[id,validId(itemId)])
    if (!rows.length) throw new NotFoundException('Objeto não encontrado.')
    await this.storage.remove(owner_id,id,'cenarios',rows[0].filename)
    return {ok:true}
  }
}
