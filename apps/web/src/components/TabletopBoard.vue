<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import MovementRuler from './MovementRuler.vue'
import { Application, Container, Graphics, Text, Texture, Sprite } from 'pixi.js'
import { eraseAt } from '../../../api/src/eraser'
import { clippedSector } from '../tabletop/wall-vision'
import { connectionPoint, wallGrip, stretch, drawBarrier, hitBarrier, shape, type Barrier, type WallOptions, type WallAction } from '../tabletop/barriers'
import { blocksMove, inReach, type Segment } from '../../../api/src/barrier-geometry'
import { tokenBarColor, tokenConditions } from '../tabletop/token-settings'
import { distancePixels, drawTokenFog, tokenVisibility, tokenPointVisible, type Sector } from '../tabletop/token-vision'
import type { LowerFloor, Scene, Token, Tool, Layer, SceneObject, Rect } from '../tabletop/types'
import { minimumTokenSize, rotationAngle, tokenBounds, hexGridSegments, imagePoint, imageContains, resizeImage, toWorld, zoomAt, tokenPosition, measureRuler, type Camera, type Point } from '../tabletop/geometry'
const props = defineProps<{ placingStairs: boolean; scene: Scene; rulerColor: string; wallOptions: WallOptions; wallId: string; tokens: Token[]; objects: SceneObject[]; layer: Layer; userId: string; master: boolean; tool: Tool; selected: string; locked: boolean }>()
const emit = defineEmits<{ stair: [point: Point]; ping: [point: Point]; wall: [action: WallAction]; pickWall: [id: string]; move: [id: string, point: Point]; select: [id: string]; properties: [id: string]; zoom: [percent: number]; transform: [id:string,rect:Rect]; edit: [id:string,rect:Rect]; remove: [id:string]; place:[id:string,point:Point]; resize:[id:string,rect:Rect]; rotate:[id:string,rotation:number,free:boolean] }>()
const host = ref<HTMLDivElement>(), fog = ref<HTMLCanvasElement>(), failure = ref(''), backgroundError = ref(''), backgroundLoading = ref(false)
const backgrounds = new Map<string, Texture>()
const floorMasks = new Map<string, { canvas: HTMLCanvasElement; texture: Texture }>()
let backgroundAbort: AbortController | undefined, backgroundVersion = 0
const fogBuffers: HTMLCanvasElement[] = []
let app: Application | undefined, world: Container, observer: ResizeObserver | undefined, disposed = false
const tokenTextures=new Map<string,Texture>(),tokenImageError=ref('')
let tokenAbort:AbortController|undefined,tokenVersion=0
const objectTextures = new Map<string,Texture>()
let objectAbort: AbortController | undefined, objectVersion=0
let camera: Camera = { x: 0, y: 0, scale: 0.6 }
let drag: { pointer: number; mode: 'token' | 'pan' | 'measure' | 'object' | 'background'; start: Point; camera: Camera; token?: Token; contextToken?: Token; object?: SceneObject; rect?:Rect; offset?: Point; position?: Point; size?:{width:number;height:number}; moved?:boolean } | undefined
let manipulation: {pointer:number;id:string;rect:Rect;preview:Rect;handle:number;free:boolean;at:Point;startAngle:number} | undefined
let rightClick: { x: number; y: number; time: number } | undefined
function preventBrowserMenu(event: MouseEvent) {
  // On some browsers the event is sent after pointerup, to the newly opened dialog.
  const atBoard = !!host.value && event.composedPath().includes(host.value)
  const sameGesture = rightClick && performance.now() - rightClick.time < 700 &&
    Math.hypot(event.clientX - rightClick.x, event.clientY - rightClick.y) <= 8
  if (atBoard || sameGesture) {
    event.preventDefault()
    if (!atBoard) rightClick = undefined
  }
}
function resetRightClick() { rightClick = undefined }
const movement = shallowRef<{ start: Point; end: Point; camera: Camera }>()
const pingCamera = shallowRef({ ...camera })
let pingTimer: ReturnType<typeof setTimeout> | undefined
function cancelPing() {
  clearTimeout(pingTimer)
  pingTimer = undefined
}
function holdForPing(at: Point) {
  if (at.x < 0 || at.y < 0 || at.x > props.scene.width || at.y > props.scene.height) return
  const gesture = drag
  pingTimer = setTimeout(() => {
    pingTimer = undefined
    if (gesture !== drag || disposed || props.tool !== 'select') return
    emit('ping', { x: Math.round(at.x), y: Math.round(at.y) })
  }, 500)
}
function cancelTokenDrag() {
  cancelPing()
  if (drag?.mode !== 'token') return
  drag = undefined
  paint()
}
let ruler: { start: Point; end: Point; value: number } | undefined
const canMove = (t: Token) => props.master || (t.layer === 'geral' && t.owner_id === props.userId)
function displayTokens() {
  return props.tokens.map(token => {
    if (drag?.mode === 'token' && drag.token?.id === token.id && drag.position) return { ...token, ...drag.position }
    if (manipulation?.id === `token:${token.id}`) return { ...token, rotation: manipulation.preview.rotation ?? token.rotation }
    return token
  })
}

function drawSector(graphics: Graphics, area: Sector, color: number, alpha: number, blockers: Segment[]) {
  if (!area.radius || !area.angle) return
  const polygon = clippedSector(area, blockers)
  if (polygon) graphics.poly(polygon.flatMap(p => [p.x, p.y])).closePath()
  else if (area.angle === 360) graphics.circle(area.x, area.y, area.radius)
  else {
    const half = area.angle * Math.PI / 360
    graphics.moveTo(area.x, area.y).arc(area.x, area.y, area.radius, area.direction - half, area.direction + half).closePath()
  }
  graphics.fill({ color, alpha })
}

function drawTokenStats(item: Container, token: Token, top: number, width: number) {
  if (token.defense == null && token.observation == null) return 8
  const pixels = Math.min(width, top * 2) * camera.scale
  const compact = pixels < 56
  const size = Math.min(1, Math.max(0.62, pixels / 76))
  const stats = new Container()
  stats.scale.set(size / camera.scale)
  let shieldHalf = 13
  if (token.defense != null) {
    const shield = new Container()
    shield.label = `CA ${token.defense}`
    const value = new Text({ text: String(token.defense), style: {
      fontFamily: 'Arial', fontWeight: 'bold', fontSize: 13, fill: 0xffffff,
    } })
    const half = Math.max(13, value.width / 2 + 4)
    shieldHalf = half
    const outline = new Graphics().moveTo(0, -16).lineTo(half, -12).lineTo(half, 0)
      .quadraticCurveTo(half, 10, 0, 15).quadraticCurveTo(-half, 10, -half, 0)
      .lineTo(-half, -12).closePath().fill(0x20243c).stroke({ color: 0xf3cf89, width: 1.5 })
    const title = new Text({ text: 'CA', style: { fontFamily: 'Arial', fontSize: 8, fill: 0xf3cf89 } })
    title.anchor.set(.5)
    title.y = -8
    value.anchor.set(.5)
    value.y = 3
    shield.addChild(outline, title, value)
    stats.addChild(shield)
  }
  if (token.observation != null) {
    const eye = new Container()
    eye.label = `Observação ${token.observation}`
    const value = new Text({ text: String(token.observation), style: {
      fontFamily: 'Arial', fontWeight: 'bold', fontSize: 13, fill: 0xffffff,
    } })
    const half = Math.max(14, value.width / 2 + 4)
    if (token.defense != null) eye.x = -(shieldHalf + half + 4)
    const badge = new Graphics().roundRect(-half, -15, half * 2, 29, 10)
      .fill(0x20243c).stroke({ color: 0x8cdeea, width: 1.5 })
    const iris = new Graphics().moveTo(-8, -7).quadraticCurveTo(0, -16, 8, -7)
      .quadraticCurveTo(0, 2, -8, -7).closePath().fill(0x8cdeea)
      .circle(0, -7, 3).fill(0x20243c).circle(1, -8, 1).fill(0xffffff)
    value.anchor.set(.5)
    value.y = 5
    eye.addChild(badge, iris, value)
    stats.addChild(eye)
  }
  item.addChild(stats)
  if (compact) {
    // Centraliza os marcadores abaixo da imagem e reserva a próxima linha para o nome.
    const bounds = stats.getLocalBounds()
    stats.pivot.set(bounds.x + bounds.width / 2, bounds.y)
    stats.y = top + 5 / camera.scale
    return 8 + Math.ceil(bounds.height * size)
  }
  stats.position.set(width / 2 + 9 / camera.scale, top - 8 * size / camera.scale)
  return 8
}

