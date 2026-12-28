import { ConflictException, BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { characterSheet, emptySheet, FIRST_SHEET_PAGE, sheetPageParts, validateSheetFieldLimit, type StoredSheet } from './character-sheet'
import sanitizeHtml from 'sanitize-html'
import { randomUUID } from 'node:crypto'
import { Database } from './database'
import { Storage } from './storage'
import { layer } from './layers'
import { imageSize } from 'image-size'
import { minimumTokenSize } from './grid'
import { applyLinkedTokenUpdates, tokenSettings } from './token-settings'
import { integer, position } from './tabletop-rules'

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export type CharacterRow={wardrobe_index:number;wardrobe:string[];token_state?:ReturnType<typeof parseTokenState>|null;id:string;campaign_id:string;owner_id:string;folder_id:string|null;visible_to:string[];name:string;color:string;description:string;notes:string;sheet:StoredSheet;sheet_background_file:string|null;description_format:'plain'|'html';notes_format:'plain'|'html';appearance_file:string|null;token_file:string|null}
export type CharacterContext={below?:{id:string}[];campaign:{id:string;owner_id:string};user:{id:string};master:boolean;scene:{id:string;cell_size:number;snap:boolean;width:number;height:number;grid_type:string}}
export type CharacterFiles=Partial<Record<string,Express.Multer.File[]>>

// A imagem em uso fica em token_file. Reinsira na posição original para editar a lista.
function orderedImages(character: CharacterRow) {
  const images = [...character.wardrobe]
  if (character.token_file) images.splice(character.wardrobe_index, 0, character.token_file)
  return images
}

function parseTokenState(raw: unknown) {
  let state
  try {
    state = JSON.parse(String(raw))
  } catch {
    throw new BadRequestException('Propriedades do token inválidas.')
  }
  if (!state || typeof state !== 'object') throw new BadRequestException('Propriedades do token inválidas.')
  return {
    defense: state.defense === null ? null : integer(state.defense, -2147483648, 2147483647, 'CA'),
    observation: state.observation === null ? null : integer(state.observation, -2147483648, 2147483647, 'Observação'),
    settings: tokenSettings(state.settings),
  }
}

@Injectable()
export class Characters {
  constructor(private readonly db:Database,private readonly storage:Storage){}

  present(character:CharacterRow, { editable = true, master = true } = {}){
    const image=(kind:string,file:string|null)=>file?`/api/campaigns/${character.campaign_id}/tabletop/characters/${character.id}/images/${kind}/${file}`:null
    const sheet=character.sheet.version===2?{...character.sheet,pages:character.sheet.pages.map(({backgroundFile,...page})=>({...page,backgroundUrl:image('sheet',backgroundFile??null)}))}:character.sheet
    if (!editable && sheet.version === 2) delete sheet.macros
    const wardrobe = editable ? orderedImages(character).map(name => ({
      name, url: image(name === character.token_file ? 'token' : 'wardrobe', name)!,
    })) : undefined
    return {...(editable ? { wardrobe } : {}),...(editable && character.token_state ? { token_state: character.token_state } : {}),id:character.id,owner_id:character.owner_id,folder_id:character.folder_id,...(master ? {visible_to:character.visible_to} : {}),name:character.name,color:character.color,description:character.description,notes:editable?character.notes:'',description_format:character.description_format,notes_format:character.notes_format,sheet,sheet_background_url:sheet.version===2?sheet.pages[0]?.backgroundUrl??null:image('sheet',character.sheet_background_file),appearance_url:image('appearance',character.appearance_file),token_url:image('token',character.token_file)}
  }

  async find(campaign:string,id:string):Promise<CharacterRow>{
    if(!uuid.test(id))throw new BadRequestException('Personagem inválido.')
    const result=await this.db.pool.query('SELECT * FROM tabletop_characters WHERE id=$1 AND campaign_id=$2',[id,campaign])
    if(!result.rows[0])throw new NotFoundException('Personagem não encontrado nesta campanha.')
    return result.rows[0]
  }

  async moveFolder(campaign: string, character: string, folder: unknown) {
    if (!uuid.test(character)) throw new BadRequestException('Personagem inválido.')
    if (folder !== null && (typeof folder !== 'string' || !uuid.test(folder))) {
      throw new BadRequestException('Selecione uma pasta ou Sem pasta.')
    }
    try {
      const result = await this.db.pool.query(`
        UPDATE tabletop_characters SET folder_id=$3 WHERE campaign_id=$1 AND id=$2
        AND ($3::uuid IS NULL OR EXISTS(SELECT 1 FROM tabletop_character_folders WHERE campaign_id=$1 AND id=$3))
        RETURNING id`, [campaign, character, folder])
      if (!result.rowCount) throw new NotFoundException('Personagem ou pasta não encontrados nesta campanha.')
    } catch (error) {
      if ((error as {code?: string}).code === '23503') throw new NotFoundException('Pasta não encontrada nesta campanha.')
      throw error
    }
    return { ok: true }
  }

  private async parseVisibility(access: CharacterContext, raw: unknown): Promise<string[] | undefined> {
    if (raw === undefined) return undefined
    if (!access.master) throw new ForbiddenException('Somente o mestre pode definir a visibilidade.')
    let users: unknown
    try { users = JSON.parse(String(raw)) } catch { throw new BadRequestException('Lista de visibilidade inválida.') }
    if (!Array.isArray(users) || users.some(id => typeof id !== 'string' || !uuid.test(id))) {
      throw new BadRequestException('Lista de visibilidade inválida.')
    }
    const ids = [...new Set<string>(users.map(id => id.toLowerCase()))]
    const result = await this.db.pool.query(`
      SELECT user_id FROM campaign_members WHERE campaign_id=$1 AND user_id=ANY($2::uuid[])
      UNION SELECT owner_id FROM campaigns WHERE id=$1 AND owner_id=ANY($2::uuid[])`, [access.campaign.id, ids])
    if (result.rowCount !== ids.length) throw new BadRequestException('Selecione participantes desta campanha.')
    return ids
  }

  async save(access:CharacterContext,id:string|undefined,body:Record<string,unknown>,files:CharacterFiles={}){
    const existing=id?await this.find(access.campaign.id,id):undefined
    if(!access.master&&(!existing||existing.owner_id!==access.user.id))throw new ForbiddenException('Você só pode editar personagens sob seu controle.')
    if(!access.master&&body.owner_id!==undefined&&body.owner_id!==existing!.owner_id)throw new ForbiddenException('Somente o mestre pode alterar o controlador.')
    if(body.text_format!==undefined&&!['plain','html'].includes(String(body.text_format)))throw new BadRequestException('Formato de texto inválido.')
    const text=(key:string,max:number)=>{const value=body[key];if(typeof value!=='string'||!value.trim()||value.trim().length>max)throw new BadRequestException(`Campo ${key} inválido.`);return value.trim()}
    for(const key of ['description','notes']){
      if(typeof body[key]==='string')body[key]=(body[key] as string).replace(/\r\n?/g,'\n')
      if(body[key]!==undefined&&(typeof body[key]!=='string'||(body[key] as string).length>20000))throw new BadRequestException(`Campo ${key} inválido: use até 20000 caracteres.`)
      if(body[key]!==undefined&&body.text_format==='html'){body[key]=cleanCharacterHtml(body[key] as string);if((body[key] as string).length>20000)throw new BadRequestException('Texto formatado muito longo.')}
    }
    const profile = body.token_state === undefined ? undefined : parseTokenState(body.token_state)
    const visibleTo = await this.parseVisibility(access, body.visible_to)
    const sheet=body.sheet===undefined?undefined:characterSheet(body.sheet)
    validateSheetFieldLimit(sheet, existing?.sheet)
    const name=text('name',40),owner=access.master?text('owner_id',36):existing!.owner_id,color=text('color',7)
    if(!uuid.test(owner)||!/^#[0-9a-f]{6}$/i.test(color))throw new BadRequestException('Cor ou participante inválido.')
    const member=await this.db.pool.query('SELECT id FROM users WHERE id=$1 AND (id=$2 OR EXISTS(SELECT 1 FROM campaign_members WHERE campaign_id=$3 AND user_id=$1))',[owner,access.campaign.owner_id,access.campaign.id])
    if(!member.rowCount)throw new BadRequestException('O controlador precisa participar da campanha.')
    for(const key of ['remove_appearance','remove_token','remove_sheet'])if(body[key]!==undefined&&!['true','false'].includes(String(body[key])))throw new BadRequestException('Opção de imagem inválida.')
    if(id)await this.find(access.campaign.id,id)
    if(sheetPageParts.some((part,index)=>files[part]?.length&&(sheet?.version!==2||!sheet.pages[index]))||
      (sheet?.version===2&&(files.sheet?.length||body.remove_sheet!==undefined)))throw new BadRequestException('O fundo precisa corresponder a uma página da ficha.')
    const saved:{kind:string;category:'outros'|'tokens';name:string}[]=[]
    const old:{category:'outros'|'tokens';name:string}[]=[]
    const client=await this.db.pool.connect()
    try{
      for(const [kind,category] of [['appearance','outros'],['token','tokens'],['sheet','outros'],...sheetPageParts.map(part=>[part,'outros'] as const)] as const){
        const file=files[kind]?.[0]
        if(file)saved.push({kind,category,name:await this.storage.saveImage(access.campaign.owner_id,access.campaign.id,category,file)})
      }
      await client.query('BEGIN')
      let previous:CharacterRow|undefined
      if(id){previous=(await client.query('SELECT * FROM tabletop_characters WHERE id=$1 AND campaign_id=$2 FOR UPDATE',[id,access.campaign.id])).rows[0];if(!previous)throw new NotFoundException('Personagem não encontrado.');if(!access.master&&previous.owner_id!==access.user.id)throw new ForbiddenException('O controle do personagem mudou.')}
      validateSheetFieldLimit(sheet, previous?.sheet)
      const appearance=saved.find(file=>file.kind==='appearance')?.name??(String(body.remove_appearance)==='true'?null:previous?.appearance_file??null)
      if (previous?.token_file && String(body.remove_token) === 'true')
        throw new BadRequestException('A imagem principal só pode ser substituída.')
      const token=saved.find(file=>file.kind==='token')?.name??previous?.token_file??null
      let background=saved.find(file=>file.kind==='sheet')?.name??(String(body.remove_sheet)==='true'?null:previous?.sheet_background_file??null)
      let savedSheet=sheet??previous?.sheet??emptySheet()
      if(previous?.sheet.version===2&&(sheet?.version===1||files.sheet?.length||body.remove_sheet!==undefined)){
        throw new BadRequestException('Envie as páginas atuais da ficha para alterar seu layout ou fundo.')
      }
      if(sheet?.version===2){
        const oldBackgrounds=new Map<string,string>()
        if(previous?.sheet.version===2){
          for(const page of previous.sheet.pages)if(page.backgroundFile)oldBackgrounds.set(page.id,page.backgroundFile)
        }else if(previous?.sheet_background_file){
          oldBackgrounds.set(FIRST_SHEET_PAGE,previous.sheet_background_file)
        }
        savedSheet={...sheet,pages:sheet.pages.map(({removeBackground,...page},index)=>{
          const backgroundFile=saved.find(file=>file.kind===sheetPageParts[index])?.name??(removeBackground?undefined:oldBackgrounds.get(page.id))
          if(backgroundFile===oldBackgrounds.get(page.id))oldBackgrounds.delete(page.id)
          return {...page,backgroundFile}
        })}
        background=null
        for(const name of oldBackgrounds.values())old.push({category:'outros',name})
      }
      const description=body.description??previous?.description??'',notes=body.notes??previous?.notes??''
      const format=(key:'description'|'notes')=>body[key]===undefined?(previous?.[`${key}_format`]??'plain'):(body.text_format==='html'?'html':'plain')
      const descriptionFormat=format('description'),notesFormat=format('notes')
      let character:CharacterRow
      if(previous){
        character=(await client.query('UPDATE tabletop_characters SET name=$1,owner_id=$2,color=$3,appearance_file=$4,token_file=$5,description=$8,notes=$9,description_format=$10,notes_format=$11,sheet=$12::jsonb,sheet_background_file=$13,visible_to=COALESCE($14,visible_to) WHERE id=$6 AND campaign_id=$7 RETURNING *',[name,owner,color,appearance,token,id,access.campaign.id,description,notes,descriptionFormat,notesFormat,JSON.stringify(savedSheet),background,visibleTo??null])).rows[0]
        await client.query('UPDATE tabletop_tokens SET name=$1,owner_id=$2,color=$3 WHERE character_id=$4 AND campaign_id=$5',[name,owner,color,id,access.campaign.id])
        if(previous.appearance_file&&previous.appearance_file!==appearance)old.push({category:'outros',name:previous.appearance_file})
        if(savedSheet.version===1&&previous.sheet_background_file&&previous.sheet_background_file!==background)old.push({category:'outros',name:previous.sheet_background_file})
        if(previous.token_file&&previous.token_file!==token)old.push({category:'tokens',name:previous.token_file})
      }else{
        character=(await client.query('INSERT INTO tabletop_characters(id,campaign_id,owner_id,name,color,appearance_file,token_file,description,notes,description_format,notes_format,sheet,sheet_background_file,visible_to) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14) RETURNING *',[randomUUID(),access.campaign.id,owner,name,color,appearance,token,description,notes,descriptionFormat,notesFormat,JSON.stringify(savedSheet),background,visibleTo??[]])).rows[0]
      }
      if (profile) {
        await client.query('UPDATE tabletop_characters SET token_state=$1 WHERE id=$2', [profile, character.id])
        character.token_state = profile
        const prior = previous?.token_state
        const restricted = profile.settings.privateDefense ?? true
        if (profile.defense !== (prior?.defense ?? null) || restricted !== (prior?.settings?.privateDefense ?? true)
          || profile.settings.defenseFieldId !== prior?.settings?.defenseFieldId) {
          await client.query(`UPDATE tabletop_tokens SET defense=$1,
            settings=(settings-'defenseFieldId') || $2::jsonb
            WHERE character_id=$3 AND campaign_id=$4`, [profile.defense,
            { privateDefense: restricted, defenseFieldId: profile.settings.defenseFieldId }, character.id, access.campaign.id])
        }
        if (profile.observation !== (prior?.observation ?? null)
          || profile.settings.observationFieldId !== prior?.settings?.observationFieldId) {
          await client.query(`UPDATE tabletop_tokens SET observation=$1,
            settings=(settings-'observationFieldId') || $2::jsonb
            WHERE character_id=$3 AND campaign_id=$4`, [profile.observation,
            { observationFieldId: profile.settings.observationFieldId }, character.id, access.campaign.id])
        }
      }
      await client.query('COMMIT')
      for(const file of old)await this.cleanup(access,file)
      return this.present(character, { master: access.master })
    }catch(error){
      await client.query('ROLLBACK')
      for(const file of saved)await this.cleanup(access,file)
      throw error
    }finally{client.release()}
  }

  private async cleanup(access:CharacterContext,file:{category:'outros'|'tokens';name:string}){
    try{await this.storage.remove(access.campaign.owner_id,access.campaign.id,file.category,file.name)}catch{console.warn('Não foi possível limpar uma imagem de personagem.')}
  }

  async mapSize(access:CharacterContext,token:{width:number|null;height:number|null;token_file:string|null}){
    if(access.scene.grid_type==='none')return {width:token.width,height:token.height}
    let width=token.width??access.scene.cell_size*0.8,height=token.height??access.scene.cell_size*0.8
    if(token.width===null&&token.token_file){
      try{
        const file=await this.storage.read(access.campaign.owner_id,access.campaign.id,'tokens',token.token_file)
        try{const size=imageSize(await file.readFile());const scale=access.scene.cell_size*0.8/Math.max(size.width!,size.height!);width=size.width!*scale;height=size.height!*scale}finally{await file.close()}
      }catch{/* A missing image uses the same square fallback as the canvas. */}
    }
    return minimumTokenSize({width,height},access.scene.cell_size,access.scene.grid_type)
  }

  async updateTokenProperties(access: CharacterContext, tokenId: string, body: Record<string, unknown>) {
    if (!uuid.test(tokenId)) throw new BadRequestException('Token inválido.')
    const defense = body?.defense === null ? null : integer(body?.defense, -2147483648, 2147483647, 'Defesa')
    const observation = body?.observation === null ? null : integer(body?.observation, -2147483648, 2147483647, 'Observação')
    const settings = body?.settings === undefined ? null : tokenSettings(body.settings)
    if (body?.save_state !== undefined && typeof body.save_state !== 'boolean') {
      throw new BadRequestException('Opção de salvar estado inválida.')
    }

    const campaign = access.campaign.id
    const scope = [tokenId, campaign, access.scene.id, access.master, access.user.id]
    const permitted = "id=$1 AND campaign_id=$2 AND scene_id=$3 AND ($4::boolean OR (owner_id=$5 AND layer='geral'))"
    const forbidden = () => new ForbiddenException('Você não pode editar as propriedades deste token.')
    const client = await this.db.pool.connect()
    try {
      await client.query('BEGIN')
      const { rows: [identity] } = await client.query(`SELECT character_id FROM tabletop_tokens WHERE ${permitted}`, scope)
      if (!identity) throw forbidden()
      // Character edits lock the sheet before updating its tokens. Keep the same order here.
      const { rows: [character] } = await client.query(
        'SELECT sheet FROM tabletop_characters WHERE id=$1 AND campaign_id=$2 FOR UPDATE', [identity.character_id, campaign],
      )
      const { rows: [token] } = await client.query(
        `SELECT settings FROM tabletop_tokens WHERE ${permitted} AND character_id=$6 FOR UPDATE`, [...scope, identity.character_id],
      )
      if (!character || !token) throw forbidden()

      const updatedSettings = settings ?? token.settings
      if (body.field_updates !== undefined) {
        const sheet = applyLinkedTokenUpdates(character.sheet, updatedSettings, body.field_updates)
        await client.query('UPDATE tabletop_characters SET sheet=$1 WHERE id=$2 AND campaign_id=$3',
          [sheet, identity.character_id, campaign])
      }
      const { rows: [saved] } = await client.query(
        'UPDATE tabletop_tokens SET defense=$1, observation=$2, settings=$3 WHERE id=$4 RETURNING defense, observation',
        [defense, observation, updatedSettings, tokenId],
      )
      if (body.save_state === true) {
        await client.query('UPDATE tabletop_characters SET token_state=$1 WHERE id=$2 AND campaign_id=$3',
          [{ defense, observation, settings: updatedSettings }, identity.character_id, campaign])
      }
      await client.query('COMMIT')
      return saved
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally {
      client.release()
    }
  }

  async place(access:CharacterContext,id:string,body:Record<string,unknown>){
    if(!access.master)throw new ForbiddenException('Somente o mestre pode adicionar personagens ao mapa.')
    const character=await this.find(access.campaign.id,id)
    const coords=position(body.x,body.y,access.scene.cell_size,access.scene.snap,access.scene.width,access.scene.height,access.scene.grid_type)
    const targetLayer=layer(body.layer??'geral')
    const client=await this.db.pool.connect()
    try{
      await client.query('BEGIN')
      const current=(await client.query('SELECT * FROM tabletop_characters WHERE id=$1 AND campaign_id=$2 FOR SHARE',[character.id,access.campaign.id])).rows[0]
      if(!current)throw new NotFoundException('Personagem não encontrado.')
      const size=await this.mapSize(access,{width:null,height:null,token_file:current.token_file})
      const profile = current.token_state
      const token = (await client.query(`
        INSERT INTO tabletop_tokens(id,campaign_id,scene_id,character_id,owner_id,name,color,x,y,layer,width,height,defense,observation,settings)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15) RETURNING *`,
      [randomUUID(),access.campaign.id,access.scene.id,current.id,current.owner_id,current.name,current.color,
        coords.x,coords.y,targetLayer,size.width,size.height,profile?.defense??null,profile?.observation??null,profile?.settings??{}])).rows[0]
      await client.query('COMMIT');return token
    }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}

  }


  card(character:CharacterRow){
    const {id,name,color,appearance_url,token_url}=this.present(character)
    return {id,name,color,appearance_url,token_url,description:character.description_format==='html'?cleanCharacterHtml(character.description):plainCharacterHtml(character.description)}
  }

  async presentationEvents(access:CharacterContext,after:unknown){
    if(after!==undefined&&(typeof after!=='string'||!/^\d{1,19}$/.test(after)))throw new BadRequestException('Cursor inválido.')
    // One SQL statement gives the cursor and events the same database snapshot.
    const result=await this.db.pool.query(`WITH heartbeat AS (
      INSERT INTO tabletop_presence(campaign_id,user_id,seen_at) VALUES($1,$2,now())
      ON CONFLICT(campaign_id,user_id) DO UPDATE SET seen_at=now()
    ), latest AS (SELECT COALESCE(MAX(id),0)::text AS cursor FROM tabletop_presentations WHERE campaign_id=$1)
    SELECT cursor,COALESCE((SELECT jsonb_agg(jsonb_build_object('id',id::text,'card',card) ORDER BY id)
      FROM tabletop_presentations WHERE campaign_id=$1 AND $3::numeric IS NOT NULL AND id>$3::numeric
      AND $2::uuid=ANY(recipients) AND created_at>now()-interval '10 seconds'),'[]'::jsonb) AS events FROM latest`,[access.campaign.id,access.user.id,after??null])
    return result.rows[0]
  }

  async showCard(access:CharacterContext,id:string){
    if(!access.master)throw new ForbiddenException('Somente o mestre pode exibir cartões aos jogadores.')
    const character=await this.find(access.campaign.id,id)
    await this.db.pool.query("DELETE FROM tabletop_presentations WHERE campaign_id=$1 AND created_at<now()-interval '1 hour'",[access.campaign.id])
    const result=await this.db.pool.query(`INSERT INTO tabletop_presentations(campaign_id,character_id,recipients,card)
      SELECT $1,$2,COALESCE(array_agg(user_id),'{}'::uuid[]),$3::jsonb FROM tabletop_presence p
      WHERE campaign_id=$1 AND user_id<>$4 AND seen_at>now()-interval '10 seconds'
      AND EXISTS(SELECT 1 FROM campaign_members m WHERE m.campaign_id=$1 AND m.user_id=p.user_id)
      RETURNING id::text,cardinality(recipients) AS recipients`,[access.campaign.id,id,JSON.stringify(this.card(character)),access.user.id])
    return result.rows[0]
  }

  async changeWardrobe(access: CharacterContext, id: string, body: Record<string, unknown>, file?: Express.Multer.File) {
    const current = await this.find(access.campaign.id, id)
    if (!access.master && current.owner_id !== access.user.id) throw new ForbiddenException('Você não controla este personagem.')
    const { action, name } = body
    const items = orderedImages(current)
    const index = typeof name === 'string' ? items.indexOf(name) : -1
    if (action !== 'add' && action !== 'replace' && action !== 'remove' && action !== 'equip')
      throw new BadRequestException('Ação do guarda-roupa inválida.')
    if (action !== 'add' && index < 0) throw new NotFoundException('Imagem ausente no guarda-roupa.')
    if (action === 'remove' && index === 0) throw new BadRequestException('A imagem principal só pode ser substituída.')
    if (action === 'add' && items.length >= 10) throw new BadRequestException('O guarda-roupa já contém 9 imagens.')
    const upload = action === 'add' || action === 'replace'
    if (upload !== !!file) throw new BadRequestException('Confira a imagem enviada.')
    let activeIndex = current.wardrobe_index
    const previous = items[index]
    const saved = file ? await this.storage.saveImage(access.campaign.owner_id, access.campaign.id, 'tokens', file) : undefined
    if (action === 'equip') activeIndex = index
    else if (action === 'remove') {
      items.splice(index, 1)
      if (activeIndex === index) activeIndex = 0
      else if (activeIndex > index) activeIndex--
    } else if (action === 'replace') {
      items[index] = saved!
      if (index === 0) activeIndex = 0
    } else items.push(saved!)
    const [active] = items.splice(activeIndex, 1)

    try {
      // Não sobrescreva uma troca simultânea de imagem, guarda-roupa ou controlador.
      const result = await this.db.pool.query(`UPDATE tabletop_characters SET wardrobe=$1, token_file=$2, wardrobe_index=$8
        WHERE id=$3 AND campaign_id=$4 AND owner_id=$5 AND wardrobe=$6 AND token_file IS NOT DISTINCT FROM $7 AND wardrobe_index=$9`,
        [items, active, id, access.campaign.id, current.owner_id, current.wardrobe, current.token_file, activeIndex, current.wardrobe_index])
      if (!result.rowCount) throw new ConflictException('O personagem mudou. Confira as imagens e tente novamente.')
    } catch (error) {
      if (saved) await this.cleanup(access, {category:'tokens', name:saved})
      throw error
    }
    if (previous && (action === 'remove' || action === 'replace')) await this.cleanup(access, {category:'tokens', name:previous})
    return { ok: true }
  }

  async image(access:CharacterContext,id:string,kind:string,filename:string){
    if(!['appearance','token','sheet','wardrobe'].includes(kind))throw new NotFoundException('Imagem não encontrada.')
    const character=await this.find(access.campaign.id,id)
    if (kind === 'wardrobe') {
      if ((!access.master && character.owner_id !== access.user.id) || !character.wardrobe.includes(filename))
        throw new NotFoundException('Imagem não encontrada.')
      return this.storage.read(access.campaign.owner_id, access.campaign.id, 'tokens', filename)
    }
    const sheetImage=character.sheet.version===2
      ?character.sheet.pages.find(page=>page.backgroundFile===filename)?.backgroundFile
      :character.sheet_background_file
    const actual=kind==='sheet'?sheetImage:kind==='appearance'?character.appearance_file:character.token_file
    const canSeeSheet = access.master || character.owner_id === access.user.id || character.visible_to.includes(access.user.id)
    if(kind==='sheet'&&!canSeeSheet)throw new NotFoundException('Imagem não encontrada.')
    if(!actual||actual!==filename)throw new NotFoundException('Imagem não encontrada.')
    if(!canSeeSheet){
      const visible=await this.db.pool.query("SELECT id FROM tabletop_tokens WHERE character_id=$1 AND campaign_id=$2 AND scene_id=ANY($3::uuid[]) AND layer<>'mestre' LIMIT 1",[id,access.campaign.id,[access.scene.id,...(access.below??[]).map(level=>level.id)]])
      const shared=await this.db.pool.query("SELECT id FROM tabletop_presentations WHERE campaign_id=$1 AND character_id=$2 AND $3::uuid=ANY(recipients) AND created_at>now()-interval '1 hour' LIMIT 1",[access.campaign.id,id,access.user.id])
      if(!visible.rowCount&&!shared.rowCount)throw new NotFoundException('Imagem não encontrada.')
    }
    return this.storage.read(access.campaign.owner_id,access.campaign.id,kind==='token'?'tokens':'outros',filename)
  }
}

export function cleanCharacterHtml(value:string){
  return sanitizeHtml(value,{allowedTags:['p','div','br','b','strong','i','em','u','s','strike','ul','ol','li','blockquote'],allowedAttributes:{},disallowedTagsMode:'discard'})
}
function plainCharacterHtml(value:string){
  return value.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;').replace(/\n/g,'<br>')
}
