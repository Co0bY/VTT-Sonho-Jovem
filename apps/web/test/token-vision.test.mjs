import assert from 'node:assert/strict'
import test from 'node:test'
import { containsSector, tokenPointVisible, tokenVisibility } from '../../api/src/token-vision.ts'

const scene = { battle_fog: true, width: 800, height: 800, cell_size: 60, distance_per_cell: 3 }
const origin = { x: 400, y: 400, owner_id: 'player', layer: 'geral', rotation: 0 }

test('a visão segue o ângulo do token e a unidade do cenário', () => {
  const settings = { vision: { enabled: true, dark: 6, dim: 0, bright: 0, angle: 90 } }
  const visibility = tokenVisibility([{ ...origin, settings }], scene, 'player', false)
  assert.ok(containsSector(visibility.sight[0].dark, { x: 400, y: 300 }))
  assert.ok(!tokenPointVisible({ x: 400, y: 280 - 1 }, visibility))
  assert.ok(!tokenPointVisible({ x: 400, y: 500 }, visibility))
  const turned = tokenVisibility([{ ...origin, rotation: 180, settings }], scene, 'player', false)
  assert.ok(tokenPointVisible({ x: 400, y: 500 }, turned))
})

test('usa luz intensa e fraca na visão e conserva a mesa aberta para o mestre', () => {
  const viewer = { ...origin, settings: { vision: { enabled: true, bright: 10, dim: 6, dark: 0, angle: 360 } } }
  const light = { ...origin, owner_id: 'other', settings: { light: { bright: 8, dim: 12, angle: 360 } } }
  const visibility = tokenVisibility([viewer, light], scene, 'player', false)
  assert.ok(tokenPointVisible({ x: 540, y: 400 }, visibility))
  assert.ok(!tokenPointVisible({ x: 600, y: 400 }, visibility))
  assert.ok(tokenPointVisible({ x: 600, y: 400 }, tokenVisibility([viewer, light], scene, 'player', true)))
})

test('névoa sem visão, sem névoa e prévia individual do mestre', () => {
  const point = { x: 100, y: 100 }
  assert.equal(tokenPointVisible(point, tokenVisibility([], scene, 'player', false)), false)
  assert.equal(tokenPointVisible(point, tokenVisibility([], { ...scene, battle_fog: false }, 'player', false)), true)
  const tokens = [{ ...origin, id: 'a' }, { ...origin, id: 'b', x: 200 }]
  const preview = tokenVisibility(tokens, scene, 'master', true, 'b')
  assert.equal(preview.sight.length, 1)
  assert.equal(preview.sight[0].origin.x, 200)
  const view = tokenVisibility(tokens, scene, 'player', false)
  assert.equal(view.sight.length, 2)
  assert.equal(tokenPointVisible(origin, view), true)
  assert.equal(tokenPointVisible(point, view), false)
})

test('a luz ambiente escolhe um único alcance e fontes locais podem elevar o nível', () => {
  const viewer = { ...origin, id: 'a', settings: { vision: { enabled: true, bright: 12, dim: 6, dark: 3, angle: 360 } } }
  const visible = (ambient_light, offset, lights = []) => tokenPointVisible({ x: 400 + offset, y: 400 },
    tokenVisibility([viewer, ...lights], { ...scene, ambient_light }, 'player', false))
  assert.ok(visible('bright', 230))
  assert.ok(!visible('dim', 230))
  assert.ok(visible('dim', 110))
  assert.ok(!visible('dark', 110))
  assert.ok(visible('dark', 60))
  const torch = { ...origin, owner_id: 'other', x: 600, settings: { light: { bright: 2, dim: 6, angle: 360 } } }
  assert.ok(visible('dark', 110, [torch]))
  assert.ok(visible('dim', 200, [torch]))
  viewer.settings.vision.dark = 20
  assert.ok(!visible('dim', 160))
  assert.ok(!visible('dark', 160, [{ ...torch, x: 660 }]))
})

test('luz de objeto parte do centro, gira, respeita paredes e não concede visão própria',()=>{
  const viewer={...origin,id:'hero',settings:{vision:{enabled:true,bright:20,dim:0,dark:0,angle:360}}}
  const lamp={layer:'geral',x:370,y:380,width:60,height:40,rotation:60,
    light:{bright:6,dim:9,angle:90,direction:30,color:'#ff8855'}}
  const view=tokenVisibility([viewer],scene,'player',false,undefined,[lamp])
  assert.equal(view.brightLights[0].color,0xff8855)
  assert.equal(view.brightLights[0].radius,120)
  assert.equal(view.dimLights[0].radius,180)
  assert.equal(view.sight.length,1)
  const target={x:500,y:400}
  assert.ok(tokenPointVisible(target,view))
  assert.ok(!tokenPointVisible({x:300,y:400},view))
  const wall={kind:'wall',transparent:false,points:[{x:450,y:200},{x:450,y:600}]}
  assert.ok(!tokenPointVisible(target,tokenVisibility([viewer],{...scene,barriers:[wall]},'player',false,undefined,[lamp])))
  assert.ok(!tokenPointVisible(target,tokenVisibility([],scene,'player',false,undefined,[lamp])))
  assert.equal(tokenVisibility([viewer],scene,'player',false,undefined,[{...lamp,layer:'mestre'}]).brightLights.length,0)
})