function drawTokenMarkers(item: Container, token: Token, top: number, width: number) {
  const settings = token.settings
  const bars = token.display_bars ?? settings?.bars ?? []
  if (!bars.some(bar => bar.value !== null && bar.max !== null) && !settings?.conditions?.length) return
  const markers = new Container()
  markers.scale.set(1 / camera.scale)
  markers.y = -top - 5 / camera.scale
  let offset = 0
  for (const [index, bar] of bars.entries()) {
    if (bar.value === null || bar.max === null) continue
    const length = Math.max(42, Math.min(90, width * camera.scale))
    const fraction = Math.max(0, Math.min(1, bar.value / bar.max))
    offset -= 12
    const background = new Graphics().roundRect(-length / 2, offset, length, 10, 3).fill(0x23192d)
    if (fraction) background.roundRect(-length / 2, offset, length * fraction, 10, 3).fill(tokenBarColor(index))
    const text = new Text({ text: `${bar.value}/${bar.max}`, style: {
      fontFamily: 'Arial', fontSize: 8, fill: 0xffffff, stroke: { color: 0x17131e, width: 2 },
    } })
    text.anchor.set(.5)
    text.y = offset + 5
    markers.addChild(background, text)
  }
  const conditions = tokenConditions.filter(condition => settings?.conditions?.includes(condition.value))
  for (const [index, condition] of conditions.entries()) {
    const x = (index - (conditions.length - 1) / 2) * 14
    const y = offset - 8
    const badge = new Graphics().circle(x, y, 6).fill(condition.color).stroke({ color: 0x22182b, width: 1 })
    markers.addChild(badge)
    if (!condition.value.startsWith('marcador-')) {
      const label = new Text({ text: condition.label.slice(0, 1), style: { fontFamily: 'Arial', fontSize: 8, fontWeight: 'bold', fill: 0x21182b } })
      label.anchor.set(.5)
      label.position.set(x, y)
      markers.addChild(label)
    }
  }
  if (markers.children.length) item.addChild(markers)
  else markers.destroy()
}

