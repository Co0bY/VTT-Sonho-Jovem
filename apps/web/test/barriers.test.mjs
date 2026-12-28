import { eraseAt } from '../../api/src/eraser.ts'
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


test('borracha parcial abre um vão sem apagar as pontas e remove aberturas inteiras', () => {
  const center = { x:100, y:100 }
  const cut = eraseAt([wall,door,glass],center,20,true)
  assert.deepEqual(cut.map(piece=>piece.points),[
    [{x:100,y:50},{x:100,y:80}],
    [{x:100,y:120},{x:100,y:150}],
  ])
  assert.equal(blocksMove(cut,from,to,20),false)
  assert.equal(eraseAt([wall,door,glass],center,10,false).length,0)
  assert.equal(eraseAt([wall],from,10,true)[0],wall)
})

test('borracha acompanha a folha girada e mantém o restante de um traço com cantos', () => {
  assert.equal(eraseAt([{...door,open:true}],{x:50,y:50},8,false).length,0)
  const corner={...wall,points:[{x:0,y:0},{x:50,y:0},{x:50,y:50}]}
  const cut=eraseAt([corner],{x:50,y:0},10,true)
  assert.deepEqual(cut.map(piece=>piece.points),[[{x:0,y:0},{x:40,y:0}],[{x:50,y:10},{x:50,y:50}]])
})

test('interior visível até a saída em ambos os sentidos, sem liberar passagem', () => {
  const points = [...wall.points, {x:200,y:150}, {x:200,y:50}, wall.points[0]]
  assert.ok(!sees({...wall, points}))
  for (const outline of [points, points.toReversed()]) {
    const tree = {...wall, points:outline, showInterior:true}
    assert.ok(sees(tree))
    const view = tokenVisibility([viewer], {...scene, barriers:[tree]}, 'p', false)
    assert.ok(!tokenPointVisible({x:250,y:100}, view))
    assert.ok(blocksMove([tree], from, to, 0))
    assert.ok(!sees({...tree,points:wall.points}))
    assert.ok(eraseAt([tree],{x:150,y:50},10,true).every(piece=>!piece.showInterior))
  }
})

test('círculo de árvore mantém proporção e esconde um token atrás do tronco', async () => {
  const { shape, shapes } = await import('../src/tabletop/barriers.ts')
  const start = {x:100,y:50}, end = {x:250,y:150}
  for (const brush of Object.keys(shapes)) {
    const outline = shape(brush, start, end, [])
    assert.deepEqual(outline.at(-1), outline[0])
  }
  const points = shape('circle', start, end, [])
  assert.equal(Math.max(...points.map(p=>p.x)), 200)
  const barriers = [{...wall, points, showInterior:true}]
  const inside = {...viewer,id:'inside',owner_id:'other',x:150}
  const behind = {...inside,id:'behind',x:240}
  const view = tokenVisibility([viewer,inside,behind], {...scene,barriers}, 'p', false)
  assert.ok(tokenPointVisible(inside, view))
  assert.ok(!tokenPointVisible(behind, view))
})

test('encaixe de paredes respeita pixels da tela, ponto mais próximo e meio exato', async () => {
  const { connectionPoint } = await import('../src/tabletop/barriers.ts')
  const diagonal = {...wall,points:[{x:10,y:10},{x:111,y:111}]}
  assert.deepEqual(connectionPoint([diagonal],{x:63,y:61},2),{x:60.5,y:60.5})
  assert.equal(connectionPoint([wall],{x:110,y:50},1),undefined)
  assert.deepEqual(connectionPoint([wall],{x:110,y:50},0.5),wall.points[0])
  assert.equal(connectionPoint([door,glass],from,1),undefined)
  const other={...wall,points:[{x:105,y:50},{x:105,y:100}]}
  assert.deepEqual(connectionPoint([wall,other],{x:101,y:50},1),wall.points[0])
})
