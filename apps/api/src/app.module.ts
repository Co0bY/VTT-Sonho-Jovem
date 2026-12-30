import { ObjectLibrary } from './object-library'
import { MapPings } from './map-pings'
import { changeBarrier } from './barriers'
import { blocksMove } from './barrier-geometry'
import { exploration } from './exploration'
import { tokenVisibility, tokenPointVisible } from './token-vision'
import { resolvedBars, tokenFieldResolver } from './token-settings'
import { Query, Body, Controller, Get, Post, Param, Req, Res, Injectable, Module, UnauthorizedException, BadRequestException, ForbiddenException, ConflictException, NotFoundException, HttpException, UseInterceptors, UploadedFile, UploadedFiles, StreamableFile } from '@nestjs/common'
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { Database } from './database'
import { ambientLight, Scenes } from './scenes'
import { Storage, MAX_IMAGE_BYTES } from './storage'
import { sceneSize, sceneError } from './scene-dimensions'
import { layer, bounds, normalizeRotation } from './layers'
import { imageSize } from 'image-size'
import { MAX_SHEET_BYTES, sheetPageParts } from './character-sheet'
import { Characters, type CharacterFiles } from './characters'
import { SheetModels } from './sheet-models'
import { systemEmail } from './shounens-dream-sheet'
import { FileInterceptor, FileFieldsInterceptor } from '@nestjs/platform-express'
import { Mailer } from './mailer'
import { position, rollDice, rollDiceGroups, integer } from './tabletop-rules'

const characterImageParts = ['appearance','token','sheet',...sheetPageParts].map(name=>({name,maxCount:1}))
const derive = promisify(scrypt)
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
// Small structural interfaces avoid coupling application code to Express types.
type Request = { headers: Record<string, string | undefined>; ip: string }
type Response = { setHeader(name: string, value: string): void }
function field(body: unknown, key: string, min: number, max: number, trim = true) {
  const value = body && typeof body === 'object' ? (body as Record<string, unknown>)[key] : undefined
  if (typeof value !== 'string') throw new BadRequestException(`Campo inválido: ${key}`)
  const result = trim ? value.trim() : value
  if (result.length < min || result.length > max) throw new BadRequestException(`Campo ${key}: use entre ${min} e ${max} caracteres.`)
  return result
}
function sessionToken(req: Request) { return /(?:^|;\s*)vtt_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '')?.[1] || '' }
function cookie(res: Response, token: string, age: number) {
  res.setHeader('Set-Cookie', `vtt_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${age}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`)
  res.setHeader('Cache-Control', 'no-store')
}
@Injectable()
class Accounts {
  constructor(readonly db: Database) {}
  private attempts = new Map<string, { count: number; until: number }>()
  mutation(req: Request, limited = false) {
    const origin = req.headers.origin
    if (origin && origin !== (process.env.WEB_ORIGIN || 'http://127.0.0.1:9000') && !(process.env.NODE_ENV !== 'production' && origin === 'http://localhost:9000')) throw new ForbiddenException('Origem não permitida')
    if (!limited) return
    const now = Date.now()
    for (const [key, value] of this.attempts) if (value.until < now) this.attempts.delete(key)
    const key = req.ip || 'local'
    const entry = this.attempts.get(key) || { count: 0, until: now + 900_000 }
    this.attempts.set(key, entry)
    if (++entry.count > 30) throw new HttpException('Muitas tentativas. Aguarde 15 minutos.', 429)
  }
  async user(req: Request) {
    const result = await this.db.pool.query(`SELECT u.id, u.name, u.email, u.ruler_color FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>now() AND NOT u.is_system`, [digest(sessionToken(req))])
    if (!result.rows[0]) throw new UnauthorizedException('Entre na sua conta para continuar.')
    return result.rows[0] as { id: string; name: string; email: string; ruler_color: string }
  }
  async session(userId: string, res: Response) {
    const token = randomBytes(32).toString('hex')
    await this.db.pool.query('DELETE FROM sessions WHERE expires_at <= now()')
    await this.db.pool.query(`INSERT INTO sessions VALUES ($1,$2,now()+interval '7 days')`, [digest(token), userId])
    cookie(res, token, 604800)
  }
}
// Only the center of a public token activates a stair. Reuse this join for reads and moves.
const stairJoin = `LEFT JOIN tabletop_stairs stair ON stair.scene_id=t.scene_id AND t.layer='geral'
  AND stair.col=floor(t.x::float8 / grid.cell_size) AND stair.row_index=floor(t.y::float8 / grid.cell_size)`

// Keep visibility identical in initial history, pagination and incremental updates.
const visibleMessage = `(m.audience='all' OR m.user_id=$3 OR (m.audience='gm' AND $4::boolean))`