function clear(container=world) {
  const children=container.removeChildren()
  // Release mask relationships before destroying graphics referenced as masks.
  for(const child of children)child.mask=null
  for(const child of children)child.destroy({children:true})
}
function paint() {
  if (!app || !world || disposed) return
  if (camera.x !== pingCamera.value.x || camera.y !== pingCamera.value.y || camera.scale !== pingCamera.value.scale)
    pingCamera.value = { ...camera }
  movement.value = drag?.mode === 'token' && drag.moved && drag.token && drag.position
    && (drag.token.x !== drag.position.x || drag.token.y !== drag.position.y)
    ? { start: drag.token, end: drag.position, camera: { ...camera } } : undefined
  clear()
  world.position.set(camera.x, camera.y); world.scale.set(camera.scale)
  const { width, height, cell_size: cell } = props.scene
  const displayed = displayTokens()
  const preview = props.master ? props.selected : undefined
  const visibility = props.scene.fog?.view ?? tokenVisibility(displayed, props.scene, props.userId, props.master, preview)
  const base = new Graphics().roundRect(0, 0, width, height, 8).fill(0x25272d).stroke({ color: 0x55505f, width: 2 })
  // Neutral scene keeps maps/geometry independent of the application UI.
  world.addChild(base)
  function drawBackground(floor: Scene | LowerFloor, active: boolean) {
    if (!floor.background_url) return
    const texture = backgrounds.get(floor.background_url)
    if (!texture) return
    const sprite = new Sprite(texture)
    const rect = active && manipulation?.id === 'background' ? manipulation.preview
      : active && drag?.mode === 'background' && drag.rect ? { ...drag.rect, ...drag.position }
      : backgroundBounds(floor)!
    sprite.width=rect.width;sprite.height=rect.height;sprite.anchor.set(0.5);sprite.x=rect.x+rect.width/2;sprite.y=rect.y+rect.height/2;sprite.angle=rect.rotation??0
    world.addChild(sprite)
  }
  // Não mostre o andar inferior enquanto a imagem que o cobre ainda está carregando.
  const stack = [...props.scene.below, props.scene]
  if (stack.every(floor => !floor.background_url || backgrounds.has(floor.background_url))) {
    const activeIds = new Set(props.tokens.map(token => token.id))
    for (const [index, floor] of props.scene.below.entries()) {
      drawBackground(floor, false)
      drawObjects('fundo', floor.objects)
      drawTokens('fundo', floor.tokens)
      const walls = new Graphics()
      for (const barrier of floor.barriers) drawBarrier(walls, barrier, camera.scale, false, false)
      world.addChild(walls)
      drawObjects('geral', floor.objects)
      drawTokens('geral', floor.tokens.filter(token => !activeIds.has(token.id)))
      if (floor.fog) drawLowerFog(floor, app.screen.width, app.screen.height)
      const gap = stack[index + 1]!.floor_number - floor.floor_number
      world.addChild(new Graphics().rect(0, 0, width, height).fill({color:0x1e3058, alpha: .13 + Math.min(4, gap-1)*.035}))
    }
  }
  drawBackground(props.scene, true)
  const compass = new Graphics().circle(width / 2, height / 2, 230).stroke({ color: 0x80768e, width: 2, alpha: 0.12 })
  compass.moveTo(width / 2, height / 2 - 300).lineTo(width / 2, height / 2 + 300).moveTo(width / 2 - 300, height / 2).lineTo(width / 2 + 300, height / 2).stroke({ color: 0x80768e, width: 2, alpha: 0.12 })
  if (!stack.some(floor => floor.background_url)) world.addChild(compass); else compass.destroy()
  function drawObjects(layer:Layer, objects = props.objects){
    for(const object of objects.filter(object=>object.layer===layer)){
      const rect=manipulation?.id===object.id?manipulation.preview:drag?.object?.id===object.id&&drag.position?{...object,...drag.position}:object
      const texture=objectTextures.get(object.id)
      const item=new Container();item.position.set(rect.x+rect.width/2,rect.y+rect.height/2);item.pivot.set(rect.width/2,rect.height/2);item.angle=rect.rotation??0
      if(texture){const sprite=new Sprite(texture);sprite.width=rect.width;sprite.height=rect.height;item.addChild(sprite)}
      else item.addChild(new Graphics().rect(0,0,rect.width,rect.height).fill({color:0x69517e,alpha:0.4}))
      if(props.selected===`object:${object.id}`)item.addChild(new Graphics().rect(0,0,rect.width,rect.height).stroke({color:0xd6b0ff,width:2/camera.scale}))
      item.alpha=layer==='mestre'&&props.layer!=='mestre'?0.45:1;world.addChild(item)
    }
  }
  function drawTokens(layer:Layer, tokens = props.tokens){
  for (const token of tokens.filter(token=>token.layer===layer)) {
    const point = drag?.mode === 'token' && drag.token?.id === token.id && drag.position ? drag.position : token
    const texture=token.token_url?tokenTextures.get(token.token_url):undefined
    const rect=manipulation?.id===`token:${token.id}`?manipulation.preview:tokenBounds({...token,...point,...(drag?.mode==='token'&&drag.token?.id===token.id?drag.size:{})},cell,texture)
    const item = new Container(); item.position.set(rect.x+rect.width/2,rect.y+rect.height/2)
    const visual = new Container(), body = new Container()
    visual.angle = rect.rotation ?? 0
    body.alpha = (token.settings?.image?.opacity ?? 100) / 100
    visual.addChild(body)
    item.addChild(visual)
    if(texture){
      const image=new Sprite(texture);image.anchor.set(0.5);image.width=rect.width;image.height=rect.height;if(token.settings?.image?.mirrored)image.scale.x*=-1;body.addChild(image)
    }else{
      body.addChild(new Graphics().ellipse(0,0,rect.width/2,rect.height/2).fill(token.token_url?0x302538:token.color).stroke({color:0xe7d7ff,width:1/camera.scale}))
      const initials = new Text({ text: token.name.trim().slice(0,1).toUpperCase(), style: { fontFamily: 'Arial', fontSize: Math.min(rect.width,rect.height)*0.35, fill: '#ffffff', fontWeight: 'bold' } })
      initials.anchor.set(0.5); body.addChild(initials)
    }
    // Rótulos e marcadores poderiam aparecer por uma fresta mesmo com o token coberto.
    if (tokens !== props.tokens) { world.addChild(item); continue }
    if(props.selected===token.id)visual.addChild(new Graphics().rect(-rect.width/2,-rect.height/2,rect.width,rect.height).stroke({color:0xe0caff,width:2/camera.scale}))
    const label = new Text({ text: token.name, style: { fontFamily: 'Arial', fontSize: 13, fill: token.color, stroke: { color: '#17131e', width: 4 } } })
    const angle = (rect.rotation ?? 0) * Math.PI / 180
    const top = (Math.abs(Math.sin(angle)) * rect.width + Math.abs(Math.cos(angle)) * rect.height) / 2
    label.anchor.set(.5, 0)
    label.scale.set(1 / camera.scale)
    const nameOffset = drawTokenStats(item, token, top, rect.width)
    label.y = top + nameOffset / camera.scale
    item.addChild(label)
    drawTokenMarkers(item, token, top, rect.width)
    item.alpha = layer === 'mestre' && props.layer !== 'mestre' ? .5 : 1
    world.addChild(item)
  }
  }
  const effects = new Graphics()
  for (const area of visibility.dimLights) drawSector(effects, area, 0xffdf89, .10, visibility.blockers)
  for (const area of visibility.brightLights) drawSector(effects, area, 0xffdf89, .24, visibility.blockers)
  for (const token of displayed) {
    for (const aura of token.settings?.auras ?? []) {
      if (!aura.radius || !aura.opacity) continue
      const radius = distancePixels(props.scene, aura.radius)
      if (aura.shape === 'square') effects.rect(token.x - radius, token.y - radius, radius * 2, radius * 2)
      else effects.circle(token.x, token.y, radius)
      effects.fill({ color: aura.color, alpha: aura.opacity / 100 })
    }
  }
  const effectsMask = new Graphics().rect(0, 0, width, height).fill(0xffffff)
  world.addChild(effectsMask, effects)
  effects.mask = effectsMask
  drawObjects('fundo');drawTokens('fundo')
  if (props.scene.grid_type!=='none') {
    const grid = new Graphics()
    if(props.scene.grid_type==='hex'){
      const topLeft=toWorld({x:0,y:0},camera),bottomRight=toWorld({x:app.screen.width,y:app.screen.height},camera)
      for(const [a,b] of hexGridSegments(cell,width,height,{left:topLeft.x,top:topLeft.y,right:bottomRight.x,bottom:bottomRight.y}))grid.moveTo(a.x,a.y).lineTo(b.x,b.y)
      const mask=new Graphics().rect(0,0,width,height).fill(0xffffff);world.addChild(mask);grid.mask=mask
    }else{
    for (let x = 0; x <= width; x += cell) grid.moveTo(x, 0).lineTo(x, height)
    for (let y = 0; y <= height; y += cell) grid.moveTo(0, y).lineTo(width, y)
    }
    grid.stroke({ color: props.scene.grid_color, width: 1, alpha: props.scene.grid_opacity }); world.addChild(grid)
  }
  const structures = new Graphics()
  const guides = props.master && props.tool === 'walls' && props.layer === 'fundo' &&
    props.wallOptions.brush !== 'eraser' && (controlHeld || ['line', 'edit'].includes(props.wallOptions.brush))
  for (const barrier of erasing?.preview ?? props.scene.barriers) {
    if (stroke?.original?.id === barrier.id) continue
    drawBarrier(structures, barrier, camera.scale, barrier.id === props.wallId, canInteract(barrier), guides || barrier.id === props.wallId)
  }
  if (stroke) drawBarrier(structures, stroke.preview, camera.scale, true, false)
  if (eraserCursor && props.tool === 'walls' && props.wallOptions.brush === 'eraser') {
    structures.circle(eraserCursor.x, eraserCursor.y, eraserRadius())
      .fill({ color: 0xff789e, alpha: .22 }).stroke({ color: 0xffafc7, width: 1.5 / camera.scale })
  }
  world.addChild(structures)
  for (const stair of props.scene.stairs ?? []) {
    const up = stair.destination > props.scene.floor_number
    const tile = new Graphics().roundRect(2, 2, 60, 60, 7).fill({ color:0x292038, alpha:.85 })
      .stroke({ color:0xffda91, width:2 })
    tile.moveTo(8,48).lineTo(19,48).lineTo(19,36).lineTo(30,36).lineTo(30,24)
      .lineTo(41,24).lineTo(41,12).lineTo(55,12).stroke({ color:0xffda91, width:4 })
    const label = new Text({ text:(up ? '↑' : '↓') + stair.destination,
      style:{ fontFamily:'Arial', fontWeight:'bold', fontSize:17, fill:0xffffff } })
    label.anchor.set(1,1)
    label.position.set(58,58)
    const marker = new Container()
    marker.addChild(tile, label)
    marker.position.set(stair.col * cell, stair.row * cell)
    marker.scale.set(cell / 64)
    world.addChild(marker)
  }
  drawObjects('geral');drawTokens('geral');drawObjects('mestre');drawTokens('mestre')
  drawHandles()
  wallMarker = guides ? world.addChild(new Graphics()) : undefined
  updateWallMarker()
  if (ruler) {
    const line = new Graphics()
    for (const [color, width] of [['#281b31', 5], [props.rulerColor, 3]] as const) {
      line.moveTo(ruler.start.x, ruler.start.y).lineTo(ruler.end.x, ruler.end.y).stroke({ color, width: width / camera.scale })
    }
    for (const point of [ruler.start, ruler.end]) line.circle(point.x, point.y, 4 / camera.scale).fill(props.rulerColor)
    world.addChild(line)
    const text = new Text({ text: `${ruler.value.toLocaleString('pt-BR', {maximumFractionDigits: 6})} ${props.scene.distance_unit}`, style: { fontFamily: 'Arial', fontSize: 15, fill: '#ffe0a1', stroke: { color: '#17131e', width: 5 } } })
    text.scale.set(1 / camera.scale);text.position.set(ruler.end.x + 12 / camera.scale, ruler.end.y - 25 / camera.scale); world.addChild(text)
  }
  app.render()
  if (fog.value) drawTokenFog(fog.value, props.scene, camera, visibility, fogBuffers, app.screen.width, app.screen.height, props.master)
}
function drawLowerFog(floor: LowerFloor, width: number, height: number) {
  if (!floor.fog) return
  let mask = floorMasks.get(floor.id)
  if (!mask) {
    const canvas = document.createElement('canvas')
    mask = { canvas, texture: Texture.from(canvas) }
    floorMasks.set(floor.id, mask)
  }
  drawTokenFog(mask.canvas, { ...props.scene, fog: floor.fog }, camera, floor.fog.view, fogBuffers, width, height, false)
  mask.texture.source.resize(width, height)
  mask.texture.source.update()
  const sprite = new Sprite(mask.texture)
  sprite.position.set(-camera.x/camera.scale, -camera.y/camera.scale)
  sprite.scale.set(1/camera.scale)
  world.addChild(sprite)
}
function backgroundBounds(floor: Scene | LowerFloor = props.scene):Rect|undefined{
  if (floor.background_transform) return floor.background_transform
  const backgroundTexture = floor.background_url && backgrounds.get(floor.background_url)
  if(!backgroundTexture)return
  const scale=Math.min(props.scene.width/backgroundTexture.width,props.scene.height/backgroundTexture.height)
  const width=backgroundTexture.width*scale,height=backgroundTexture.height*scale
  return {x:(props.scene.width-width)/2,y:(props.scene.height-height)/2,width,height}
}
function renderedTokens() { return [...props.tokens, ...props.scene.below.flatMap(floor => floor.tokens)] }
function renderedObjects() { return [...props.objects, ...props.scene.below.flatMap(floor => floor.objects)] }
async function loadTokenImages(){
  const version=++tokenVersion;tokenAbort?.abort();tokenAbort=new AbortController();tokenImageError.value=''
  const urls=new Set(renderedTokens().map(token=>token.token_url).filter((url):url is string=>!!url))
  for(const [url,texture] of tokenTextures)if(!urls.has(url)){tokenTextures.delete(url);texture.destroy(true)}
  await Promise.all([...urls].filter(url=>!tokenTextures.has(url)).map(async url=>{
    try{
      const response=await fetch(url,{credentials:'same-origin',signal:tokenAbort!.signal})
      if(!response.ok)throw new Error('Falha na imagem do token.')
      const image=await createImageBitmap(await response.blob())
      if(disposed||version!==tokenVersion){image.close();return}
      tokenTextures.set(url,Texture.from(image));paint()
    }catch{if(!disposed&&version===tokenVersion)tokenImageError.value='Não foi possível carregar uma imagem de token. As iniciais continuam disponíveis.'}
  }));paint()
}
watch(()=>renderedTokens().map(token=>token.token_url??'').sort().join('|'),loadTokenImages)
async function loadObjects(){
  const version=++objectVersion;objectAbort?.abort();objectAbort=new AbortController()
  const objects = renderedObjects()
  for(const [id,texture] of objectTextures)if(!objects.some(object=>object.id===id)){objectTextures.delete(id);texture.destroy(true)}
  await Promise.all(objects.filter(object=>!objectTextures.has(object.id)).map(async object=>{
    try{const response=await fetch(object.image_url,{credentials:'same-origin',signal:objectAbort!.signal});if(!response.ok)throw new Error('Falha ao carregar objeto do cenário.')
      const image=await createImageBitmap(await response.blob());if(disposed||version!==objectVersion){image.close();return}objectTextures.set(object.id,Texture.from(image));paint()
    }catch(error){if(!disposed&&version===objectVersion)backgroundError.value=error instanceof Error?error.message:'Falha ao carregar imagem.'}
  }));paint()
}
watch(()=>renderedObjects().map(object=>object.id+object.image_url).join('|'),loadObjects)
const contains=(p:Point,r:Rect)=>imageContains(r,p)
function selectedImage(){
  if(!props.master||props.tool!=='select')return
  const token=props.tokens.find(t=>t.id===props.selected&&t.layer===props.layer)
  if(token)return {id:`token:${token.id}`,rect:tokenBounds(token,props.scene.cell_size,token.token_url?tokenTextures.get(token.token_url):undefined),kind:'token' as const}
  if(props.selected==='background'&&props.layer==='fundo'){const rect=backgroundBounds();if(rect)return {id:'background',rect,kind:'image' as const}}
  const object=props.objects.find(o=>`object:${o.id}`===props.selected&&o.layer===props.layer)
  if(object)return {id:object.id,rect:object,kind:'image' as const}
}
function handles(rect:Rect,rotate=true){return [[0,0],[rect.width,0],[rect.width,rect.height],[0,rect.height],...(rotate?[[rect.width/2,-30/camera.scale]]:[])].map(([x,y])=>imagePoint(rect,x!,y!))}
function drawHandles(){
  const selected=selectedImage();if(!selected)return
  const rect=manipulation?.preview||(drag?.rect?{...drag.rect,...drag.position}:selected.rect)
  const points=handles(rect),g=new Graphics(),size=(selected.kind==='token'?3:5)/camera.scale
  g.poly(points.slice(0,4).flatMap(p=>[p.x,p.y])).closePath().stroke({color:0xd6b0ff,width:2/camera.scale})
  if(points[4]){const top=imagePoint(rect,rect.width/2,0);g.moveTo(top.x,top.y).lineTo(points[4].x,points[4].y).stroke({color:0xd6b0ff,width:2/camera.scale})}
  points.forEach((p,i)=>{if(i===4)g.circle(p.x,p.y,size+1/camera.scale);else g.rect(p.x-size,p.y-size,size*2,size*2);g.fill(0xffffff).stroke({color:0x8052ae,width:1/camera.scale})})
  world.addChild(g)
}
function hitToken(at: Point) {
  if (!tokenPointVisible(at, props.scene.fog?.view ?? tokenVisibility(displayTokens(), props.scene, props.userId, props.master))) return
  return [...props.tokens].reverse().find(token => token.layer === props.layer &&
    contains(at, tokenBounds(token, props.scene.cell_size, token.token_url ? tokenTextures.get(token.token_url) : undefined)))
}
function handleAt(selected:NonNullable<ReturnType<typeof selectedImage>>,at:Point){
  const radius=selected.kind==='token'?Math.min(10,Math.max(3,Math.min(selected.rect.width,selected.rect.height)*camera.scale/3)):11
  return handles(selected.rect).findIndex(p=>Math.hypot(p.x-at.x,p.y-at.y)<=radius/camera.scale)
}
function doubleClick(event:MouseEvent){
  if(!props.master||props.tool!=='select'||props.locked)return
  const at=toWorld(point(event),camera)
  if(hitToken(at))return
  const object=[...props.objects].reverse().find(object=>object.layer===props.layer&&contains(at,object))
  if(object){emit('edit',object.id,{x:object.x,y:object.y,width:object.width,height:object.height,rotation:object.rotation??0});return}
  const rect=backgroundBounds();if(props.layer==='fundo'&&rect&&contains(at,rect))emit('edit','background',rect)
}
function backgroundUrls() {
  return [props.scene, ...props.scene.below].flatMap(floor => floor.background_url ? [floor.background_url] : [])
}
async function loadBackground() {
  if (!app) return
  const version = ++backgroundVersion
  backgroundAbort?.abort()
  const controller = backgroundAbort = new AbortController()
  const urls = backgroundUrls()
  backgroundError.value = ''
  for (const [url, texture] of backgrounds) {
    if (!urls.includes(url)) { backgrounds.delete(url); texture.destroy(true) }
  }
  const missing = urls.filter(url => !backgrounds.has(url))
  backgroundLoading.value = !!missing.length
  paint()
  await Promise.all(missing.map(async url => {
    try {
      const response = await fetch(url, {credentials:'same-origin',signal:controller.signal})
      if (!response.ok) throw new Error('Não foi possível carregar a imagem do cenário.')
      const image = await createImageBitmap(await response.blob())
      if (disposed || version !== backgroundVersion) { image.close(); return }
      backgrounds.set(url, Texture.from(image))
      paint()
    } catch (error) {
      if (!disposed && version === backgroundVersion) backgroundError.value = error instanceof Error ? error.message : 'Falha ao carregar a imagem.'
    }
  }))
  if (version === backgroundVersion) backgroundLoading.value = false
}
watch(() => backgroundUrls().join('|'), loadBackground)
watch(() => props.scene.id, () => {
  cancelPing()
  drag = undefined
  manipulation = undefined
  ruler = undefined
  cancelDrawing()
  eraserCursor = undefined
  paint()
})
watch(() => props.scene.below.map(f => f.fog ? f.id : '').join('|'), () => {
  for (const [id, mask] of floorMasks) {
    if (!props.scene.below.some(f => f.id === id && f.fog)) { mask.texture.destroy(true); floorMasks.delete(id) }
  }
})
function point(event: PointerEvent | WheelEvent | MouseEvent): Point { const bounds = host.value!.getBoundingClientRect(); return { x: event.clientX - bounds.left, y: event.clientY - bounds.top } }
function placementPoint():Point{
  const at=host.value?toWorld({x:host.value.clientWidth/2,y:host.value.clientHeight/2},camera):{x:props.scene.width/2,y:props.scene.height/2}
  return tokenPosition(at,props.scene.cell_size,props.scene.snap,props.scene.width,props.scene.height,props.scene.grid_type)
}
function dragOver(event:DragEvent){
  if(props.master&&!props.locked&&event.dataTransfer?.types.includes('application/x-vtt-character')){event.preventDefault();event.dataTransfer.dropEffect='copy'}
}
function dropCharacter(event:DragEvent){
  if(!props.master||props.locked)return
  const id=event.dataTransfer?.getData('application/x-vtt-character')
  if(!id)return
  event.preventDefault()
  const at=toWorld(point(event),camera)
  if(at.x<0||at.y<0||at.x>props.scene.width||at.y>props.scene.height)return
  emit('place',id,tokenPosition(at,props.scene.cell_size,props.scene.snap,props.scene.width,props.scene.height,props.scene.grid_type))
}
function updateRuler(start: Point, end: Point, free: boolean) {
  const scene = props.scene
  ruler = measureRuler(start, end, scene.cell_size, scene.distance_per_cell, scene.grid_type, scene.width, scene.height, free)
}
let stroke: { pointer: number; start: Point; sampled: Point[]; grip?: ReturnType<typeof wallGrip>; control?: boolean; original?: Barrier; preview: Barrier } | undefined
function canInteract(b: Barrier) {
  return props.layer === 'geral' && props.tool === 'select' && b.kind !== 'wall' &&
    (props.master || (b.interactive && props.tokens.some(t => t.layer === 'geral' && t.owner_id === props.userId && inReach(b, t, props.scene.cell_size))))
}
let wallMarker: Graphics | undefined
let wallCursor: Point | undefined
function updateWallMarker() {
  if (!wallMarker) return
  wallMarker.clear()
  if (!wallCursor || drag) return
  const at = toWorld(wallCursor, camera)
  const target = controlHeld && !stroke ? controlTarget(at)?.grip?.point
    : props.wallOptions.brush === 'line' && !stroke?.original ? connectionPoint(props.scene.barriers, at, camera.scale) : undefined
  if (target) wallMarker.circle(target.x, target.y, 7 / camera.scale)
    .fill({ color: 0x36efce, alpha: .55 }).stroke({ color: 0x79ffe5, width: 2 / camera.scale })
}
let controlHeld = false
function wallModifier(event: KeyboardEvent | FocusEvent) {
  const held = 'ctrlKey' in event && (event.ctrlKey || event.metaKey)
  if (controlHeld === held) return
  controlHeld = held
  if (props.tool === 'walls') paint()
}
function controlTarget(at: Point) {
  const original = hitBarrier(props.scene.barriers.filter(b => b.kind === 'wall'), at, 8 / camera.scale)
  if (original) return { original, grip: wallGrip(original.points, at, camera.scale, true) }
}
function wallPoint(at: Point, connect = false) {
  if (connect) {
    const target = connectionPoint(props.scene.barriers, at, camera.scale)
    if (target) return target
  }
  const scene = props.scene
  const step = props.wallOptions.snap && scene.grid_type === 'square' ? scene.cell_size : 1
  const limit = (n: number, max: number) => Math.max(0, Math.min(max, Math.round(n / step) * step))
  return { x: limit(at.x, scene.width), y: limit(at.y, scene.height) }
}
let erasing: { pointer: number; partial: boolean; radius: number; path: Point[]; preview: Barrier[] } | undefined
let eraserCursor: Point | undefined
function eraserRadius() {
  return props.wallOptions.partial ? props.scene.cell_size / 2 : Math.min(512, Math.max(1, 8 / camera.scale))
}
function eraseTo(at: Point) {
  eraserCursor = at
  const gesture = erasing
  if (gesture) {
    const { path, radius, partial } = gesture
    const start = path.at(-1) ?? at
    const distance = Math.hypot(at.x - start.x, at.y - start.y)
    const steps = Math.min(512 - path.length, Math.max(1, Math.ceil(distance / (radius * .5))))
    if (!path.length || distance > .01) {
      for (let i = 1; i <= steps; i++) {
        const sample = { x: start.x + (at.x - start.x) * i / steps, y: start.y + (at.y - start.y) * i / steps }
        path.push(sample)
        gesture.preview = eraseAt(gesture.preview, sample, radius, partial)
      }
    }
  }
  paint()
}
function cancelDrawing() {
  if (!stroke && !erasing) return false
  stroke = undefined
  erasing = undefined
  eraserCursor = undefined
  paint()
  return true
}
function leaveBoard() {
  if (wallCursor) { wallCursor = undefined; paint() }
  if (!erasing && eraserCursor) { eraserCursor = undefined; paint() }
}
function beginWall(pointer: number, at: Point, control: boolean) {
  const { brush, kind, interactive, transparent } = props.wallOptions
  const target = control && brush !== 'eraser' ? controlTarget(at) : undefined
  const start = wallPoint(at, brush === 'line' && !target)
  if (brush === 'eraser') {
    erasing = { pointer, partial: props.wallOptions.partial, radius: eraserRadius(), path: [], preview: props.scene.barriers }
    eraseTo(at)
    return
  }
  if (target || brush === 'edit') {
    const original = target?.original ?? hitBarrier(props.scene.barriers, at, 8 / camera.scale)
    if (brush === 'edit') emit('pickWall', original?.id ?? '')
    if (original) {
      const grip = original.kind === 'wall' ? wallGrip(original.points, at, camera.scale, control) : undefined
      stroke = { pointer, start, sampled: [], original, grip, control, preview: original }
    }
  } else {
    stroke = { pointer, start, sampled: [start], preview: { id: '', kind, interactive, transparent, showInterior: !!props.wallOptions.showInterior, open: false, points: [start] } }
  }
  paint()
}
function updateWall(at: Point) {
  if (!stroke) return
  const end = wallPoint(at, !stroke.original && props.wallOptions.brush === 'line')
  const { original, start, sampled, grip, control } = stroke
  if (original && grip) {
    const moved = start.x !== end.x || start.y !== end.y
    stroke.preview = moved || (grip.insert && control)
      ? { ...original, points: stretch(original.points, grip, moved ? end : grip.point) }
      : original
  } else if (original) {
    stroke.preview = { ...original, points: original.points.map(p => ({ x: p.x + end.x - start.x, y: p.y + end.y - start.y })) }
  } else {
    const last = sampled.at(-1)!
    const pencil = props.wallOptions.brush === 'pencil'
    const close = pencil && sampled.length >= 3 && Math.hypot(end.x - start.x, end.y - start.y) * camera.scale <= 8
    const points = shape(props.wallOptions.brush, start, close ? start : end, sampled)
    stroke.preview.points = points.filter((p, i) => !i || Math.hypot(p.x - points[i-1]!.x,p.y - points[i-1]!.y) >= 1)
    if (pencil && !close && sampled.length < 256 &&
      Math.hypot(end.x - last.x, end.y - last.y) * camera.scale >= 5) sampled.push(end)
  }
  paint()
}
function down(event: PointerEvent) {
  if (stroke || erasing || drag || manipulation || !app || !host.value) return
  if (![0, 1, 2].includes(event.button)) return
  event.preventDefault(); host.value.focus(); host.value.setPointerCapture(event.pointerId)
  const screen = point(event), at = toWorld(screen, camera)
  if (event.button === 0 && props.placingStairs && props.master && props.layer === 'fundo') {
    if (!props.locked) emit('stair', at)
    return
  }
  if (event.button === 0 && props.tool === 'walls' && props.master && props.layer === 'fundo') {
    if (!props.locked) beginWall(event.pointerId, at, event.ctrlKey || event.metaKey)
    return
  }
  if (event.button === 0 && props.tool === 'select' && props.layer === 'geral' && !props.locked && !hitToken(at)) {
    const opening = hitBarrier(props.scene.barriers.filter(canInteract), at, 8 / camera.scale, true)
    if (opening && (!props.scene.fog || tokenPointVisible(at, props.scene.fog.view))) {
      emit('wall', { action: 'toggle', id: opening.id, open: opening.open })
      return
    }
  }
  if (event.button === 2) {
    rightClick = { x: event.clientX, y: event.clientY, time: performance.now() }
    const hit = hitToken(at)
    const contextToken = hit && !props.locked && canMove(hit) ? hit : undefined
    drag = { pointer: event.pointerId, mode: 'pan', start: screen, camera: { ...camera }, contextToken }
    return
  }
  const selected=selectedImage()
  if(selected&&props.tool==='select'&&!props.locked&&event.button===0){
    const handle=handleAt(selected,at)
    if(handle>=0){manipulation={pointer:event.pointerId,id:selected.id,rect:{...selected.rect},preview:{...selected.rect},handle,free:event.altKey,at,startAngle:Math.atan2(at.y-selected.rect.y-selected.rect.height/2,at.x-selected.rect.x-selected.rect.width/2)};return}
  }
  if (props.tool === 'measure' && event.button === 0) {
    updateRuler(at, at, event.altKey); drag = { pointer: event.pointerId, mode: 'measure', start: at, camera: { ...camera } }
  } else {
    const hit = props.tool === 'select' && event.button === 0 ? hitToken(at) : undefined
    if (hit) {
      emit('select', hit.id)
      if (!props.locked && canMove(hit)) drag = { pointer: event.pointerId, mode: 'token', token: hit, start: at, offset: { x: at.x - hit.x, y: at.y - hit.y }, camera: { ...camera }, position: { x: hit.x, y: hit.y } }
    } else {
      const object=props.master&&props.tool==='select'&&event.button===0?[...props.objects].reverse().find(object=>object.layer===props.layer&&contains(at,object)):undefined
      const background=props.master&&props.tool==='select'&&props.layer==='fundo'&&event.button===0?backgroundBounds():undefined
      const rect=object||background
      if(rect && (object||contains(at,rect)) && !props.locked){
        emit('select',object?`object:${object.id}`:'background')
        drag={pointer:event.pointerId,mode:object?'object':'background',object,rect:{x:rect.x,y:rect.y,width:rect.width,height:rect.height,rotation:rect.rotation??0},start:at,camera:{...camera},offset:{x:at.x-rect.x,y:at.y-rect.y},position:{x:rect.x,y:rect.y}}
      } else {
        if (props.tool === 'select') emit('select', '')
        drag = { pointer: event.pointerId, mode: 'pan', start: screen, camera: { ...camera } }
        if (props.tool === 'select' && event.button === 0 && !rect) holdForPing(at)
      }
    }
  }
  paint()
}
function move(event: PointerEvent) {
  if (props.tool === 'walls' && props.wallOptions.brush !== 'eraser') {
    wallCursor = point(event)
    if (!stroke && !drag && wallMarker && (controlHeld || props.wallOptions.brush === 'line')) {
      updateWallMarker()
      app?.render()
    }
  }
  if (!drag && props.tool === 'walls' && props.wallOptions.brush === 'eraser') {
    if (!erasing || erasing.pointer === event.pointerId) eraseTo(toWorld(point(event), camera))
    return
  }
  if (stroke) {
    if (stroke.pointer === event.pointerId) updateWall(toWorld(point(event), camera))
    return
  }
  if(host.value&&!drag&&!manipulation){
    const selected=selectedImage(),at=toWorld(point(event),camera)
    const handle=selected&&!props.locked?handleAt(selected,at):-1
    const overOpening = props.tool === 'select' && hitBarrier(props.scene.barriers.filter(canInteract), at, 8 / camera.scale, true)
    host.value.style.cursor = props.tool === 'walls' ? 'crosshair' : overOpening ? 'pointer' : handle===4?'grab':handle>=0?'crosshair':''
  }
  if(manipulation){
    if(manipulation.pointer!==event.pointerId)return
    manipulation.at=toWorld(point(event),camera)
    updateManipulation(event.altKey);return
  }
  if (!drag || drag.pointer !== event.pointerId) return
  const at = point(event)
  if (drag.mode === 'pan') {
    const dx = at.x - drag.start.x, dy = at.y - drag.start.y
    if (pingTimer) {
      if (Math.hypot(dx, dy) < 5) return
      cancelPing()
    }
    if (drag.contextToken && Math.hypot(dx, dy) >= 4) drag.moved = true
    if (!drag.contextToken || drag.moved) {
      camera.x = drag.camera.x + dx
      camera.y = drag.camera.y + dy
    }
  }
  if (drag.mode === 'measure') { drag.position = toWorld(at, camera); updateRuler(drag.start, drag.position, event.altKey) }
  if(drag.mode==='object'||drag.mode==='background'){const atWorld=toWorld(at,camera);drag.position={x:Math.max(0,Math.min(props.scene.width-drag.rect!.width,atWorld.x-drag.offset!.x)),y:Math.max(0,Math.min(props.scene.height-drag.rect!.height,atWorld.y-drag.offset!.y))}}
  if (drag.mode === 'token') {
    const worldPoint = toWorld(at, camera),token=drag.token!
    if(Math.hypot(worldPoint.x-drag.start.x,worldPoint.y-drag.start.y)*camera.scale>=3)drag.moved=true
    if(drag.moved)drag.size=minimumTokenSize(tokenBounds(token,props.scene.cell_size,token.token_url?tokenTextures.get(token.token_url):undefined),props.scene.cell_size,props.scene.grid_type)
    const target = tokenPosition({ x: worldPoint.x - drag.offset!.x, y: worldPoint.y - drag.offset!.y }, props.scene.cell_size, props.scene.snap, props.scene.width, props.scene.height, props.scene.grid_type,drag.size??token)
    const size = drag.size ?? token
    const radius = Math.min(size.width ?? props.scene.cell_size, size.height ?? props.scene.cell_size) / 2
    if (token.layer !== 'geral' || !blocksMove(props.scene.barriers, token, target, radius)) drag.position = target
  }
  paint()
}
function updateManipulation(free:boolean){
  if(!manipulation)return
  const m=manipulation,r=m.rect,at=m.at;m.free=free
  const next=m.handle===4?{...r,rotation:rotationAngle((r.rotation??0)+(Math.atan2(at.y-r.y-r.height/2,at.x-r.x-r.width/2)-m.startAngle)*180/Math.PI,free)}:resizeImage(r,at,m.handle,{proportional:!free,cell:props.scene.grid_type==='none'?1:props.scene.cell_size})
  if(next.x>=-1e-8&&next.y>=-1e-8&&next.x+next.width<=props.scene.width+1e-8&&next.y+next.height<=props.scene.height+1e-8)m.preview={...next,x:Math.max(0,next.x),y:Math.max(0,next.y)}
  paint()
}
function up(event: PointerEvent) {
  if (erasing) {
    if (erasing.pointer !== event.pointerId) return
    if (event.type !== 'pointercancel' && !props.locked) {
      eraseTo(toWorld(point(event), camera))
      const { path, radius, partial } = erasing
      emit('wall', { action: 'erase', path, radius, partial })
    }
    erasing = undefined
    paint()
    return
  }
  if (stroke) {
    if (stroke.pointer !== event.pointerId) return
    if (event.type !== 'pointercancel' && !props.locked) {
      updateWall(toWorld(point(event), camera))
      const { original, preview } = stroke
      if (original && JSON.stringify(original.points) !== JSON.stringify(preview.points)) {
        emit('wall', { action: 'edit', id: original.id, barrier: preview })
      } else if (!original && preview.points.length > 1) emit('wall', { action: 'create', barrier: preview })
    }
    stroke = undefined
    paint()
    return
  }
  if(manipulation){if(manipulation.pointer!==event.pointerId)return;const m=manipulation;manipulation=undefined;if(host.value?.hasPointerCapture(event.pointerId))host.value.releasePointerCapture(event.pointerId);if(event.type!=='pointercancel'){if(m.id.startsWith('token:')){if(m.handle===4)emit('rotate',m.id.slice(6),m.preview.rotation??0,m.free);else emit('resize',m.id.slice(6),m.preview)}else emit('transform',m.id,m.preview)};paint();return}
  if (!drag || drag.pointer !== event.pointerId) return
  cancelPing()
  if(drag.mode==='measure')ruler=undefined
  const finished = drag; drag = undefined
  if (host.value?.hasPointerCapture(event.pointerId)) host.value.releasePointerCapture(event.pointerId)
  if (event.type !== 'pointercancel' && finished.contextToken && !finished.moved && !props.locked) {
    const token = props.tokens.find(token => token.id === finished.contextToken?.id)
    if (token && canMove(token)) {
      if (rightClick) rightClick = { x: event.clientX, y: event.clientY, time: performance.now() }
      emit('select', token.id)
      emit('properties', token.id)
    }
  }
  if (event.type !== 'pointercancel' && finished.mode === 'token' && finished.position && (finished.position.x!==finished.token!.x || finished.position.y!==finished.token!.y || (finished.moved&&finished.size&&(finished.size.width!==finished.token!.width||finished.size.height!==finished.token!.height)))) emit('move', finished.token!.id, finished.position)
  if(event.type!=='pointercancel'&&(finished.mode==='object'||finished.mode==='background')&&finished.rect&&finished.position&&(Math.abs(finished.rect.x-finished.position.x)>0.5||Math.abs(finished.rect.y-finished.position.y)>0.5))emit('transform',finished.object?.id||'background',{...finished.rect,...finished.position})
  paint()
}
function wheel(event: WheelEvent) { event.preventDefault(); if (!stroke && !erasing && !drag && !manipulation) { camera = zoomAt(camera, point(event), camera.scale * Math.exp(-event.deltaY * 0.001)); emit('zoom', Math.round(camera.scale * 100)); paint() } }
function zoomBy(factor: number) { if (!host.value) return; camera = zoomAt(camera, { x: host.value.clientWidth / 2, y: host.value.clientHeight / 2 }, camera.scale * factor); emit('zoom', Math.round(camera.scale * 100)); paint() }
function center() {
  if (!host.value) return
  camera.scale = Math.max(0.02, Math.min(1, Math.min((host.value.clientWidth - 140) / props.scene.width, (host.value.clientHeight - 140) / props.scene.height)))
  camera.x = (host.value.clientWidth - props.scene.width * camera.scale) / 2; camera.y = (host.value.clientHeight - props.scene.height * camera.scale) / 2
  emit('zoom', Math.round(camera.scale * 100)); ruler = undefined; paint()
}
function keyboard(event: KeyboardEvent) {
  if((event.target as HTMLElement).closest('input,textarea,select,[contenteditable="true"]'))return
  if(event.key==='Alt'&&drag?.mode==='measure'){event.preventDefault();updateRuler(drag.start,drag.position??drag.start,event.altKey);paint();return}
  if(event.key==='Alt'&&manipulation){event.preventDefault();updateManipulation(event.altKey);return}
  if(event.type==='keyup')return
  if (props.tool === 'walls') {
    if (event.key === 'Escape') { cancelDrawing(); emit('pickWall', ''); paint() }
    if (event.key === 'Delete' && props.wallId && !props.locked) emit('wall', {action:'remove', id:props.wallId})
    return
  }
  if(event.key==='Delete'){
    if(event.repeat||event.ctrlKey||event.metaKey||event.altKey||!props.master||props.locked||drag||manipulation||props.tool!=='select')return
    const token=props.tokens.find(t=>t.id===props.selected&&t.layer===props.layer)
    const object=props.objects.find(o=>`object:${o.id}`===props.selected&&o.layer===props.layer)
    if(token||object){event.preventDefault();emit('remove',props.selected)}
    return
  }
  if (event.key === 'Escape') { cancelPing(); manipulation=undefined;drag=undefined;ruler = undefined; emit('select', ''); paint(); return }
  const token = props.tokens.find(t => t.id === props.selected)
  if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) {
    if (token && token.layer === props.layer && !props.locked && canMove(token)) {
      event.preventDefault()
      emit('properties', token.id)
    }
    return
  }
  const directions: Record<string, Point> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } }
  const direction = directions[event.key]
  if (!token || token.layer!==props.layer || !direction || !canMove(token) || props.locked) return
  event.preventDefault(); emit('move', token.id, tokenPosition({ x: token.x + direction.x * props.scene.cell_size, y: token.y + direction.y * props.scene.cell_size }, props.scene.cell_size, props.scene.snap, props.scene.width, props.scene.height, props.scene.grid_type,token))
}
// Recreate the render tree when changing grid topology. Keep camera and loaded
// textures, but discard the previous shape's graphics and mask/render state.
watch(() => props.scene.grid_type, () => {
  if(!app||!world||disposed)return
  drag=undefined;manipulation=undefined
  const previous=world
  world=new Container()
  app.stage.removeChild(previous)
  clear(previous)
  previous.destroy()
  app.stage.addChild(world)
  paint()
}, {flush:'post'})
watch(() => [props.tokens, props.objects, props.scene, props.selected,props.layer,props.wallId,props.rulerColor], paint, { deep: true })
watch([()=>props.scene.width,()=>props.scene.height],()=>{manipulation=undefined;drag=undefined;center()})
watch(() => [props.tool,props.layer,props.wallOptions.brush,props.wallOptions.partial], () => { cancelPing(); stroke=undefined; erasing=undefined; eraserCursor=undefined; manipulation=undefined;drag = undefined; paint() })
onMounted(async () => {
  window.addEventListener('keydown', wallModifier)
  window.addEventListener('keyup', wallModifier)
  window.addEventListener('blur', wallModifier)
  window.addEventListener('blur', cancelTokenDrag)
  document.addEventListener('contextmenu', preventBrowserMenu, true)
  document.addEventListener('pointerdown', resetRightClick, true)
  for (let index = 0; index < 4; index++) fogBuffers.push(document.createElement('canvas'))
  const instance = new Application()
  try {
    await instance.init({ width: host.value?.clientWidth || 800, height: host.value?.clientHeight || 600, background: '#15141c', antialias: true, autoDensity: true, resolution: Math.min(devicePixelRatio, 2), autoStart: false })
    if (disposed) { instance.destroy(true, { children: true }); return }
    app = instance; world = new Container(); app.stage.addChild(world); host.value!.appendChild(app.canvas)
    observer = new ResizeObserver(() => {
      if (!app || !host.value) return
      const centerPoint = toWorld({ x: app.screen.width / 2, y: app.screen.height / 2 }, camera)
      const width = host.value.clientWidth, height = host.value.clientHeight
      app.renderer.resize(width, height)
      camera.x = width / 2 - centerPoint.x * camera.scale; camera.y = height / 2 - centerPoint.y * camera.scale
      paint()
    }); observer.observe(host.value!)
    host.value!.addEventListener('wheel', wheel, { passive: false }); center(); void loadBackground();void loadObjects();void loadTokenImages()
  } catch { failure.value = 'Não foi possível iniciar o cenário. Verifique se a aceleração gráfica do navegador está habilitada e recarregue a página.' }
})
onBeforeUnmount(() => {
  cancelPing()
  window.removeEventListener('keydown', wallModifier)
  window.removeEventListener('keyup', wallModifier)
  window.removeEventListener('blur', wallModifier)
  window.removeEventListener('blur', cancelTokenDrag)
  document.removeEventListener('contextmenu', preventBrowserMenu, true); document.removeEventListener('pointerdown', resetRightClick, true); disposed = true;tokenVersion++;tokenAbort?.abort(); backgroundVersion++; backgroundAbort?.abort();objectVersion++;objectAbort?.abort(); observer?.disconnect(); host.value?.removeEventListener('wheel', wheel); if (app) app.destroy(true, { children: true }); for(const texture of backgrounds.values())texture.destroy(true);for(const mask of floorMasks.values())mask.texture.destroy(true);for(const texture of objectTextures.values())texture.destroy(true);for(const texture of tokenTextures.values())texture.destroy(true) })
