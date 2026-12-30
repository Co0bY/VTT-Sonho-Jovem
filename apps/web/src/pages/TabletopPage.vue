<script setup lang="ts">
import DiceLauncher from '../components/DiceLauncher.vue'
import GroupList from '../components/GroupList.vue'
import ImagePicker from '../components/ImagePicker.vue'
import FilterSelect from '../components/FilterSelect.vue'
import { selectOptions } from '../tabletop/select-options'
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import DiceRollOverlay from '../components/DiceRollOverlay.vue'
import { newDiceBatches } from '../tabletop/dice-visuals'
import { createDiceSound } from '../tabletop/dice-sound'
import BarrierTools from '../components/BarrierTools.vue'
import type { WallAction, WallOptions } from '../tabletop/barriers'
import FloorPicker from '../components/FloorPicker.vue'
import TabletopBoard from '../components/TabletopBoard.vue'
import ScenesMenu from '../components/ScenesMenu.vue'
import { macroMessage, reductions, type MacroAction, type MacroMessage } from '../tabletop/sheet-macros'
import CharacterDialog from '../components/CharacterDialog.vue'
import CharacterCardDialog from '../components/CharacterCardDialog.vue'
import { editorHtml } from '../tabletop/rich-text'
import CharactersPanel from '../components/CharactersPanel.vue'
import TokenPropertiesDialog from '../components/TokenPropertiesDialog.vue'
import ImageTransformDialog from '../components/ImageTransformDialog.vue'
import type { MapPing, ChatPage, Tabletop, Tool, Token, TokenPropertiesUpdate, Scene, Layer, Rect, Character, CharacterCard, Message } from '../tabletop/types'
import { squareAt, type Point } from '../tabletop/geometry'
const route = useRoute()
const id = String(route.params.id)
const endpoint = `campaigns/${encodeURIComponent(id)}/tabletop`
const state = ref<Tabletop>(), loading = ref(true), busy = ref(false), error = ref(''), accessDenied = ref(false), loginRequired = ref(false), networkError = ref('')
const tool = ref<Tool>('select'), selected = ref(''), zoom = ref(100), panel = ref('chat'), sidebar = ref(true)
const board = ref<InstanceType<typeof TabletopBoard>>(), chatList = ref<HTMLElement>()
const draft = ref('')
const hasOlderMessages = ref(false), loadingOlderMessages = ref(false), historyError = ref(false)

const presentationCard=ref<CharacterCard|null>(null),presentationError=ref('')
const presentationQueue:CharacterCard[]=[]
let presentationCursor:string|undefined
const compactCharacters=ref(false)
const characterDialog=ref(false),characterTarget=ref<Character|null>(null)
const characterEditor = ref<InstanceType<typeof CharacterDialog>>()

