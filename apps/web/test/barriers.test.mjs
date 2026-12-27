import test from 'node:test'
import assert from 'node:assert/strict'
import { blocksMove, barrierPoints, inReach } from '../../api/src/barrier-geometry.ts'
import { tokenVisibility, tokenPointVisible } from '../../api/src/token-vision.ts'

const from = { x: 50, y: 100 }, to = { x: 160, y: 100 }
const wall = { kind: 'wall', points: [{x:100,y:50},{x:100,y:150}] }
const door = { ...wall, kind: 'door' }
const glass = { ...wall, kind: 'window' }
const viewer = { ...from, id:'hero', owner_id:'p', layer:'geral', settings:{vision:{enabled:true,angle:360,dark:10,dim:10,bright:10}} }
const scene = { cell_size:40, distance_per_cell:1, width:800, height:600, battle_fog:true }
const sees = b => tokenPointVisible(to, tokenVisibility([viewer],{...scene,barriers:[b]},'p',false))
test('paredes, portas opacas e transparentes, janela fechada e aberta', () => {
  for (const b of [wall,door,glass,{...door,transparent:true}]) assert.ok(blocksMove([b],from,to,20))
  assert.ok(!sees(wall) && !sees(door))
  assert.ok(sees(glass) && sees({...door,transparent:true}))
  assert.ok(!blocksMove([{...glass,open:true}],from,to,20))
  assert.ok(!blocksMove([{...door,open:true}],from,to,20))
  assert.ok(sees({...door,open:true}))
  assert.deepEqual(barrierPoints({...door,open:true}),[{x:100,y:50},{x:0,y:50}])
  assert.ok(blocksMove([{...door,open:true}],from,{x:50,y:0},20))
})
test('trajeto inteiro, limite da interação e cantos',()=>{
  assert.ok(inReach(door,{x:40,y:100},40))
  assert.ok(!inReach(door,{x:39,y:100},40))
  assert.ok(blocksMove([wall],{x:0,y:45},{x:400,y:45},10))
  assert.ok(!blocksMove([wall],{x:0,y:40},{x:400,y:40},10))
  assert.ok(!blocksMove([wall],{x:98,y:100},from,20))
})
test('parede interrompe a luz incidente, vidro permite iluminação',()=>{
  const light = {...viewer,owner_id:'other',settings:{light:{bright:8,dim:0,angle:360}}}
  const scout = {...viewer,x:250,settings:{vision:{enabled:true,angle:360,bright:10,dim:0,dark:0}}}
  const lit = barrier=>tokenPointVisible(to,tokenVisibility([light,scout],{...scene,barriers:[barrier]},'p',false))
  assert.ok(!lit(wall))
  assert.ok(lit(glass))
})