defineExpose({ cancelDrawing, zoomBy, center, placementPoint, focus:()=>host.value?.focus() })
</script>
<template><div ref="host" class="pixi-board" :style="placingStairs ? {cursor:'crosshair'} : undefined" :class="`tool-${tool}`" tabindex="0" role="application" aria-label="Cenário da mesa. Arraste para navegar, use a roda para zoom. Selecione um token e use as setas para movê-lo ou Delete para excluir. Imagens: cantos mantêm proporção no grid; Alt permite tamanho livre." @dragover="dragOver" @drop="dropCharacter" @pointerdown="down" @pointermove="move" @pointerleave="leaveBoard" @pointerup="up" @pointercancel="up" @lostpointercapture="cancelTokenDrag" @contextmenu.prevent @dblclick="doubleClick" @keydown="keyboard" @keyup="keyboard"><p v-if="failure" role="alert" class="board-failure">{{ failure }}</p><p v-if="backgroundLoading" class="background-status" role="status">Carregando imagem…</p><p v-if="tokenImageError" class="background-status" role="alert">{{ tokenImageError }}</p><p v-if="backgroundError" class="background-status" role="alert">{{ backgroundError }}</p></div><canvas ref="fog" class="board-fog" hidden aria-hidden="true"></canvas>
  <div v-if="scene.pings?.length" class="ping-layer" aria-hidden="true">
    <span v-for="ping in scene.pings" :key="ping.id" class="map-ping"
      :style="{ color:ping.color, left:(pingCamera.x + ping.x * pingCamera.scale) + 'px', top:(pingCamera.y + ping.y * pingCamera.scale) + 'px' }"></span>
  </div>
  <MovementRuler v-if="movement" v-bind="movement" :color="rulerColor" :scene="scene" />
