import { crossing, sightBlockers, type Barrier, type Segment } from './barrier-geometry.ts'
type Point = { x: number; y: number }
export type AmbientLight = 'bright' | 'dim' | 'dark'
type Scene = { barriers?: Barrier[]; ambient_light?: AmbientLight; width: number; height: number; cell_size: number; distance_per_cell: number; battle_fog?: boolean }
type Token = Point & {
  id: string; owner_id: string; layer: string; rotation: number
  settings?: {
    vision?: { enabled: boolean; bright: number; dim: number; dark: number; angle: number }
    light?: { bright: number; dim: number; angle: number }
  }
}
export type ObjectLight = { bright:number; dim:number; angle:number; direction:number; color:string }
type LightSource = Point & { layer:string; width:number; height:number; rotation?:number; light?:ObjectLight|null }
export type Sector = Point & { color?:number; radius: number; angle: number; direction: number }
export type TokenVisibility = {
  blockers: Segment[]
  ambient: AmbientLight
  restricted: boolean
  brightLights: Sector[]
  dimLights: Sector[]
  sight: { origin: Sector; bright: Sector; dim: Sector; dark: Sector }[]
}

export function distancePixels(scene: Scene, distance: number) {
  return Math.min(distance * scene.cell_size / scene.distance_per_cell, 2 * Math.hypot(scene.width, scene.height))
}

function sector(token: Point & {rotation?:number}, scene: Scene, radius: number, angle: number): Sector {
  return { x: token.x, y: token.y, radius: distancePixels(scene, radius), angle, direction: (token.rotation ?? 0) * Math.PI / 180 - Math.PI / 2 }
}

export function tokenVisibility(tokens: Token[], scene: Scene, userId: string, master: boolean, previewId?: string, objects: LightSource[] = []): TokenVisibility {
  const brightLights: Sector[] = [], dimLights: Sector[] = [], sight: TokenVisibility['sight'] = []
  for (const object of objects) {
    const {light}=object
    if (!light || (object.layer==='mestre' && (!master || previewId))) continue
    const center={x:object.x+object.width/2,y:object.y+object.height/2,rotation:(object.rotation??0)+light.direction}
    const emit=(radius:number)=>({...sector(center,scene,radius,light.angle),color:parseInt(light.color.slice(1),16)})
    if (light.bright>0) brightLights.push(emit(light.bright))
    if (light.dim>0) dimLights.push(emit(light.dim))
  }
  for (const token of tokens) {
    if (token.layer === 'mestre' && !master) continue
    const light = token.settings?.light
    if (light) {
      if (light.bright > 0) brightLights.push(sector(token, scene, light.bright, light.angle))
      if (light.dim > 0) dimLights.push(sector(token, scene, light.dim, light.angle))
    }
    const vision = token.settings?.vision
    const viewer = previewId ? token.id === previewId : !master && token.owner_id === userId && token.layer === 'geral'
    if (viewer && (vision?.enabled || scene.battle_fog)) {
      const range = vision?.enabled ? vision : { bright: 0, dim: 0, dark: 0, angle: 360 }
      sight.push({
        origin: sector(token, scene, scene.distance_per_cell / 2, 360),
        bright: sector(token, scene, range.bright, range.angle),
        dim: sector(token, scene, range.dim, range.angle),
        dark: sector(token, scene, range.dark, range.angle),
      })
    }
  }
  return { blockers: sightBlockers(scene.barriers ?? []), ambient: scene.ambient_light ?? 'dark', restricted: !!scene.battle_fog && !master, brightLights, dimLights, sight }
}

export function containsSector(sector: Sector, point: Point) {
  const dx = point.x - sector.x, dy = point.y - sector.y
  if (sector.radius <= 0 || sector.angle <= 0 || Math.hypot(dx, dy) > sector.radius) return false
  if (sector.angle === 360 || (dx === 0 && dy === 0)) return true
  const difference = Math.atan2(dy, dx) - sector.direction
  return Math.abs(Math.atan2(Math.sin(difference), Math.cos(difference))) <= sector.angle * Math.PI / 360
}

export function tokenPointVisible(point: Point, visibility: TokenVisibility) {
  if (!visibility.restricted) return true
  const clear = (source: Point) => !visibility.blockers.some(edge => crossing(source, point, edge) < 1 - 1e-7)
  const reaches = (source: Sector) => containsSector(source, point) && clear(source)
  const lighting = visibility.ambient === 'bright' || visibility.brightLights.some(reaches) ? 'bright'
    : visibility.ambient === 'dim' || visibility.dimLights.some(reaches) ? 'dim' : 'dark'
  return visibility.sight.some(view => reaches(view.origin) || reaches(view[lighting]))
}