@Controller()
class ApiController {
  private readonly pings = new MapPings()
  constructor(private readonly accounts: Accounts, private readonly db: Database, private readonly mailer: Mailer, private readonly scenes: Scenes, private readonly storage: Storage, private readonly characters:Characters, private readonly sheetModels: SheetModels, private readonly library:ObjectLibrary) {}
  @Get('health') async health() { await this.db.pool.query('SELECT 1'); return { status: 'ok', database: 'up' } }
  @Post('preferences/ruler-color')
  async rulerColor(@Req() req: Request, @Body() body: { color?: unknown }) {
    this.accounts.mutation(req)
    const user = await this.accounts.user(req)
    if (typeof body?.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(body.color))
      throw new BadRequestException('Escolha uma cor válida para a régua.')
    const color = body.color.toLowerCase()
    await this.db.pool.query('UPDATE users SET ruler_color=$1 WHERE id=$2', [color, user.id])
    return { color }
  }
  @Get('auth/me') async me(@Req() req: Request, @Res({ passthrough: true }) res: Response) { res.setHeader('Cache-Control', 'no-store'); return this.accounts.user(req) }
  @Get('modelos-ficha') async listSheetModels(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store')
    return this.sheetModels.list((await this.accounts.user(req)).id)
  }
  @Post('modelos-ficha')
  @UseInterceptors(FileFieldsInterceptor(sheetPageParts.map(name => ({ name, maxCount: 1 })), {
    limits: { fileSize: MAX_IMAGE_BYTES, files: sheetPageParts.length, fields: 3, fieldSize: MAX_SHEET_BYTES },
  }))
  async createSheetModel(@Req() req: Request, @Body() body: Record<string, unknown>, @UploadedFiles() files?: CharacterFiles) {
    this.accounts.mutation(req)
    return this.sheetModels.create((await this.accounts.user(req)).id, body, files)
  }
  @Get('modelos-ficha/:id') async sheetModel(@Req() req: Request, @Param('id') id: string, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store')
    return this.sheetModels.detail((await this.accounts.user(req)).id, id)
  }
  @Get('modelos-ficha/:id/fundos/:pageId')
  async sheetModelBackground(@Req() req: Request, @Param('id') id: string, @Param('pageId') pageId: string, @Res({ passthrough: true }) res: Response) {
    const { filename, file } = await this.sheetModels.background((await this.accounts.user(req)).id, id, pageId)
    const extension = filename.split('.').pop()
    res.setHeader('Content-Type', extension === 'jpg' ? 'image/jpeg' : `image/${extension}`)
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    return new StreamableFile(file.createReadStream())
  }
  @Post('auth/register') async register(@Body() body: unknown, @Req() req: Request) {
    this.accounts.mutation(req, true)
    const name = field(body, 'name', 2, 80)
    const email = field(body, 'email', 3, 254).toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('Informe um e-mail válido.')
    if (email === systemEmail) throw new ConflictException('Este e-mail já está cadastrado. Entre na sua conta.')
    const invitation = body && typeof body === 'object' ? (body as Record<string, unknown>).invitation : undefined
    const client = await this.db.pool.connect()
    try {
      await client.query('BEGIN')
      await client.query('INSERT INTO users(id,name,email) VALUES($1,$2,$3) ON CONFLICT(email) DO NOTHING', [randomUUID(), name, email])
      const { rows } = await client.query('SELECT id,password_hash FROM users WHERE email=$1 FOR UPDATE', [email])
      if (rows[0].password_hash) throw new ConflictException('Este e-mail já está cadastrado. Entre na sua conta.')
      const token = randomBytes(32).toString('hex')
      await client.query(`INSERT INTO password_setup_tokens VALUES($1,$2,now()+interval '48 hours')
        ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash, expires_at=excluded.expires_at`, [digest(token), rows[0].id])
      await this.mailer.firstAccess(email, token, typeof invitation === 'string' ? invitation : undefined)
      await client.query('COMMIT')
      return { message: 'Enviamos um link para seu e-mail. Defina sua senha em até 2 dias para acessar sua conta.' }
    } catch (error) { await client.query('ROLLBACK'); throw error }
    finally { client.release() }
  }
  @Post('auth/forgot-password') async forgotPassword(@Body() body: unknown, @Req() req: Request) {
    this.accounts.mutation(req, true)
    const email = field(body, 'email', 3, 254).toLowerCase()
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('Informe um e-mail válido.')
    const client = await this.db.pool.connect()
    try {
      await client.query('BEGIN')
      const { rows } = await client.query('SELECT id FROM users WHERE email=$1 AND password_hash IS NOT NULL AND NOT is_system FOR UPDATE', [email])
      if (rows[0]) {
        const token = randomBytes(32).toString('hex')
        await client.query(`INSERT INTO password_reset_tokens VALUES($1,$2,now()+interval '1 hour')
          ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash, expires_at=excluded.expires_at`, [digest(token), rows[0].id])
        await this.mailer.passwordReset(email, token)
      }
      await client.query('COMMIT')
      return { message: 'Se houver uma conta ativada com este e-mail, você receberá um link para redefinir sua senha. Verifique sua caixa de entrada.' }
    } catch (error) { await client.query('ROLLBACK'); throw error }
    finally { client.release() }
  }
  @Post('auth/first-access') async firstAccess(@Body() body: unknown, @Req() req: Request) {
    return this.setPassword(body, req, false)
  }
  @Post('auth/reset-password') async resetPassword(@Body() body: unknown, @Req() req: Request) {
    return this.setPassword(body, req, true)
  }
  private async setPassword(body: unknown, req: Request, reset: boolean) {
    this.accounts.mutation(req, true)
    const token = field(body, 'token', 64, 64)
    if (!/^[a-f0-9]{64}$/.test(token)) throw new BadRequestException('Link inválido, expirado ou já utilizado.')
    const password = field(body, 'password', 10, 128, false)
    const confirmation = field(body, 'confirmation', 10, 128, false)
    if (password !== confirmation) throw new BadRequestException('As senhas não conferem.')
    const salt = randomBytes(16).toString('hex')
    const hash = await derive(password, salt, 64) as Buffer
    const client = await this.db.pool.connect()
    const table = reset ? 'password_reset_tokens' : 'password_setup_tokens'
    try {
      await client.query('BEGIN')
      // Lock user before token, matching registration lock order and avoiding resend deadlocks.
      await client.query(`SELECT id FROM users WHERE id=(SELECT user_id FROM ${table} WHERE token_hash=$1) FOR UPDATE`, [digest(token)])
      // DELETE serializes concurrent consumption: exactly one request obtains the token.
      const { rows } = await client.query(`DELETE FROM ${table} WHERE token_hash=$1 AND expires_at>now() RETURNING user_id`, [digest(token)])
      if (!rows[0]) throw new BadRequestException(reset ? 'Link inválido, expirado ou já utilizado. Solicite uma nova redefinição de senha.' : 'Link inválido, expirado ou já utilizado. Cadastre seu nome e e-mail novamente para receber outro link.')
      const updated = await client.query(`UPDATE users SET password_hash=$1 WHERE id=$2 AND NOT is_system AND password_hash IS ${reset ? 'NOT ' : ''}NULL RETURNING id`, [`${salt}:${hash.toString('hex')}`, rows[0].user_id])
      if (!updated.rowCount) throw new BadRequestException('Esta conta já foi ativada. Entre com sua senha.')
      await client.query('DELETE FROM sessions WHERE user_id=$1', [rows[0].user_id])
      await client.query('COMMIT')
      return { message: reset ? 'Senha redefinida! Entre com seu e-mail e sua nova senha.' : 'Senha definida! Entre com seu e-mail e sua nova senha.' }
    } catch (error) { await client.query('ROLLBACK'); throw error }
    finally { client.release() }
  }
  @Post('auth/login') async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.accounts.mutation(req, true)
    const email = field(body, 'email', 3, 254).toLowerCase()
    const password = field(body, 'password', 1, 128, false)
    const { rows } = await this.db.pool.query('SELECT * FROM users WHERE email=$1 AND NOT is_system', [email])
    const user = rows[0]
    const [salt, expected] = (user?.password_hash || `${'0'.repeat(32)}:${'0'.repeat(128)}`).split(':')
    const actual = await derive(password, salt, 64) as Buffer
    if (!user?.password_hash || !timingSafeEqual(actual, Buffer.from(expected, 'hex'))) throw new UnauthorizedException('E-mail ou senha incorretos.')
    await this.accounts.session(user.id, res)
    return { id: user.id, name: user.name, email: user.email }
  }
  @Post('auth/logout') async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    this.accounts.mutation(req)
    await this.db.pool.query('DELETE FROM sessions WHERE token_hash=$1', [digest(sessionToken(req))])
    cookie(res, '', 0); return { ok: true }
  }
  @Get('campaigns') async campaigns(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store')
    const user = await this.accounts.user(req)
    return (await this.db.pool.query(`SELECT c.*, CASE WHEN c.owner_id=$1 THEN 'mestre' ELSE 'jogador' END AS role,
      (SELECT count(*)::int FROM campaign_members m WHERE m.campaign_id=c.id)+1 AS participants
      ,COALESCE(personal.filename,shared.filename) AS cover, personal.filename IS NOT NULL AS own_cover
      FROM campaigns c
      LEFT JOIN campaign_covers personal ON personal.campaign_id=c.id AND personal.user_id=$1
      LEFT JOIN campaign_covers shared ON shared.campaign_id=c.id AND shared.user_id=c.owner_id
      WHERE c.owner_id=$1 OR EXISTS(SELECT 1 FROM campaign_members m WHERE m.campaign_id=c.id AND m.user_id=$1) ORDER BY c.created_at DESC`, [user.id])).rows
  }
  @Post('campaigns') async create(@Body() body: unknown, @Req() req: Request) {
    this.accounts.mutation(req)
    const user = await this.accounts.user(req)
    return (await this.db.pool.query('INSERT INTO campaigns(id,owner_id,name,description,system) VALUES($1,$2,$3,$4,$5) RETURNING *', [randomUUID(), user.id, field(body, 'name', 2, 100), field(body, 'description', 0, 1000), field(body, 'system', 2, 80)])).rows[0]
  }
  private async campaignAccess(id: string, req: Request) {
    const user = await this.accounts.user(req)
    if (!uuid.test(id)) throw new BadRequestException('Mesa inválida.')
    const { rows } = await this.db.pool.query(`SELECT c.id,c.name,c.system,c.owner_id,c.description FROM campaigns c
      WHERE c.id=$1 AND (c.owner_id=$2 OR EXISTS(SELECT 1 FROM campaign_members m WHERE m.campaign_id=c.id AND m.user_id=$2))`, [id, user.id])
    if (!rows[0]) throw new ForbiddenException('Você não participa desta mesa.')
    const master = rows[0].owner_id === user.id
    return { user, campaign: rows[0], master }
  }
  private async tableAccess(id: string, req: Request) {
    const access = await this.campaignAccess(id,req)
    const root = await this.scenes.active(id)
    return { ...access, ...await this.scenes.floors(root, access.user.id, access.master) }
  }

  private group(id: string, owner: string, viewer?: string) {
    return this.db.pool.query(`SELECT u.id,u.name,CASE WHEN u.id=$2 THEN 'mestre' ELSE 'jogador' END AS role,
      (u.id IS NOT DISTINCT FROM $3::uuid OR EXISTS (
        SELECT 1 FROM campaign_presence p JOIN sessions s ON s.token_hash=p.session_hash
        WHERE p.campaign_id=$1 AND s.user_id=u.id AND s.expires_at>now()
          AND p.seen_at > now()-interval '30 seconds'
      )) AS online
      FROM users u WHERE u.id=$2 OR EXISTS(SELECT 1 FROM campaign_members m WHERE m.campaign_id=$1 AND m.user_id=u.id)
      ORDER BY u.name,u.id`, [id,owner,viewer ?? null])
  }

  @Get('campaigns/:id/group')
  async campaignGroup(@Param('id') id: string, @Req() req: Request, @Res({passthrough:true}) res: Response) {
    res.setHeader('Cache-Control','no-store')
    const {campaign} = await this.campaignAccess(id,req)
    return (await this.group(id,campaign.owner_id)).rows
  }

  @Get('campaigns/:id/cover/:filename')
  async campaignCover(@Param('id') id: string, @Param('filename') filename: string, @Req() req: Request, @Res({passthrough:true}) res: Response) {
    const {user,campaign} = await this.campaignAccess(id,req)
    const allowed = await this.db.pool.query('SELECT 1 FROM campaign_covers WHERE campaign_id=$1 AND user_id IN ($2,$3) AND filename=$4',[id,user.id,campaign.owner_id,filename])
    if (!allowed.rowCount) throw new NotFoundException('Capa indisponível.')
    const file = await this.storage.read(campaign.owner_id,id,'outros',filename)
    const ext = filename.split('.').pop()
    res.setHeader('Content-Type',ext==='jpg'?'image/jpeg':`image/${ext}`)
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    return new StreamableFile(file.createReadStream())
  }

  @Post('campaigns/:id/cover')
  @UseInterceptors(FileInterceptor('image',{limits:{fileSize:MAX_IMAGE_BYTES,files:1,fields:0}}))
  async changeCover(@Param('id') id: string, @Req() req: Request, @UploadedFile() file?: Express.Multer.File) {
    return this.storeCover(id,req,file)
  }

  @Post('campaigns/:id/cover/remove')
  async removeCover(@Param('id') id: string, @Req() req: Request) {
    return this.storeCover(id,req,null)
  }

  private async storeCover(id: string, req: Request, file: Express.Multer.File | null | undefined) {
    this.accounts.mutation(req)
    const {user,campaign} = await this.campaignAccess(id,req)
    const client = await this.db.pool.connect()
    let filename: string | undefined
    let previous: string | undefined
    try {
      if (file !== null) filename = await this.storage.saveImage(campaign.owner_id,id,'outros',file)
      await client.query('BEGIN')
      await client.query('SELECT id FROM campaigns WHERE id=$1 FOR UPDATE',[id])
      const old = await client.query('DELETE FROM campaign_covers WHERE campaign_id=$1 AND user_id=$2 RETURNING filename',[id,user.id])
      previous = old.rows[0]?.filename
      if (filename) await client.query('INSERT INTO campaign_covers(campaign_id,user_id,filename) VALUES ($1,$2,$3)',[id,user.id,filename])
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      if (filename) await this.storage.remove(campaign.owner_id,id,'outros',filename)
      throw error
    } finally { client.release() }
    if (previous) await this.storage.remove(campaign.owner_id,id,'outros',previous)
    return {ok:true}
  }
  private messageCursor(value: unknown) {
    if (value === undefined) return null
    if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value) || BigInt(value) > 9223372036854775807n) {
      throw new BadRequestException('Cursor de mensagens inválido.')
    }
    return value
  }

  private async chatPage(id: string, viewer: string, master: boolean, before: string | null = null) {
    const { rows } = await this.db.pool.query(`
      SELECT m.id::text,m.content,m.roll,m.audience,m.created_at,u.name AS author,u.id AS user_id
      FROM tabletop_messages m JOIN users u ON u.id=m.user_id
      WHERE m.campaign_id=$1 AND ${visibleMessage} AND ($2::bigint IS NULL OR m.id<$2)
      ORDER BY m.id DESC LIMIT 51`, [id, before, viewer, master])
    return { messages: rows.slice(0, 50).reverse(), hasOlderMessages: rows.length > 50 }
  }

  @Get('campaigns/:id/tabletop/messages') async olderMessages(
    @Param('id') id: string, @Query('before') before: unknown, @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    res.setHeader('Cache-Control', 'no-store')
    const {user,master} = await this.campaignAccess(id, req)
    return this.chatPage(id, user.id, master, this.messageCursor(before))
  }

  @Post('campaigns/:id/tabletop/stairs')
  async stairs(@Param('id') id: string, @Req() req: Request, @Body() body: Record<string,unknown>) {
    this.accounts.mutation(req)
    const { root, scene, master } = await this.tableAccess(id,req)
    if (!master) throw new ForbiddenException('Somente o mestre pode editar escadas.')
    if (body?.sceneId !== scene.id) throw new ConflictException('O andar ativo mudou.')
    return this.scenes.setStair(root,scene,body)
  }

  @Post('campaigns/:id/tabletop/floor/create')
  async createFloor(@Param('id') id: string, @Req() req: Request, @Body() body: {rootId?: string}) {
    this.accounts.mutation(req)
    const {root, user, master} = await this.tableAccess(id,req)
    if (!master) throw new ForbiddenException('Somente o mestre pode criar andares.')
    if (body?.rootId !== root.id) throw new ConflictException('O cenário ativo mudou.')
    return this.scenes.createFloor(root,user.id)
  }

  @Post('campaigns/:id/tabletop/floor/remove')
  async removeFloor(@Param('id') id: string, @Req() req: Request, @Body() body: {sceneId?: string}) {
    this.accounts.mutation(req)
    const {root,scene,master,campaign} = await this.tableAccess(id,req)
    if (!master) throw new ForbiddenException('Somente o mestre pode excluir andares.')
    if (body?.sceneId !== scene.id) throw new ConflictException('O andar ativo mudou.')
    if (!scene.floor_parent) throw new BadRequestException('O primeiro andar é a base do cenário.')
    const client = await this.db.pool.connect()
    const files: string[] = []
    try {
      await client.query('BEGIN')
      await client.query('SELECT id FROM campaigns WHERE id=$1 FOR UPDATE',[id])
      const floor = await client.query('SELECT background_file FROM tabletop_scenes WHERE id=$1 AND floor_parent=$2 FOR UPDATE',[scene.id,root.id])
      if (!floor.rowCount) throw new ConflictException('Andar já excluído.')
      const objects = await client.query('SELECT filename FROM tabletop_objects WHERE scene_id=$1',[scene.id])
      files.push(floor.rows[0].background_file,...objects.rows.map(item=>item.filename))
      await client.query('DELETE FROM tabletop_floor_views WHERE root_id=$1 AND floor_number=$2',[root.id,scene.floor_number])
      await client.query('DELETE FROM tabletop_scenes WHERE id=$1 AND floor_parent=$2',[scene.id,root.id])
      await client.query('COMMIT')
    } catch (error) {
      await client.query('ROLLBACK')
      throw error
    } finally { client.release() }
    for (const filename of files.filter(Boolean)) {
      try { await this.storage.remove(campaign.owner_id,id,'cenarios',filename) }
      catch { console.warn('Não foi possível limpar uma imagem do andar excluído.') }
    }
    return {ok:true}
  }

  @Post('campaigns/:id/tabletop/floor')
  async floor(@Param('id') id: string, @Req() req: Request, @Body() body: { rootId?: string; floor?: unknown }) {
    this.accounts.mutation(req)
    const { root, user, createdLevels, levels } = await this.tableAccess(id, req)
    if (body?.rootId !== root.id) throw new ConflictException('O cenário ativo mudou.')
    return this.scenes.selectFloor(root, user.id, createdLevels ?? levels, body.floor)
  }

  @Post('campaigns/:id/tabletop/pings')
  async ping(@Param('id') id: string, @Req() req: Request, @Body() body: { sceneId?: unknown; x?: unknown; y?: unknown }) {
    this.accounts.mutation(req)
    const { user, scene } = await this.tableAccess(id, req)
    return this.pings.send(scene, user, body)
  }

  @Get('campaigns/:id/tabletop') async tabletop(@Param('id') id: string, @Query('after') after: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    res.setHeader('Cache-Control', 'no-store')
    const access = await this.tableAccess(id, req)
    const cursor = this.messageCursor(after)
    // Reuse the live tabletop poll. Opening the dashboard alone never marks a member online.
    await this.db.pool.query(`INSERT INTO campaign_presence(campaign_id,session_hash)
      SELECT $1,token_hash FROM sessions WHERE token_hash=$2 AND expires_at>now()
      ON CONFLICT (campaign_id,session_hash) DO UPDATE SET seen_at=now()
        WHERE campaign_presence.seen_at<now()-interval '8 seconds'`,[id,digest(sessionToken(req))])
    const floorIds = [...access.below.map(level => level.id), access.scene.id]
    const [stairs, sceneList, tokens, chat, members, objects, folders, characters, characterFolders] = await Promise.all([
      this.db.pool.query(`SELECT col,row_index AS row,s.floor_number AS destination FROM tabletop_stairs
        JOIN tabletop_scenes s ON s.id=destination WHERE scene_id=$1`, [access.scene.id]),
      this.db.pool.query('SELECT * FROM tabletop_scenes WHERE campaign_id=$1 AND floor_parent IS NULL AND ($2::boolean OR id=$3) ORDER BY created_at,id', [id, access.master, access.root.id]),
      this.db.pool.query(`SELECT stair.destination,t.scene_id,t.id,t.character_id,t.owner_id,t.name,t.color,t.x,t.y,t.width,t.height,t.rotation,t.layer,c.token_file,t.settings,
        CASE WHEN t.settings ?| array['defenseFieldId','observationFieldId'] OR jsonb_path_exists(t.settings,'$.bars[*] ? (exists(@.valueFieldId) || exists(@.maxFieldId))')
          THEN c.sheet END AS linked_sheet, t.defense, t.observation
        FROM tabletop_tokens t JOIN tabletop_characters c ON c.id=t.character_id AND c.campaign_id=t.campaign_id
        JOIN tabletop_scenes grid ON grid.id=t.scene_id ${stairJoin}
        WHERE t.campaign_id=$1 AND (t.scene_id=ANY($2::uuid[]) OR stair.destination=ANY($2::uuid[])) AND ($3::boolean OR t.layer<>'mestre')
        ORDER BY t.created_at,t.id`, [id,floorIds,access.master]),
      cursor === null ? this.chatPage(id,access.user.id,access.master) : this.db.pool.query(`
        SELECT m.id::text,m.content,m.roll,m.audience,m.created_at,u.name AS author,u.id AS user_id
        FROM tabletop_messages m JOIN users u ON u.id=m.user_id
        WHERE m.campaign_id=$1 AND ${visibleMessage} AND m.id>$2 ORDER BY m.id`, [id,cursor,access.user.id,access.master])
        .then(({ rows }) => ({ messages: rows })),
      this.group(id,access.campaign.owner_id,access.user.id),
      this.db.pool.query("SELECT scene_id,id,name,layer,x,y,width,height,rotation,light FROM tabletop_objects WHERE campaign_id=$1 AND scene_id=ANY($2::uuid[]) AND ($3::boolean OR layer<>'mestre') ORDER BY created_at,id",[id,floorIds,access.master]),
      this.db.pool.query('SELECT id,name FROM tabletop_scene_folders WHERE campaign_id=$1 AND $2::boolean ORDER BY lower(name),id',[id,access.master]),
      this.db.pool.query('SELECT * FROM tabletop_characters WHERE campaign_id=$1 AND ($2::boolean OR owner_id=$3 OR $3=ANY(visible_to)) ORDER BY created_at,id',[id,access.master,access.user.id]),
      this.db.pool.query(`SELECT f.id,f.name FROM tabletop_character_folders f WHERE f.campaign_id=$1
        AND ($2::boolean OR EXISTS(SELECT 1 FROM tabletop_characters c WHERE c.folder_id=f.id
        AND (c.owner_id=$3 OR $3=ANY(c.visible_to)))) ORDER BY lower(f.name),f.id`,[id,access.master,access.user.id]),
    ])
    const renderFloor = async (floor: typeof access.scene) => {
      const onFloor = tokens.rows.filter(token => token.scene_id === floor.id || token.destination === floor.id)
      const floorObjects = objects.rows.filter(object => object.scene_id === floor.id)
      const view = tokenVisibility(onFloor, floor, access.user.id, access.master, undefined, floorObjects)
      const fog = view.restricted ? {
        explored: await exploration(this.db.pool, floor, access.user.id, view),
        view,
      } : undefined
      const visibleTokens = onFloor.filter(token => tokenPointVisible(token, view)).map(({ scene_id, destination, token_file, linked_sheet, settings, defense, observation, ...token }) => {
        const resolve = tokenFieldResolver(linked_sheet)
        const bars = resolvedBars(settings.bars ?? [], resolve)
        const privileged = access.master || token.owner_id === access.user.id
        const { defenseFieldId, observationFieldId, ...publicSettings } = settings
        const editable = access.master || (token.owner_id === access.user.id && token.layer === 'geral')
        return {
          ...token,
          defense: privileged || settings.privateDefense === false ? resolve(defenseFieldId, defense) : null,
          observation: privileged ? resolve(observationFieldId, observation) : null,
          settings: editable ? settings : { ...publicSettings, bars },
          display_bars: bars,
          token_url: token_file ? `/api/campaigns/${id}/tabletop/characters/${token.character_id}/images/token/${token_file}` : null,
        }
      })
      const images = floorObjects
        .map(({scene_id,...object}) => ({...object,image_url:`/api/campaigns/${id}/tabletop/objects/${object.id}/image`}))
      return { tokens: visibleTokens, objects: images, fog }
    }
    const { tokens: visibleTokens, objects: visibleObjects, fog } = await renderFloor(access.scene)
    const visibleStairs = stairs.rows.filter(({col,row}) => !fog || tokenPointVisible({
      x: (col + 0.5) * access.scene.cell_size, y: (row + 0.5) * access.scene.cell_size,
    }, fog.view))
    const below = await Promise.all(access.below.map(async floor => ({
      id: floor.id, floor_number: floor.floor_number, background_url: this.scenes.present(floor).background_url,
      background_transform: floor.background_transform, barriers: floor.barriers, ...await renderFloor(floor),
    })))
    return { characters:characters.rows.map(character=>this.characters.present(character, { editable: access.master || character.owner_id === access.user.id, master: access.master })), character_folders:characterFolders.rows, folders:folders.rows, campaign: access.campaign, user: access.user, role: access.master ? 'mestre' : 'jogador', scene: { ...this.scenes.present(access.scene), stairs: visibleStairs, createdLevels: access.createdLevels, levels: access.levels, below, pings: this.pings.list(access.scene.id), barriers:access.scene.barriers, undoBarrier: access.master ? access.scene.barrier_undo.at(-1)?.id : undefined, fog }, scenes: sceneList.rows.map(scene => this.scenes.present(scene)), tokens: visibleTokens, objects: visibleObjects, ...chat, members: members.rows }
  }
  @Post('campaigns/:id/tabletop/settings') async tableSettings(@Param('id') id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    this.accounts.mutation(req)
    const access = await this.tableAccess(id, req)
    if (!access.master) throw new ForbiddenException('Somente o mestre pode configurar o grid.')
    return this.scenes.update(id,access.root.id,body)
  }
  @Post('campaigns/:id/tabletop/scenes') async createScene(@Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    this.accounts.mutation(req)
    const access = await this.tableAccess(id,req)
    if (!access.master) throw new ForbiddenException('Somente o mestre pode criar cenários.')
    const name = field(body,'name',1,100)
    const light = ambientLight((body as Record<string,unknown>).ambient_light)
    const fog = (body as Record<string,unknown>).battle_fog
    if (fog !== undefined && typeof fog !== 'boolean') throw new BadRequestException('Névoa de batalha inválida.')
    const size=sceneSize(body as Record<string,unknown>,{width:3200,height:2200})
    const folder=await this.scenes.folderId(id,(body as Record<string,unknown>)?.folder_id)
    const cell=integer((body as Record<string,unknown>)?.cell_size??64,32,128,'Tamanho do grid')
    try {
      const result = await this.db.pool.query('INSERT INTO tabletop_scenes(id,campaign_id,name,width,height,cell_size,folder_id,battle_fog,ambient_light) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *',[randomUUID(),id,name,size.width,size.height,cell,folder,fog ?? false,light ?? 'bright'])
      return this.scenes.present(result.rows[0])
    } catch(error) { if((error as {code?:string}).code==='23505') throw new ConflictException('Já existe um cenário com esse nome nesta mesa.');sceneError(error) }
  }
  @Post('campaigns/:id/tabletop/folders') async createFolder(@Param('id') id:string,@Body() body:unknown,@Req() req:Request){
    this.accounts.mutation(req);const access=await this.tableAccess(id,req)
    if(!access.master)throw new ForbiddenException('Somente o mestre pode organizar cenários.')
    const name=field(body,'name',1,100)
    try{const result=await this.db.pool.query('INSERT INTO tabletop_scene_folders(id,campaign_id,name) VALUES($1,$2,$3) RETURNING id,name',[randomUUID(),id,name]);return result.rows[0]}
    catch(error){if((error as {code?:string}).code==='23505')throw new ConflictException('Já existe uma pasta com esse nome nesta mesa.');throw error}
  }
  @Post('campaigns/:id/tabletop/folders/:folderId/settings') async renameFolder(@Param('id') id:string,@Param('folderId') folderId:string,@Body() body:unknown,@Req() req:Request){
    this.accounts.mutation(req);const access=await this.tableAccess(id,req)
    if(!access.master)throw new ForbiddenException('Somente o mestre pode organizar cenários.')
    await this.scenes.folderId(id,folderId);const name=field(body,'name',1,100)
    try{const result=await this.db.pool.query('UPDATE tabletop_scene_folders SET name=$1 WHERE id=$2 AND campaign_id=$3 RETURNING id',[name,folderId,id]);if(!result.rowCount)throw new NotFoundException('Pasta não encontrada.');return {ok:true}}
    catch(error){if((error as {code?:string}).code==='23505')throw new ConflictException('Já existe uma pasta com esse nome nesta mesa.');throw error}
  }
  @Post('campaigns/:id/tabletop/folders/:folderId/remove') async removeFolder(@Param('id') id:string,@Param('folderId') folderId:string,@Req() req:Request){
    this.accounts.mutation(req);const access=await this.tableAccess(id,req)
    if(!access.master)throw new ForbiddenException('Somente o mestre pode organizar cenários.')
    await this.scenes.folderId(id,folderId)
    const result=await this.db.pool.query('DELETE FROM tabletop_scene_folders WHERE id=$1 AND campaign_id=$2 RETURNING id',[folderId,id])
    if(!result.rowCount)throw new NotFoundException('Pasta não encontrada.')
    return {ok:true}
  }
  @Post('campaigns/:id/tabletop/scenes/:sceneId/folder') async moveSceneFolder(@Param('id') id:string,@Param('sceneId') sceneId:string,@Body() body:Record<string,unknown>,@Req() req:Request){
    this.accounts.mutation(req);const access=await this.tableAccess(id,req)
    if(!access.master)throw new ForbiddenException('Somente o mestre pode organizar cenários.')
    await this.scenes.find(id,sceneId)
    if(body.folder_id===undefined)throw new BadRequestException('Selecione uma pasta ou Sem pasta.')
    const folder=await this.scenes.folderId(id,body.folder_id)
    try{const result=await this.db.pool.query('UPDATE tabletop_scenes SET folder_id=$1 WHERE id=$2 AND campaign_id=$3 RETURNING id',[folder,sceneId,id]);if(!result.rowCount)throw new NotFoundException('Cenário não encontrado.')}catch(error){sceneError(error)}
    return {ok:true}
  }
  @Post('campaigns/:id/tabletop/scenes/:sceneId/settings') async updateScene(@Param('id') id: string, @Param('sceneId') sceneId: string, @Body() body: Record<string,unknown>, @Req() req: Request) {
    this.accounts.mutation(req)
    const access = await this.tableAccess(id,req)
    if (!access.master) throw new ForbiddenException('Somente o mestre pode configurar cenários.')
    return this.scenes.update(id,sceneId,body)
  }
  @Post('campaigns/:id/tabletop/scenes/:sceneId/activate') async activateScene(@Param('id') id: string, @Param('sceneId') sceneId: string, @Req() req: Request) {
    this.accounts.mutation(req)
    const access = await this.tableAccess(id,req)
    if (!access.master) throw new ForbiddenException('Somente o mestre pode exibir outro cenário.')
    if ((await this.scenes.find(id,sceneId)).floor_parent) throw new BadRequestException('Escolha um cenário.')
    await this.db.pool.query('UPDATE tabletop_active_scenes SET scene_id=$1 WHERE campaign_id=$2',[sceneId,id])
    return { ok:true }
  }
  @Post('campaigns/:id/tabletop/scenes/:sceneId/background')
  @UseInterceptors(FileInterceptor('image',{ limits: { fileSize: MAX_IMAGE_BYTES, files:1, fields:0 } }))
  async uploadBackground(@Param('id') id: string, @Param('sceneId') sceneId: string, @UploadedFile() file: Express.Multer.File | undefined, @Req() req: Request) {
    this.accounts.mutation(req)
    const access = await this.tableAccess(id,req)
    if (!access.master) throw new ForbiddenException('Somente o mestre pode enviar imagens de cenários.')
    await this.scenes.find(id,sceneId)
    const filename = await this.storage.saveImage(access.campaign.owner_id,id,'cenarios',file)
    const client = await this.db.pool.connect().catch(async error => {
      await this.storage.remove(access.campaign.owner_id,id,'cenarios',filename)
      throw error
    })
    let previous: string | null = null
    try {
      await client.query('BEGIN')
      const locked = await client.query('SELECT background_file FROM tabletop_scenes WHERE id=$1 AND campaign_id=$2 FOR UPDATE',[sceneId,id])
      if (!locked.rowCount) throw new NotFoundException('Cenário não encontrado.')
      previous = locked.rows[0].background_file
      await client.query('UPDATE tabletop_scenes SET background_file=$1,background_transform=NULL WHERE id=$2',[filename,sceneId])
      await client.query('COMMIT')
    } catch(error) { await client.query('ROLLBACK'); await this.storage.remove(access.campaign.owner_id,id,'cenarios',filename); throw error }
    finally { client.release() }
    if (previous) await this.storage.remove(access.campaign.owner_id,id,'cenarios',previous)
    return { ok:true }
  }
  @Get('campaigns/:id/tabletop/scenes/:sceneId/background/:filename') async sceneBackground(@Param('id') id: string, @Param('sceneId') sceneId: string, @Param('filename') filename: string, @Req() req: Request, @Res({passthrough:true}) res: Response) {
    const access = await this.tableAccess(id,req)
    const scene = await this.scenes.find(id,sceneId)
    if (!access.master && access.scene.id !== scene.id && !access.below.some(level => level.id === scene.id)) throw new ForbiddenException('Este cenário ainda não está em exibição.')
    if (!scene.background_file || scene.background_file !== filename) throw new NotFoundException('Imagem não encontrada.')
    const file = await this.storage.read(access.campaign.owner_id,id,'cenarios',filename)
    const extension = filename.split('.').pop()
    res.setHeader('Content-Type',extension === 'jpg' ? 'image/jpeg' : `image/${extension}`)
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    return new StreamableFile(file.createReadStream())
  }
  @Post('campaigns/:id/tabletop/scenes/:sceneId/remove') async removeScene(@Param('id') id: string,@Param('sceneId') sceneId: string,@Req() req: Request) {
    this.accounts.mutation(req);const access=await this.tableAccess(id,req)
    if(!access.master) throw new ForbiddenException('Somente o mestre pode excluir cenários.')
    if ((await this.scenes.find(id,sceneId)).floor_parent) throw new BadRequestException('Escolha um cenário.')
    const client=await this.db.pool.connect()
    const files:string[]=[]
    try{
      await client.query('BEGIN');await client.query('SELECT id FROM campaigns WHERE id=$1 FOR UPDATE',[id])
      const remaining=await client.query('SELECT id FROM tabletop_scenes WHERE campaign_id=$1 AND floor_parent IS NULL AND id<>$2 ORDER BY created_at,id',[id,sceneId])
      if(!remaining.rowCount) throw new ConflictException('A mesa precisa ter pelo menos um cenário.')
      await client.query('UPDATE tabletop_active_scenes SET scene_id=$1 WHERE campaign_id=$2 AND scene_id=$3',[remaining.rows[0].id,id,sceneId])
      const assets=await client.query('SELECT background_file AS filename FROM tabletop_scenes WHERE id=$1 OR floor_parent=$1 UNION ALL SELECT filename FROM tabletop_objects WHERE scene_id IN (SELECT id FROM tabletop_scenes WHERE id=$1 OR floor_parent=$1)',[sceneId])
      files.push(...assets.rows.map(row=>row.filename).filter(Boolean))
      await client.query('DELETE FROM tabletop_scenes WHERE id=$1 AND campaign_id=$2',[sceneId,id]);await client.query('COMMIT')
      for(const filename of files)try{await this.storage.remove(access.campaign.owner_id,id,'cenarios',filename)}catch{console.warn('Não foi possível limpar uma imagem do cenário excluído.')}
      return {ok:true}
    }catch(error){await client.query('ROLLBACK');throw error}finally{client.release()}
  }
  @Post('campaigns/:id/tabletop/scenes/:sceneId/background/transform') async transformBackground(@Param('id') id:string,@Param('sceneId') sceneId:string,@Body() body:Record<string,unknown>,@Req() req:Request){
    this.accounts.mutation(req);const access=await this.tableAccess(id,req)
    if(!access.master)throw new ForbiddenException('Somente o mestre pode redimensionar imagens.')
    const scene=await this.scenes.find(id,sceneId);if(!scene.background_file)throw new BadRequestException('Este cenário não possui imagem de fundo.')
    const size=sceneSize(body,scene,'scene_'),rect=bounds(body,size),cell=integer(body.scene_cell_size??scene.cell_size,32,128,'Tamanho do grid')
    try{await this.db.pool.query('UPDATE tabletop_scenes SET background_transform=CASE WHEN id=$2 THEN $1::jsonb ELSE background_transform END,width=$3,height=$4,cell_size=$5 WHERE id=$6 OR floor_parent=$6',[JSON.stringify(rect),sceneId,size.width,size.height,cell,scene.floor_parent??scene.id])}catch(error){sceneError(error)}return {ok:true}
  }
  @Post('campaigns/:id/tabletop/tokens/:tokenId/layer') async tokenLayer(@Param('id') id:string,@Param('tokenId') tokenId:string,@Body() body:Record<string,unknown>,@Req() req:Request){
    this.accounts.mutation(req);const access=await this.tableAccess(id,req)
    if(!access.master)throw new ForbiddenException('Somente o mestre pode alterar camadas.')
    if(!uuid.test(tokenId))throw new BadRequestException('Token inválido.')
    const result=await this.db.pool.query('UPDATE tabletop_tokens SET layer=$1 WHERE id=$2 AND campaign_id=$3 AND scene_id=$4 RETURNING id',[layer(body?.layer),tokenId,id,access.scene.id])
    if(!result.rowCount)throw new NotFoundException('Token não encontrado.');return {ok:true}
  }
  @Get('campaigns/:id/tabletop/object-library')
  async libraryItems(@Param('id') id:string,@Req() req:Request,@Res({passthrough:true}) res:Response) {
    res.setHeader('Cache-Control','private, no-store')
    return this.library.list(await this.tableAccess(id,req))
  }
  @Post('campaigns/:id/tabletop/object-library')
  @UseInterceptors(FileInterceptor('image',{limits:{fileSize:MAX_IMAGE_BYTES,files:1,fields:1}}))
  async addLibraryItem(@Param('id') id:string,@Body() body:Record<string,unknown>,@UploadedFile() file:Express.Multer.File|undefined,@Req() req:Request) {
    this.accounts.mutation(req)
    return this.library.add(await this.tableAccess(id,req),body,file)
  }
  @Get('campaigns/:id/tabletop/object-library/:itemId/image')
  async libraryImage(@Param('id') id:string,@Param('itemId') itemId:string,@Req() req:Request,@Res({passthrough:true}) res:Response) {
    const {file,extension}=await this.library.image(await this.tableAccess(id,req),itemId)
    res.setHeader('Content-Type',extension==='jpg'?'image/jpeg':`image/${extension}`)
    res.setHeader('Cache-Control','private, no-store')
    res.setHeader('X-Content-Type-Options','nosniff')
    return new StreamableFile(file.createReadStream())
  }
  @Post('campaigns/:id/tabletop/object-library/:itemId/place')
  async placeLibraryItem(@Param('id') id:string,@Param('itemId') itemId:string,@Body() body:Record<string,unknown>,@Req() req:Request) {
    this.accounts.mutation(req)
    return this.library.place(await this.tableAccess(id,req),itemId,body)
  }
  @Post('campaigns/:id/tabletop/object-library/:itemId/remove')
  async removeLibraryItem(@Param('id') id:string,@Param('itemId') itemId:string,@Req() req:Request) {
    this.accounts.mutation(req)
    return this.library.remove(await this.tableAccess(id,req),itemId)
  }
  @Post('campaigns/:id/tabletop/object-library/:itemId/settings')
  async configureLibraryItem(@Param('id') id:string,@Param('itemId') itemId:string,@Body() body:Record<string,unknown>,@Req() req:Request) {
    this.accounts.mutation(req)
    return this.library.configure(await this.tableAccess(id,req),itemId,body,true)
  }
  @Post('campaigns/:id/tabletop/objects/:itemId/settings')
  async configureObject(@Param('id') id:string,@Param('itemId') itemId:string,@Body() body:Record<string,unknown>,@Req() req:Request) {
    this.accounts.mutation(req)
    return this.library.configure(await this.tableAccess(id,req),itemId,body,false)
  }
  @Post('campaigns/:id/tabletop/objects')
  @UseInterceptors(FileInterceptor('image',{limits:{fileSize:MAX_IMAGE_BYTES,files:1,fields:2}}))
  async addObject(@Param('id') id:string,@Body() body:Record<string,unknown>,@UploadedFile() file:Express.Multer.File|undefined,@Req() req:Request){
    this.accounts.mutation(req);const access=await this.tableAccess(id,req)
    if(!access.master)throw new ForbiddenException('Somente o mestre pode adicionar objetos.')
    const targetLayer=layer(body?.layer),name=field(body,'name',1,100)
    const filename=await this.storage.saveImage(access.campaign.owner_id,id,'cenarios',file)
    const dimensions=imageSize(file!.buffer),scale=Math.min(Math.min(640,access.scene.width)/dimensions.width!,Math.min(440,access.scene.height)/dimensions.height!,1)
    try{await this.db.pool.query('INSERT INTO tabletop_objects(id,campaign_id,scene_id,name,layer,filename,x,y,width,height) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[randomUUID(),id,access.scene.id,name,targetLayer,filename,Math.min(1000,Math.max(0,access.scene.width-Math.max(8,dimensions.width!*scale))),Math.min(700,Math.max(0,access.scene.height-Math.max(8,dimensions.height!*scale))),Math.max(8,dimensions.width!*scale),Math.max(8,dimensions.height!*scale)])}
    catch(error){await this.storage.remove(access.campaign.owner_id,id,'cenarios',filename);sceneError(error)}return {ok:true}
  }
  @Post('campaigns/:id/tabletop/objects/:objectId/transform') async transformObject(@Param('id') id:string,@Param('objectId') objectId:string,@Body() body:Record<string,unknown>,@Req() req:Request){
    this.accounts.mutation(req);const access=await this.tableAccess(id,req)
    if(!access.master)throw new ForbiddenException('Somente o mestre pode editar objetos.')
    if(!uuid.test(objectId))throw new BadRequestException('Objeto inválido.')
    const size=sceneSize(body,access.scene,'scene_'),rect=bounds(body,size),cell=integer(body.scene_cell_size??access.scene.cell_size,32,128,'Tamanho do grid')
    const client=await this.db.pool.connect()
    try{
    await client.query('BEGIN')
    await client.query('UPDATE tabletop_scenes SET width=$1,height=$2,cell_size=$4 WHERE id=$3 OR floor_parent=$3',[size.width,size.height,access.root.id,cell])
    const result=await client.query('UPDATE tabletop_objects SET x=$1,y=$2,width=$3,height=$4,rotation=$9,layer=COALESCE($5,layer) WHERE id=$6 AND campaign_id=$7 AND scene_id=$8 RETURNING id',[rect.x,rect.y,rect.width,rect.height,body.layer===undefined?null:layer(body.layer),objectId,id,access.scene.id,rect.rotation])
    if(!result.rowCount)throw new NotFoundException('Objeto não encontrado.');await client.query('COMMIT');return {ok:true}
    }catch(error){await client.query('ROLLBACK');sceneError(error)}finally{client.release()}
  }
  @Post('campaigns/:id/tabletop/objects/:objectId/remove') async removeObject(@Param('id') id:string,@Param('objectId') objectId:string,@Req() req:Request){
    this.accounts.mutation(req);const access=await this.tableAccess(id,req)
    if(!access.master)throw new ForbiddenException('Somente o mestre pode excluir objetos.')
    if(!uuid.test(objectId))throw new BadRequestException('Objeto inválido.')
    const result=await this.db.pool.query('DELETE FROM tabletop_objects WHERE id=$1 AND campaign_id=$2 AND scene_id=$3 RETURNING filename',[objectId,id,access.scene.id])
    if(!result.rowCount)throw new NotFoundException('Objeto não encontrado.')
    try{await this.storage.remove(access.campaign.owner_id,id,'cenarios',result.rows[0].filename)}catch{console.warn('Não foi possível limpar a imagem do objeto excluído.')}
    return {ok:true}
  }
  @Get('campaigns/:id/tabletop/objects/:objectId/image') async objectImage(@Param('id') id:string,@Param('objectId') objectId:string,@Req() req:Request,@Res({passthrough:true}) res:Response){
    const access=await this.tableAccess(id,req)
    if(!uuid.test(objectId))throw new NotFoundException('Imagem não encontrada.')
    const {rows}=await this.db.pool.query("SELECT filename FROM tabletop_objects WHERE id=$1 AND campaign_id=$2 AND ($3::boolean OR (scene_id=ANY($4::uuid[]) AND layer<>'mestre'))",[objectId,id,access.master,[access.scene.id,...access.below.map(level=>level.id)]])
    if(!rows[0])throw new NotFoundException('Imagem não encontrada.')
    const file=await this.storage.read(access.campaign.owner_id,id,'cenarios',rows[0].filename)
    const ext=rows[0].filename.split('.').pop();res.setHeader('Content-Type',ext==='jpg'?'image/jpeg':`image/${ext}`);res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');return new StreamableFile(file.createReadStream())
  }
  @Get('campaigns/:id/tabletop/presentations') async presentations(@Param('id') id:string,@Query('after') after:unknown,@Req() req:Request,@Res({passthrough:true}) res:Response){
    res.setHeader('Cache-Control','no-store')
    return this.characters.presentationEvents(await this.tableAccess(id,req),after)
  }
  @Post('campaigns/:id/tabletop/characters/:characterId/present') async presentCharacter(@Param('id') id:string,@Param('characterId') characterId:string,@Req() req:Request){
    this.accounts.mutation(req)
    return this.characters.showCard(await this.tableAccess(id,req),characterId)
  }
  @Post('campaigns/:id/tabletop/character-folders') async createCharacterFolder(@Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    this.accounts.mutation(req)
    if (!(await this.tableAccess(id, req)).master) throw new ForbiddenException('Somente o mestre pode organizar personagens.')
    const name = field(body, 'name', 1, 100)
    try {
      const { rows } = await this.db.pool.query('INSERT INTO tabletop_character_folders(id,campaign_id,name) VALUES($1,$2,$3) RETURNING id,name',[randomUUID(),id,name])
      return rows[0]
    } catch (error) {
      if ((error as {code?: string}).code === '23505') throw new ConflictException('Já existe uma pasta de personagens com esse nome.')
      throw error
    }
  }
  @Post('campaigns/:id/tabletop/character-folders/:folderId/remove') async removeCharacterFolder(@Param('id') id: string, @Param('folderId') folderId: string, @Req() req: Request) {
    this.accounts.mutation(req)
    if (!(await this.tableAccess(id, req)).master) throw new ForbiddenException('Somente o mestre pode organizar personagens.')
    if (!uuid.test(folderId)) throw new BadRequestException('Pasta inválida.')
    const result = await this.db.pool.query('DELETE FROM tabletop_character_folders WHERE campaign_id=$1 AND id=$2',[id,folderId])
    if (!result.rowCount) throw new NotFoundException('Pasta não encontrada nesta campanha.')
    return { ok: true }
  }
  @Post('campaigns/:id/tabletop/characters/:characterId/folder') async moveCharacterFolder(@Param('id') id: string, @Param('characterId') characterId: string, @Body() body: Record<string,unknown>, @Req() req: Request) {
    this.accounts.mutation(req)
    if (!(await this.tableAccess(id, req)).master) throw new ForbiddenException('Somente o mestre pode organizar personagens.')
    return this.characters.moveFolder(id, characterId, body?.folder_id)
  }
  @Post('campaigns/:id/tabletop/characters')
  @UseInterceptors(FileFieldsInterceptor(characterImageParts,{limits:{fileSize:MAX_IMAGE_BYTES,files:characterImageParts.length,fields:10,fieldSize:MAX_SHEET_BYTES}}))
  async createCharacter(@Param('id') id:string,@Body() body:Record<string,unknown>,@UploadedFiles() files:CharacterFiles|undefined,@Req() req:Request){
    this.accounts.mutation(req)
    return this.characters.save(await this.tableAccess(id,req),undefined,body,files)
  }
  @Post('campaigns/:id/tabletop/characters/:characterId/settings')
  @UseInterceptors(FileFieldsInterceptor(characterImageParts,{limits:{fileSize:MAX_IMAGE_BYTES,files:characterImageParts.length,fields:10,fieldSize:MAX_SHEET_BYTES}}))
  async updateCharacter(@Param('id') id:string,@Param('characterId') characterId:string,@Body() body:Record<string,unknown>,@UploadedFiles() files:CharacterFiles|undefined,@Req() req:Request){
    this.accounts.mutation(req)
    return this.characters.save(await this.tableAccess(id,req),characterId,body,files)
  }
  @Post('campaigns/:id/tabletop/characters/:characterId/wardrobe')
  @UseInterceptors(FileInterceptor('image', { limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 2 } }))
  async wardrobe(@Param('id') id: string, @Param('characterId') characterId: string, @Req() req: Request,
    @Body() body: Record<string, unknown>, @UploadedFile() file?: Express.Multer.File) {
    this.accounts.mutation(req)
    return this.characters.changeWardrobe(await this.tableAccess(id, req), characterId, body, file)
  }
  @Post('campaigns/:id/tabletop/characters/:characterId/place') async placeCharacter(@Param('id') id:string,@Param('characterId') characterId:string,@Body() body:Record<string,unknown>,@Req() req:Request){
    this.accounts.mutation(req)
    return this.characters.place(await this.tableAccess(id,req),characterId,body)
  }
  @Get('campaigns/:id/tabletop/characters/:characterId/images/:kind/:filename') async characterImage(@Param('id') id:string,@Param('characterId') characterId:string,@Param('kind') kind:string,@Param('filename') filename:string,@Req() req:Request,@Res({passthrough:true}) res:Response){
    const file=await this.characters.image(await this.tableAccess(id,req),characterId,kind,filename)
    const ext=filename.split('.').pop();res.setHeader('Content-Type',ext==='jpg'?'image/jpeg':`image/${ext}`)
    res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff')
    return new StreamableFile(file.createReadStream())
  }
  @Post('campaigns/:id/tabletop/tokens') async addToken(@Param('id') id: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    this.accounts.mutation(req)
    const access = await this.tableAccess(id, req)
    if (!access.master) throw new ForbiddenException('Somente o mestre pode criar tokens.')
    const name = field(body, 'name', 1, 40)
    const color = field(body, 'color', 7, 7)
    const owner = field(body, 'owner_id', 36, 36)
    if (!/^#[0-9a-f]{6}$/i.test(color) || !uuid.test(owner)) throw new BadRequestException('Cor ou participante inválido.')
    const members = await this.db.pool.query(`SELECT id FROM users WHERE id=$1 AND (id=$2 OR EXISTS(SELECT 1 FROM campaign_members WHERE campaign_id=$3 AND user_id=$1))`, [owner, access.campaign.owner_id, id])
    if (!members.rowCount) throw new BadRequestException('O controlador precisa participar da mesa.')
    const targetLayer = layer(body.layer || 'geral')
    const coords = position(body.x, body.y, access.scene.cell_size, access.scene.snap,access.scene.width,access.scene.height,access.scene.grid_type)
    const size=access.scene.grid_type==='none'?null:access.scene.cell_size
    return (await this.db.pool.query('INSERT INTO tabletop_tokens(id,campaign_id,owner_id,name,color,x,y,scene_id,layer,width,height) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10) RETURNING *', [randomUUID(), id, owner, name, color, coords.x, coords.y, access.scene.id, targetLayer,size])).rows[0]
  }
  @Post('campaigns/:id/tabletop/tokens/:tokenId/properties') async tokenProperties(
    @Param('id') id: string, @Param('tokenId') tokenId: string, @Body() body: Record<string, unknown>, @Req() req: Request,
  ) {
    this.accounts.mutation(req)
    return this.characters.updateTokenProperties(await this.tableAccess(id, req), tokenId, body)
  }
  @Post('campaigns/:id/tabletop/tokens/:tokenId/rotate') async rotateToken(@Param('id') id:string,@Param('tokenId') tokenId:string,@Body() body:Record<string,unknown>,@Req() req:Request){
    this.accounts.mutation(req);const access=await this.tableAccess(id,req)
    if(!access.master)throw new ForbiddenException('Somente o mestre pode girar tokens.')
    if(!uuid.test(tokenId))throw new BadRequestException('Token inválido.')
    if(body.free!==undefined&&typeof body.free!=='boolean')throw new BadRequestException('Modo de rotação inválido.')
    const angle=normalizeRotation(body.rotation)
    const rotation=body.free===true?angle:normalizeRotation(Math.round(angle/15)*15)
    const result=await this.db.pool.query('UPDATE tabletop_tokens SET rotation=$1 WHERE id=$2 AND campaign_id=$3 AND scene_id=$4 RETURNING *',[rotation,tokenId,id,access.scene.id])
    if(!result.rowCount)throw new NotFoundException('Token não encontrado neste cenário.')
    return result.rows[0]
  }
  @Post('campaigns/:id/tabletop/tokens/:tokenId/resize') async resizeToken(@Param('id') id:string,@Param('tokenId') tokenId:string,@Body() body:Record<string,unknown>,@Req() req:Request){
    this.accounts.mutation(req);const access=await this.tableAccess(id,req)
    if(!access.master)throw new ForbiddenException('Somente o mestre pode redimensionar tokens.')
    if(!uuid.test(tokenId))throw new BadRequestException('Token inválido.')
    const rect=bounds(body,access.scene)
    try{
      const result=await this.db.pool.query('UPDATE tabletop_tokens SET x=$1,y=$2,width=$3,height=$4,rotation=COALESCE($8,rotation) WHERE id=$5 AND campaign_id=$6 AND scene_id=$7 RETURNING *',[rect.x+rect.width/2,rect.y+rect.height/2,rect.width,rect.height,tokenId,id,access.scene.id,body.rotation===undefined?null:rect.rotation])
      if(!result.rowCount)throw new NotFoundException('Token não encontrado neste cenário.')
      return result.rows[0]
    }catch(error){sceneError(error)}
  }
  @Post('campaigns/:id/tabletop/barriers')
  async barrier(@Param('id') id: string, @Body() body: Parameters<typeof changeBarrier>[4], @Req() req: Request) {
    this.accounts.mutation(req)
    const access = await this.tableAccess(id, req)
    return changeBarrier(this.db.pool, access.scene, access.master, access.user.id, body)
  }
  @Post('campaigns/:id/tabletop/tokens/:tokenId/move') async moveToken(@Param('id') id: string, @Param('tokenId') tokenId: string, @Body() body: Record<string, unknown>, @Req() req: Request) {
    this.accounts.mutation(req)
    const access = await this.tableAccess(id, req)
    if (!uuid.test(tokenId)) throw new BadRequestException('Token inválido.')
    if (body?.sceneId && body.sceneId !== access.scene.id) throw new ConflictException('O andar ativo mudou.')
    const current=await this.db.pool.query(`SELECT t.scene_id,t.x,t.y,t.layer,t.width,t.height,c.token_file
      FROM tabletop_tokens t JOIN tabletop_characters c ON c.id=t.character_id AND c.campaign_id=t.campaign_id
      JOIN tabletop_scenes grid ON grid.id=t.scene_id ${stairJoin}
      WHERE t.id=$1 AND t.campaign_id=$2 AND (t.scene_id=$3 OR stair.destination=$3)
      AND ($4::boolean OR (t.owner_id=$5 AND t.layer='geral'))`,[tokenId,id,access.scene.id,access.master,access.user.id])
    if(!current.rowCount)throw new ForbiddenException('Você não pode mover este token.')
    const size=await this.characters.mapSize(access,current.rows[0])
    const coords = position(body?.x, body?.y, access.scene.cell_size, access.scene.snap,access.scene.width,access.scene.height,access.scene.grid_type,size)
    const start = current.rows[0]
    const radius = Math.min(size.width ?? access.scene.cell_size, size.height ?? access.scene.cell_size) / 2
    if (start.layer === 'geral' && blocksMove(access.scene.barriers, start, coords, radius)) {
      throw new BadRequestException('Uma estrutura bloqueia o caminho. Abra a passagem ou contorne o obstáculo.')
    }
    const result = await this.db.pool.query(`UPDATE tabletop_tokens SET x=$1,y=$2,width=$8,height=$9,scene_id=$7 WHERE id=$3 AND campaign_id=$4 AND ($5::boolean OR (owner_id=$6 AND layer='geral')) AND scene_id=$13
      AND ($13=$7 OR EXISTS(SELECT 1 FROM tabletop_stairs WHERE scene_id=$13 AND destination=$7
        AND col=floor($10::float8/$14::int) AND row_index=floor($11::float8/$14::int)))
      AND x=$10 AND y=$11 AND EXISTS(SELECT 1 FROM tabletop_scenes WHERE id=$7 AND barriers=$12::jsonb AND cell_size=$14::int)
      RETURNING *`, [coords.x, coords.y, tokenId, id, access.master, access.user.id, access.scene.id,size.width,size.height,
      start.x,start.y,JSON.stringify(access.scene.barriers),start.scene_id,access.scene.cell_size])
    if (!result.rowCount) throw new ForbiddenException('Você não pode mover este token.')
    return result.rows[0]
  }
  @Post('campaigns/:id/tabletop/tokens/:tokenId/remove') async removeToken(@Param('id') id: string, @Param('tokenId') tokenId: string, @Req() req: Request) {
    this.accounts.mutation(req)
    const access = await this.tableAccess(id, req)
    if (!access.master) throw new ForbiddenException('Somente o mestre pode remover tokens.')
    if (!uuid.test(tokenId)) throw new BadRequestException('Token inválido.')
    await this.db.pool.query('DELETE FROM tabletop_tokens WHERE id=$1 AND campaign_id=$2 AND scene_id=$3', [tokenId, id, access.scene.id])
    return { ok: true }
  }
  @Post('campaigns/:id/tabletop/messages') async tableMessage(@Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    this.accounts.mutation(req)
    const access = await this.tableAccess(id, req)
    const content = field(body, 'content', 1, 2000)
    const {literal,dice}=body as {literal?:unknown;dice?:unknown}
    const command = literal===true ? null : /^\/(?:roll|r)\s+(.+)$/i.exec(content)
    if (literal!==true && content.startsWith('/') && !command) throw new BadRequestException('Comando desconhecido. Use /roll 1d20 ou envie uma mensagem.')
    const roll = dice!==undefined ? rollDiceGroups(dice) : command ? rollDice(command[1]) : null
    const {audience='all'} = body as {audience?:unknown}
    if (audience !== 'all' && (!roll || (audience !== 'gm' && audience !== 'self'))) {
      throw new BadRequestException('Destino de rolagem inválido.')
    }
    const caption = roll && Object.hasOwn(body as object, 'caption') ? field(body, 'caption', 1, 2000) : content
    // Keep message IDs in commit order within a campaign so polling cannot skip a concurrent insert.
    const { rows } = await this.db.pool.query(`
      WITH campaign AS MATERIALIZED (SELECT id FROM campaigns WHERE id=$1 FOR NO KEY UPDATE)
      INSERT INTO tabletop_messages(campaign_id,user_id,content,roll,audience)
      SELECT id,$2,$3,$4,$5 FROM campaign RETURNING id::text, roll`,
    [id, access.user.id, caption, roll ? JSON.stringify(roll) : null, audience])
    if (!rows.length) throw new NotFoundException('Mesa não encontrada.')
    return rows[0]
  }
  @Post('campaigns/:id/invitations') async invite(@Param('id') id: string, @Req() req: Request) {
    this.accounts.mutation(req)
    const user = await this.accounts.user(req)
    if (!uuid.test(id)) throw new BadRequestException('Mesa inválida')
    const { rows } = await this.db.pool.query('SELECT id FROM campaigns WHERE id=$1 AND owner_id=$2', [id, user.id])
    if (!rows.length) throw new ForbiddenException('Somente o mestre pode convidar jogadores.')
    const token = randomBytes(32).toString('hex')
    await this.db.pool.query(`INSERT INTO invitations VALUES($1,$2,now()+interval '7 days')`, [digest(token), id])
    return { token, expiresInDays: 7 }
  }
  @Post('invitations/:token/accept') async accept(@Param('token') token: string, @Req() req: Request) {
    this.accounts.mutation(req)
    const user = await this.accounts.user(req)
    if (!/^[a-f0-9]{64}$/.test(token)) throw new NotFoundException('Convite inválido ou expirado.')
    const { rows } = await this.db.pool.query('SELECT c.id,c.owner_id FROM invitations i JOIN campaigns c ON c.id=i.campaign_id WHERE i.token_hash=$1 AND i.expires_at>now()', [digest(token)])
    if (!rows[0]) throw new NotFoundException('Convite inválido ou expirado.')
    if (rows[0].owner_id !== user.id) await this.db.pool.query('INSERT INTO campaign_members VALUES($1,$2) ON CONFLICT DO NOTHING', [rows[0].id, user.id])
    return { campaignId: rows[0].id }
  }
}
@Module({ controllers: [ApiController], providers: [Database, Accounts, Mailer, Scenes, Storage, Characters, SheetModels, ObjectLibrary] })
export class AppModule {}