</template>
<style scoped>.pixi-board{width:100%;height:100%;overflow:hidden;touch-action:none;outline:none;position:relative}.pixi-board:focus-visible{box-shadow:inset 0 0 0 2px #b48ce9}.pixi-board :deep(canvas){display:block}.board-fog{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}.board-fog[hidden]{display:none}.tool-pan{cursor:grab}.tool-measure{cursor:crosshair}.board-failure{padding:40px;color:#ffd1d8;max-width:500px}.background-status{position:absolute;bottom:65px;left:20px;background:#2d203c;color:#e0caef;font-size:11px;padding:10px;border-radius:6px;z-index:2}</style>

<style scoped>
.ping-layer { position:absolute;inset:0;overflow:hidden;pointer-events:none }
.map-ping { position:absolute;width:12px;height:12px;transform:translate(-50%,-50%);border-radius:50%;
  background:currentColor;box-shadow:0 0 0 2px white,0 0 0 4px #21172b;animation:ping-fade 2.6s forwards }
.map-ping::before,.map-ping::after { content:'';position:absolute;inset:-24px;border-radius:50%;border:3px solid currentColor;
  box-shadow:0 0 3px #17131e,inset 0 0 3px #17131e;animation:ping-wave 1s ease-out 3 both }
.map-ping::after { animation-delay:.38s }
@keyframes ping-wave { from { transform:scale(.23);opacity:1 } to { transform:scale(1.25);opacity:0 } }
@keyframes ping-fade { 0%,80% { opacity:1 } 100% { opacity:0;visibility:hidden } }
@media (prefers-reduced-motion:reduce) { .map-ping::before,.map-ping::after { animation:none } }
</style>