const placingStairs = ref(false)
const editingLayer=ref<Layer>('geral'),objectName=ref(''),objectFile=ref<File>(),objectInput=ref<HTMLInputElement>()
const transformTarget=ref<{id:string;name:string;rect:Rect;layer:Layer}|null>(null)
const master = computed(() => state.value?.role === 'mestre')
const wallOptions = ref<WallOptions>({ kind: 'wall', brush: 'line', partial: false, interactive: false, transparent: false, snap: false })
const wallId = ref('')
const selectedWall = computed(() => state.value?.scene.barriers?.find(w => w.id === wallId.value))
function pickWall(id: string) {
  wallId.value = id
  const wall = selectedWall.value
  if (wall) Object.assign(wallOptions.value, { kind: wall.kind, showInterior: !!wall.showInterior, interactive: wall.interactive, transparent: wall.transparent })
}
function toggleWalls() {
  if (tool.value === 'walls') {
    editingLayer.value = 'geral'
    tool.value = 'select'
    return
  }
  editingLayer.value = 'fundo'
  selected.value = ''
  sidebar.value = true
  tool.value = 'walls'
}
watch(tool, mode => { if (mode !== 'walls') wallId.value = '' })
function openPanel(name: string) {
  if (tool.value === 'walls') toggleWalls()
  panel.value = name
  sidebar.value = true
}
let savingWall = false
let queuedUndo = false
async function changeWall(change: WallAction) {
  if (busy.value) return
  savingWall = true
  const ok = await action(async () => { await api(`${endpoint}/barriers`, { ...change, sceneId: state.value?.scene.id }) })
  savingWall = false
  if (ok && ['remove','erase','undo'].includes(change.action)) pickWall('')
  if (queuedUndo) {
    queuedUndo = false
    if (ok) undoWall()
  }
}
function undoWall() {
  if (!master.value || tool.value !== 'walls' || editingLayer.value !== 'fundo') return
  if (board.value?.cancelDrawing()) return
  if (savingWall) { queuedUndo = true; return }
  const id = state.value?.scene.undoBarrier
  if (id && !busy.value) void changeWall({ action: 'undo', id })
}
function wallShortcut(event: KeyboardEvent) {
  if (!master.value || tool.value !== 'walls' || event.defaultPrevented || !(event.ctrlKey || event.metaKey)
    || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'z') return
  const target = event.target
  if (target instanceof HTMLElement && target.closest('textarea,input:not([type=checkbox]),select,[contenteditable=true],[role=dialog]')) return
  if (document.querySelector('.q-dialog')) return
  event.preventDefault()
  if (!event.repeat) undoWall()
}
const sharedCharacter = computed(() => !!characterTarget.value && !master.value && characterTarget.value.owner_id !== state.value?.user.id)
const tokenPropertiesId = ref('')
const tokenProperties = computed(() => {
  const token = state.value?.tokens.find(item => item.id === tokenPropertiesId.value)
  return token && (master.value || (token.layer === 'geral' && token.owner_id === state.value?.user.id)) ? token : undefined
})
const tokenCharacter = computed(() => state.value?.characters.find(character => character.id === tokenProperties.value?.character_id))
const tokenBarFields = computed(() => {
  const sheet = tokenCharacter.value?.sheet
  return sheet?.version === 2 ? sheet.pages.flatMap(page => page.fields) : sheet?.fields ?? []
})
watch(tokenProperties, token => { if (!token) tokenPropertiesId.value = '' })
const selectedToken = computed(() => state.value?.tokens.find(t => t.id === selected.value))
const tokenRolls = computed(() => {
  const token = selectedToken.value
  if (!token || (!master.value && token.owner_id !== state.value?.user.id)) return []
  const sheet = state.value?.characters.find(character => character.id === token.character_id)?.sheet
  if (sheet?.version !== 2) return []
  const fields = sheet.pages.flatMap(page => page.fields)
  return (sheet.macros ?? []).flatMap(rule => {
    if (rule.event !== 'clique' || rule.action.kind !== 'rolar') return []
    const field = fields.find(field => field.id === rule.fieldId)
    return field?.tokenShortcut === true ? [{ id: field.id, label: field.label || field.reference, value: field.value, action: rule.action, fields }] : []
  })
})
const loginLink = `/?retorno=${encodeURIComponent(`/mesas/${id}`)}`
const editingLayers = selectOptions({ fundo: 'Fundo', mestre: 'Mestre · só você vê', geral: 'Geral' })
const tabs = [{ id: 'chat', label: 'Chat', icon: '☷' }, { id: 'characters', label: 'Personagens', icon: '◉' }, { id: 'members', label: 'Grupo', icon: '♙' }, { id: 'settings', label: 'Cenários', icon: '▦' },{ id:'layers',label:'Camadas',icon:'▱' }]
let timer: ReturnType<typeof setTimeout> | undefined, disposed = false, revision = 0
const abort = new AbortController()
class ApiError extends Error { constructor(message: string, readonly status: number) { super(message) } }
async function api<T>(path: string, body?: object | FormData): Promise<T> {
  const response = await fetch(`/api/${path}`, { method: body ? 'POST' : 'GET', credentials: 'same-origin', signal: abort.signal, headers: body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}, body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new ApiError(response.status === 413 ? 'A imagem deve ter no máximo 10 MB.' : data.message || 'Não foi possível concluir a ação.', response.status)
  return data
}
function report(e: unknown) {
  if (disposed) return
  error.value = e instanceof Error ? e.message : 'Falha ao conectar com a mesa.'
  if (e instanceof ApiError && (e.status === 401 || e.status === 403)) { accessDenied.value = true; loginRequired.value = e.status === 401; state.value = undefined }
}
const diceSound=createDiceSound()
const diceQueue:ReturnType<typeof newDiceBatches>=[]
const activeDice=ref<(typeof diceQueue)[number]>()
const diceMuted=ref(localStorage.getItem('vtt-dice-muted')==='true')
function unlockDiceSound(){if(!diceMuted.value)diceSound.unlock()}
function toggleDiceSound(){
  diceMuted.value=!diceMuted.value
  localStorage.setItem('vtt-dice-muted',String(diceMuted.value))
  unlockDiceSound()
}
function nextDiceBatch(){
  activeDice.value=diceQueue.shift()
  if(activeDice.value&&!diceMuted.value)diceSound.play(activeDice.value.dice.length)
}
function dismissDice() {
  if (activeDice.value) nextDiceBatch()
}
function scrollChatToEnd() {
  const element = chatList.value
  if (element) element.scrollTop = element.scrollHeight
}

async function loadOlderMessages() {
  const first = state.value?.messages[0]
  if (!first || !hasOlderMessages.value || loadingOlderMessages.value) return
  loadingOlderMessages.value = true
  historyError.value = false
  try {
    const history = await api<ChatPage>(`${endpoint}/messages?before=${first.id}`)
    if (disposed || !state.value) return
    const element = chatList.value
    const anchor = element?.querySelector('.chat-message')
    const top = anchor?.getBoundingClientRect().top
    state.value.messages = [...history.messages, ...state.value.messages]
    hasOlderMessages.value = history.hasOlderMessages
    await nextTick()
    if (element && element === chatList.value && anchor && top !== undefined) {
      element.scrollTop += anchor.getBoundingClientRect().top - top
    }
  } catch (e) {
    if (disposed) return
    if (e instanceof ApiError && [401, 403].includes(e.status)) report(e)
    else historyError.value = true
  } finally {
    loadingOlderMessages.value = false
  }
}

function onChatScroll(event: Event) {
  if ((event.currentTarget as HTMLElement).scrollTop <= 24 && !historyError.value) {
    void loadOlderMessages()
  }
}

async function refresh() {
  const requested = revision
  const previous = state.value?.messages
  const cursor = previous?.at(-1)?.id ?? '0'
  const data = await api<Tabletop>(previous ? `${endpoint}?after=${cursor}` : endpoint)
  if (disposed || requested !== revision) return
  const element = chatList.value
  const shouldScroll = !state.value || !element || element.scrollHeight - element.scrollTop - element.clientHeight < 90
  if (state.value?.scene.id && state.value.scene.id !== data.scene.id) {selected.value='';wallId.value='';transformTarget.value=null}
  diceQueue.push(...newDiceBatches(previous, data.messages))
  if (previous && state.value) {
    data.messages = data.messages.length ? [...state.value.messages, ...data.messages] : state.value.messages
  } else {
    hasOlderMessages.value = data.hasOlderMessages ?? false
  }
  if(!activeDice.value)nextDiceBatch()
  state.value = data
  if (characterDialog.value && characterTarget.value) {
    const current = data.characters.find(character => character.id === characterTarget.value?.id)
    if (!current || (!master.value && current.owner_id !== characterTarget.value.owner_id)) characterDialog.value = false
    else Object.assign(characterTarget.value, { wardrobe: current.wardrobe, token_url: current.token_url })
  }
  if (shouldScroll && element) {
    await nextTick()
    if (element === chatList.value) scrollChatToEnd()
  }
  const presentations=await api<{cursor:string;events:{id:string;card:CharacterCard}[]}>(`${endpoint}/presentations${presentationCursor===undefined?'':`?after=${presentationCursor}`}`)
  if(disposed||requested!==revision)return
  presentationCursor=presentations.cursor
  if(!master.value){for(const event of presentations.events)presentationQueue.push(event.card);if(!presentationCard.value&&presentationQueue.length)presentationCard.value=presentationQueue.shift()!}
  if(selected.value && selected.value!=='background'&&!data.tokens.some(t=>t.id===selected.value)&&!data.objects.some(object=>`object:${object.id}`===selected.value))selected.value=''
  if(transformTarget.value&&transformTarget.value.id!=='background'&&!data.objects.some(object=>object.id===transformTarget.value!.id))transformTarget.value=null
}
async function poll() {
  if (disposed || accessDenied.value) return
  if (!busy.value) { try { await refresh(); networkError.value = '' } catch (e) { if (e instanceof ApiError && [401,403].includes(e.status)) report(e); else networkError.value = e instanceof Error ? e.message : 'Falha ao atualizar a mesa.' } }
  if (!disposed && !accessDenied.value) timer = setTimeout(poll, 2000)
}
async function action(work: () => Promise<void>) {
  if (busy.value) return false
  busy.value = true; error.value = ''; revision++
  try { await work(); await refresh(); return true } catch (e) { if (e instanceof ApiError && e.status === 403) error.value = e.message; else report(e); return false } finally { busy.value = false }
}
async function moveToken(tokenId: string, point: Point) {
  await action(async () => {
    const token = await api<Token>(`${endpoint}/tokens/${tokenId}/move`, { sceneId: state.value?.scene.id, x: Math.round(point.x), y: Math.round(point.y) })
    if (state.value) state.value.tokens = state.value.tokens.map(t => t.id === tokenId ? {...t,...token} : t)
  })
}
function viewCard(character:Character){presentationError.value='';presentationCard.value={id:character.id,name:character.name,color:character.color,appearance_url:character.appearance_url,token_url:character.token_url,description:editorHtml(character.description,character.description_format)}}
function closeCard(){presentationError.value='';presentationCard.value=presentationQueue.shift()??null}
async function presentCard(characterId:string){
  presentationError.value=''
  const ok=await action(async()=>{await api(`${endpoint}/characters/${characterId}/present`,{})})
  if(!ok)presentationError.value=error.value
}
function openCharacter(character:Character|null=null){
  if (characterEditor.value?.focusSheetWindow()) return
  error.value='';characterTarget.value=character;characterDialog.value=true
}
async function saveCharacter(characterId:string|null,data:FormData){return action(async()=>{await api(characterId?`${endpoint}/characters/${characterId}/settings`:`${endpoint}/characters`,data)})}
function createCharacterFolder(name: string) {
  return action(async () => { await api(`${endpoint}/character-folders`, { name }) })
}
function removeCharacterFolder(folderId: string) {
  return action(async () => { await api(`${endpoint}/character-folders/${folderId}/remove`, {}) })
}
function moveCharacterFolder(characterId: string, folderId: string | null) {
  return action(async () => { await api(`${endpoint}/characters/${characterId}/folder`, { folder_id: folderId }) })
}
async function placeCharacter(characterId:string,point?:Point){
  const character=state.value?.characters.find(character=>character.id===characterId)
  if(!character||!master.value)return
  const position=point??board.value?.placementPoint()??{x:state.value!.scene.width/2,y:state.value!.scene.height/2}
  await action(async()=>{const token=await api<Token>(`${endpoint}/characters/${characterId}/place`,{x:Math.round(position.x),y:Math.round(position.y),layer:editingLayer.value});selected.value=token.id;tool.value='select'})
}
function selectCharacterToken(tokenId:string){const token=state.value?.tokens.find(token=>token.id===tokenId);if(token){editingLayer.value=token.layer;selected.value=token.id;tool.value='select';board.value?.focus()}}
function openTokenProperties(tokenId: string) {
  error.value = ''
  tokenPropertiesId.value = tokenId
}
async function sendPing(point: { x: number; y: number }) {
  const sceneId = state.value?.scene.id
  if (!sceneId) return
  try {
    const ping = await api<MapPing>(`${endpoint}/pings`, { sceneId, ...point })
    const scene = state.value?.scene
    if (scene?.id === sceneId && !scene.pings.some(item => item.id === ping.id)) scene.pings.push(ping)
  } catch (error) { report(error) }
}
async function saveRulerColor(event: Event) {
  const input = event.target as HTMLInputElement
  const color = input.value
  if (!state.value || color === state.value.user.ruler_color) return
  const saved = await action(async () => { await api('preferences/ruler-color', { color }) })
  if (!saved && state.value) input.value = state.value.user.ruler_color
}
function changeWardrobe(characterId: string, data: FormData) {
  return action(async () => { await api(`${endpoint}/characters/${characterId}/wardrobe`, data) })
}
function saveTokenProperties(tokenId: string, properties: TokenPropertiesUpdate) {
  return action(async () => { await api(`${endpoint}/tokens/${tokenId}/properties`, properties) })
}
async function rotateToken(tokenId:string,rotation:number,free:boolean){await action(async()=>{await api(`${endpoint}/tokens/${tokenId}/rotate`,{rotation,free})})}
async function resizeToken(tokenId:string,rect:Rect){await action(async()=>{await api(`${endpoint}/tokens/${tokenId}/resize`,rect)})}
async function removeToken(tokenId: string) { await action(async () => { await api(`${endpoint}/tokens/${tokenId}/remove`, {}); selected.value = '' }) }
async function removeObject(objectId:string){return action(async()=>{await api(`${endpoint}/objects/${objectId}/remove`,{});selected.value=''})}
function removeSelected(targetId:string){if(targetId.startsWith('object:'))void removeObject(targetId.slice(7));else void removeToken(targetId)}
async function sendMacro(message:MacroMessage){return api<Pick<Message,'roll'>>(`${endpoint}/messages`,message)}
async function rollFromToken(roll: { action: Extract<MacroAction, { kind: 'rolar' }>; value: string; fields: { id: string; value: string }[] }) {
  await action(async () => { await sendMacro(macroMessage(roll.action, roll.value, id => roll.fields.find(field => field.id === id)?.value)) })
}
async function launchDice(expression: string, audience: 'all' | 'gm' | 'self') {
  let total: number | undefined
  const sent = await action(async () => {
    const message = await api<{roll:{total:number}}>(`${endpoint}/messages`, {content:`/roll ${expression}`,audience})
    total = message.roll.total
  })
  if (sent) scrollChatToEnd()
  return total
}
async function send(content = draft.value) {
  if (!content.trim()) return
  const sent = await action(async () => {
    await api(`${endpoint}/messages`, { content })
    if (content === draft.value) draft.value = ''
  })
  if (sent) scrollChatToEnd()
}
async function createScene(settings: object) {
  let created: Scene | undefined
  const ok = await action(async () => { created = await api<Scene>(`${endpoint}/scenes`, settings) })
  return ok ? created?.id : undefined
}
async function saveScene(sceneId: string, settings: object) { return action(async () => { await api(`${endpoint}/scenes/${sceneId}/settings`, settings) }) }
watch([tool, editingLayer, () => state.value?.scene.id, () => state.value?.scene.grid_type], () => {
  placingStairs.value = false
}, { flush: 'sync' })

function toggleStairs() {
  tool.value = 'select'
  selected.value = ''
  placingStairs.value = !placingStairs.value
}

const stairDestination = computed(() => {
  const table = state.value
  if (!table) return
  const { stairs, cell_size } = table.scene
  const candidates = selected.value ? table.tokens.filter(t => t.id === selected.value) : table.tokens
  for (const token of candidates) {
    if (token.layer !== 'geral' || (!master.value && token.owner_id !== table.user.id)) continue
    const {col,row} = squareAt(token,cell_size)
    const stair = stairs?.find(s => s.col === col && s.row === row)
    if (stair) return stair.destination
  }
  return undefined
})

async function setStair(at: Point) {
  const scene = state.value?.scene
  if (!scene) return
  const {col,row} = squareAt(at,scene.cell_size)
  const remove = scene.stairs.some(s => s.col === col && s.row === row)
  await action(async () => { await api(`${endpoint}/stairs`, {sceneId:scene.id,col,row,remove}) })
}

async function createFloor() {
  const rootId = state.value?.scene.root_id
  await action(async () => { await api(`${endpoint}/floor/create`, { rootId }) })
}
async function removeFloor(sceneId: string) {
  await action(async () => { await api(`${endpoint}/floor/remove`, { sceneId }) })
}
async function chooseFloor(floor: number) {
  const rootId = state.value?.scene.root_id
  await action(async () => { await api(`${endpoint}/floor`, { rootId, floor }) })
}
async function activateScene(sceneId: string) { return action(async () => { await api(`${endpoint}/scenes/${sceneId}/activate`, {}); selected.value = '' }) }
async function uploadBackground(sceneId: string, file: File) { return action(async () => { const data = new FormData();data.append('image',file);await api(`${endpoint}/scenes/${sceneId}/background`,data) }) }
async function removeScene(sceneId:string){return action(async()=>{await api(`${endpoint}/scenes/${sceneId}/remove`,{})})}
async function saveFolder(folderId:string|null,name:string){return action(async()=>{await api(folderId?`${endpoint}/folders/${folderId}/settings`:`${endpoint}/folders`,{name})})}
async function removeFolder(folderId:string){return action(async()=>{await api(`${endpoint}/folders/${folderId}/remove`,{})})}
async function moveSceneFolder(sceneId:string,folderId:string|null){return action(async()=>{await api(`${endpoint}/scenes/${sceneId}/folder`,{folder_id:folderId})})}
async function setTokenLayer(tokenId:string,value:string){await action(async()=>{await api(`${endpoint}/tokens/${tokenId}/layer`,{layer:value})})}
function editImage(targetId:string,rect:Rect){const object=state.value?.objects.find(object=>object.id===targetId);transformTarget.value={id:targetId,name:object?.name||'Imagem principal de fundo',rect,layer:object?.layer||'fundo'}}
async function transformImage(targetId:string,rect:Rect,targetLayer:Layer=editingLayer.value,sceneSize?:{width:number;height:number;cell_size:number}){return action(async()=>{const path=targetId==='background'?`${endpoint}/scenes/${state.value!.scene.id}/background/transform`:`${endpoint}/objects/${targetId}/transform`;await api(path,{...rect,...(targetId==='background'?{}:{layer:targetLayer}),...(sceneSize?{scene_width:sceneSize.width,scene_height:sceneSize.height,scene_cell_size:sceneSize.cell_size}:{})})})}
async function addImage(){if(!objectFile.value)return;await action(async()=>{const data=new FormData();data.append('name',objectName.value);data.append('layer',editingLayer.value);data.append('image',objectFile.value!);await api(`${endpoint}/objects`,data);objectName.value='';objectFile.value=undefined;if(objectInput.value)objectInput.value.value=''})}
watch(editingLayer,()=>{selected.value='';tool.value='select'},{flush:'sync'})
watch(chatList, scrollChatToEnd, { flush: 'post' })
onMounted(async () => {
  window.addEventListener('click',dismissDice,true)
  window.addEventListener('pointerdown',unlockDiceSound)
  window.addEventListener('keydown',unlockDiceSound)
  window.addEventListener('keydown',wallShortcut)
  try { await refresh() } catch (e) { report(e) } finally { loading.value = false; if (!disposed && !accessDenied.value) timer = setTimeout(poll, 2000) } })
onBeforeUnmount(() => {
  window.removeEventListener('click',dismissDice,true)
  window.removeEventListener('pointerdown',unlockDiceSound)
  window.removeEventListener('keydown',unlockDiceSound)
  window.removeEventListener('keydown',wallShortcut)
  diceSound.close()
  disposed = true; abort.abort(); if (timer) clearTimeout(timer) })
</script>

<template>
  <div class="tabletop-page">
    <DiceRollOverlay v-if="activeDice" :key="activeDice.id" :dice="activeDice.dice" />
    <header class="table-header"><router-link to="/" class="table-back" aria-label="Voltar às minhas mesas">‹ <span>Minhas mesas</span></router-link><div class="table-title"><span class="table-logo">✦</span><div><h1>{{ state?.campaign.name || 'Mesa virtual' }}</h1><span>{{ state?.campaign.system || 'Sonho Jovem' }}</span></div></div><div class="table-header-right"><button v-if="state" type="button" class="table-button" aria-label="Silenciar som dos dados" :aria-pressed="diceMuted" :title="diceMuted ? 'Ativar som dos dados' : 'Silenciar som dos dados'" @click="toggleDiceSound">{{ diceMuted ? '♪ ×' : '♪' }}</button><span v-if="state" class="table-role">{{ master ? 'Mestre' : 'Jogador' }}</span><button class="table-button" :aria-expanded="sidebar" aria-label="Mostrar ou ocultar painel da mesa" @click="sidebar = !sidebar">☷ <span>Painel</span></button></div></header>
    <div v-if="loading" class="table-loading" role="status">Preparando a mesa e reunindo as histórias…</div>
    <div v-else-if="!state" class="table-loading"><h2>{{ loginRequired ? 'Entre para acessar a mesa' : 'Não foi possível abrir a mesa' }}</h2><p role="alert">{{ error }}</p><a v-if="loginRequired" :href="loginLink" class="primary">Entrar na conta</a><router-link v-else to="/" class="primary">Voltar às minhas mesas</router-link></div>
    <template v-else>
      <div v-if="error || networkError" class="table-error" role="alert">{{ error || networkError }} <button @click="error = ''; networkError = ''" aria-label="Fechar mensagem">×</button></div>
      <div class="table-workspace" :class="{ 'panel-hidden': !sidebar }">
        <nav class="table-tools" aria-label="Ferramentas da mesa"><div class="tool-group"><button :class="{ active: tool === 'select' }" :aria-pressed="tool === 'select'" title="Selecionar e mover tokens" aria-label="Selecionar e mover tokens" @click="tool = 'select'">↖</button><button :class="{ active: tool === 'pan' }" :aria-pressed="tool === 'pan'" title="Mover câmera" aria-label="Mover câmera" @click="tool = 'pan'">✥</button><button :class="{ active: tool === 'measure' }" :aria-pressed="tool === 'measure'" title="Medir distância" aria-label="Medir distância" @click="tool = 'measure'">↔</button>
          <DiceLauncher :busy="busy" :launch="launchDice" />
          <input v-if="tool === 'measure'" type="color" class="ruler-color" aria-label="Cor da régua"
            title="Cor da sua régua" :value="state.user.ruler_color" :disabled="busy" @change="saveRulerColor">
        </div><div class="tool-group"><button v-if="master" aria-label="Paredes, portas e janelas" title="Paredes, portas e janelas" :aria-pressed="tool === 'walls'" :class="{active:tool === 'walls'}" @click="toggleWalls">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 9h20M2 15h20M8 4v5m8-5v5m-4 0v6m-4 0v5m8-5v5"/></svg>
        </button><button v-if="master" title="Novo personagem" aria-label="Novo personagem" @click="openPanel('characters'); openCharacter()">+</button><button title="Configurar cenário" aria-label="Configurar cenário" @click="openPanel('settings')">▦</button><button title="Centralizar cenário" aria-label="Centralizar cenário" @click="board?.center()"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M7 12h10m-5-5v10" fill="none" stroke="currentColor" stroke-width="1.6"/></svg></button></div><span class="tools-bottom">SJ</span></nav>
        <section class="table-scene" aria-label="Área de jogo"><div v-if="master" class="layer-picker"><label for="active-layer">Camada de edição</label><FilterSelect id="active-layer" aria-label="Camada de edição" v-model="editingLayer" :options="editingLayers" compact /></div><div class="scene-caption"><span class="scene-dot"></span> {{ state.scene.name }} <span class="scene-dimensions">{{ Math.ceil(state.scene.width / state.scene.cell_size) }} × {{ Math.ceil(state.scene.height / state.scene.cell_size) }} células · {{ state.scene.snap && state.scene.grid_type !== 'none' ? 'Encaixe ativo' : 'Movimento livre' }}</span></div>
          <FloorPicker @create="createFloor" @remove="removeFloor" :placing="placingStairs" @toggle-stairs="toggleStairs" :destination="stairDestination" :scene="state.scene" :editing="master && editingLayer === 'fundo'" :busy="busy"
            @choose="chooseFloor" @upload="uploadBackground(state.scene.id, $event)" />
          <TabletopBoard :placing-stairs="placingStairs" @stair="setStair" @ping="sendPing" :ruler-color="state.user.ruler_color" :wall-options="wallOptions" :wall-id="wallId" @pick-wall="pickWall" @wall="changeWall" :key="state.scene.root_id" ref="board" :scene="state.scene" :tokens="state.tokens" :objects="state.objects" :layer="master ? editingLayer : 'geral'" :user-id="state.user.id" :master="master" :tool="tool" :selected="selected" :locked="busy" @move="moveToken" @resize="resizeToken" @rotate="rotateToken" @select="selected = $event" @properties="openTokenProperties" @zoom="zoom = $event" @transform="transformImage" @edit="editImage" @remove="removeSelected" @place="placeCharacter" />
          <div v-if="selectedToken" class="selection-info">
            <span aria-hidden="true" :style="{ background: selectedToken.color }"></span>
            <strong>{{ selectedToken.name }}</strong>
            <button v-for="roll in tokenRolls" :key="roll.id" type="button"
              :aria-label="`Rolar ${roll.label}`" :disabled="busy" @click="rollFromToken(roll)">{{ roll.label }}</button>
          </div>
          <div class="scene-controls"><span>{{ tool === 'walls' ? 'Fundo · Arraste para desenhar ou editar · Esc cancela' : tool === 'measure' ? `Arraste entre centros · Alt: livre · 1 célula = ${state.scene.distance_per_cell} ${state.scene.distance_unit}` : tool === 'pan' ? 'Arraste o cenário para navegar' : master && (selected === 'background' || selected.startsWith('object:')) ? 'Cantos: proporção/grid · Alt: livre · Duplo clique: editar · Del: excluir' : 'Segure no mapa para sinalizar · Arraste para navegar' }}</span><div><button aria-label="Diminuir zoom" @click="board?.zoomBy(0.8)">−</button><output aria-label="Zoom atual">{{ zoom }}%</output><button aria-label="Aumentar zoom" @click="board?.zoomBy(1.25)">+</button><button aria-label="Ajustar cenário à tela" title="Ajustar cenário à tela" @click="board?.center()"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M7 12h10m-5-5v10" fill="none" stroke="currentColor" stroke-width="1.6"/></svg></button></div></div>
        </section>
        <aside v-if="sidebar" class="table-panel"><nav class="panel-tabs" aria-label="Painéis da mesa"><button v-for="tab in tabs.filter(tab=>master || tab.id!=='layers')" :key="tab.id" :class="{ active: panel === tab.id }" :aria-pressed="panel === tab.id" :aria-label="tab.label" @click="openPanel(tab.id)"><span>{{ tab.icon }}</span>{{ tab.label }}</button></nav>
          <BarrierTools v-if="master && tool === 'walls'" v-model="wallOptions" :can-undo="!!state.scene.undoBarrier" @undo="undoWall" :square="state.scene.grid_type === 'square'" :selected="selectedWall" :busy="busy"
            @close="toggleWalls" @clear="pickWall('')" @change="changeWall" />
          <template v-else-if="panel === 'chat'"><div class="panel-heading"><h2>Chat da mesa</h2><span>HISTÓRICO COMPARTILHADO</span></div><div ref="chatList" class="chat-messages" role="log" aria-label="Mensagens da mesa" aria-live="polite" @scroll.passive="onChatScroll">
          <button v-if="hasOlderMessages" type="button" class="table-button chat-history-button" :disabled="loadingOlderMessages" @click="loadOlderMessages">{{ loadingOlderMessages ? 'Carregando…' : historyError ? 'Tentar carregar novamente' : 'Carregar mensagens anteriores' }}</button>
          <div v-else class="chat-welcome"><span>✦</span><strong>A história começa aqui</strong><p>Converse com seu grupo ou deixe os dados decidirem.</p></div><article v-for="message in state.messages" :key="message.id" class="chat-message" :class="{ 'own-message': message.user_id === state.user.id }"><header><strong>{{ message.author }}</strong><time :datetime="message.created_at">{{ new Date(message.created_at).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) }}</time></header><p v-if="!message.roll || !/^\/(?:roll|r)\s/i.test(message.content)">{{ message.content }}</p><div v-if="message.roll" class="dice-result"><span><template v-if="message.audience==='gm'">GM · </template><template v-if="message.audience==='self'">SECRETO · </template>ROLAGEM · {{ message.roll.expression }}</span><template v-if="'groups' in message.roll">
            <div v-for="(group,groupIndex) in message.roll.groups" :key="groupIndex" class="dice-group-result">
              <span>{{ group.expression }}<template v-if="group.success"> · Sucesso {{ group.success.min }}–{{ group.success.max }}</template><template v-else-if="group.reduction && group.reduction!=='sucesso'"> · {{ reductions[group.reduction] }}</template></span>
              <div class="dice-values"><b v-for="(value,index) in group.rolls" :key="index">{{ value }}</b></div>
              <footer v-if="group.success"><strong>{{ group.success.hits }} {{ group.success.hits===1?'sucesso':'sucessos' }}</strong><span>{{ group.success.misses }} {{ group.success.misses===1?'falha':'falhas' }}</span></footer>
              <footer v-else-if="group.total!==null"><span>RESULTADO DA ROLAGEM</span><strong>{{ group.total }}</strong></footer>
            </div>
            <footer v-if="message.roll.combine"><span>{{ reductions[message.roll.combine] }}</span><strong>{{ message.roll.total }}</strong></footer>
          </template><template v-else><div class="dice-values"><b v-for="(value, index) in message.roll.rolls" :key="index">{{ message.roll.expression.includes('dF') ? ['−','0','+'][value+1] : value }}</b><span v-if="message.roll.modifier">{{ message.roll.modifier > 0 ? '+' : '' }}{{ message.roll.modifier }}</span></div><footer><span>RESULTADO</span><strong>{{ message.roll.total }}</strong></footer></template></div></article></div><div class="chat-composer"><div class="quick-dice"><button v-for="sides in [4,6,8,10,12,20]" :key="sides" :disabled="busy" @click="send(`/roll 1d${sides}`)">d{{ sides }}</button></div><form @submit.prevent="send()"><label class="sr-only" for="table-message">Mensagem ou comando de dados</label><textarea id="table-message" v-model="draft" rows="3" maxlength="2000" placeholder="Sua mensagem ou /roll 2d6+3" @keydown.enter.exact.prevent="send()"></textarea><div><span>Como <strong>{{ state.user.name }}</strong></span><button class="primary" :disabled="busy || !draft.trim()">Enviar ↗</button></div></form><small>Enter envia · Shift + Enter quebra linha</small></div></template>
          <CharactersPanel v-else-if="panel === 'characters'" :characters="state.characters" :folders="state.character_folders" :user-id="state.user.id"
            v-model:compact="compactCharacters" :create-folder="createCharacterFolder" :remove-folder="removeCharacterFolder" :move-folder="moveCharacterFolder" :tokens="state.tokens" :members="state.members" :master="master" :busy="busy" :selected="selected" @view="viewCard" @create="openCharacter()" @edit="openCharacter" @place="placeCharacter" @select="selectCharacterToken" @remove="removeToken" @layer="setTokenLayer" />
          <section v-else-if="panel === 'members'" class="panel-content"><div class="panel-heading"><h2>Grupo da campanha</h2><span>{{ state.members.length }} PARTICIPANTES</span></div><p class="panel-help">Pessoas com acesso à mesa. Para convidar mais jogadores, use a opção de convite na dashboard.</p><GroupList :members="state.members" :user-id="state.user.id" /></section>
          <ScenesMenu v-else-if="panel === 'settings'" :error="error" :remove="removeScene" :scenes="state.scenes" :folders="state.folders" :save-folder="saveFolder" :remove-folder="removeFolder" :move-folder="moveSceneFolder" :active-id="state.scene.root_id" :master="master" :busy="busy" :create="createScene" :save="saveScene" :activate="activateScene" :upload="uploadBackground" />          <section v-else class="panel-content"><div class="panel-heading"><h2>Camadas do cenário</h2><span>{{ master ? editingLayer.toUpperCase() : 'GERAL' }}</span></div><p class="panel-help">Fundo: mapa e composição. Mestre: conteúdo oculto dos jogadores. Geral: tokens e objetos visíveis ao grupo.</p><template v-if="master"><p class="panel-help">Escolha a camada acima do tabuleiro. Selecione uma imagem e arraste os cantos para redimensionar ou a alça circular para girar. Os cantos mantêm a proporção em passos do grid; Alt permite tamanho livre. Duplo clique abre as medidas e a exclusão. Del exclui a seleção.</p><form @submit.prevent="addImage"><label>Nome do objeto<input v-model="objectName" required maxlength="100" placeholder="Ex.: árvore, ponte, pista secreta"></label><label>Imagem do objeto<ImagePicker :filename="objectFile?.name"><input ref="objectInput" type="file" aria-label="Imagem do objeto" accept="image/png,image/jpeg,image/webp" required @change="objectFile = ($event.target as HTMLInputElement).files?.[0]"></ImagePicker></label><p class="panel-help">Até 10 MB. Será adicionado à camada {{ editingLayer }}.</p><button class="primary full" :disabled="busy || !objectFile">Adicionar imagem à camada</button></form></template><ul class="layer-object-list"><li v-for="object in state.objects.filter(object => !master || object.layer === editingLayer)" :key="object.id"><img :src="object.image_url" alt=""><div><strong>{{ object.name }}</strong><small>{{ object.layer }}</small></div><button v-if="master" class="text-button" @click="editImage(object.id, object)">Redimensionar</button></li></ul></section>

        </aside>
      </div><footer class="table-status"><span><i></i>{{ busy ? 'Salvando…' : error || networkError ? 'Falha de atualização' : 'Alterações salvas no servidor' }}</span><span>Protótipo · atualização a cada 2 s <b>✦ SONHO JOVEM</b></span></footer>
    <CharacterCardDialog :card="presentationCard" :master="master" :busy="busy" :error="presentationError" @close="closeCard" @present="presentCard" />
    <CharacterDialog :change-wardrobe="changeWardrobe" :unit="state.scene.distance_unit" ref="characterEditor" :master="master" :read-only="sharedCharacter" :open="characterDialog" :character="characterTarget" :members="state.members" :user-id="state.user.id" :busy="busy" :error="error" :save="saveCharacter" :send-macro="sendMacro" @close="characterDialog=false" />
    <TokenPropertiesDialog :character="tokenCharacter" :change-wardrobe="changeWardrobe" :token="tokenProperties" :fields="tokenBarFields" :unit="state.scene.distance_unit" :busy="busy" :error="error"
      :save="saveTokenProperties" @close="tokenPropertiesId = ''" />
    <ImageTransformDialog :scene="state.scene" :target="transformTarget" :busy="busy" :error="error" :save="transformImage" :remove="removeObject" @close="transformTarget = null" /></template>
  </div>
</template>
<style src="../tabletop.css"></style>
