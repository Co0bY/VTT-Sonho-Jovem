const assert = require('node:assert/strict')
const test = require('node:test')
const {rollDice} = require('../dist/tabletop-rules.js')

test('Fudge, ordenação, modificador e explosões usam o resultado original de cada face',()=>{
  function run(expression, ...faces) { return rollDice(expression,()=>faces.shift()) }
  assert.deepEqual(run('3dF',1,2,3).rolls,[-1,0,1])
  assert.deepEqual(run('2d6!',6,6,3,2).rolls,[6,6,3,2])
  assert.deepEqual(run('2d6!!',6,6,3,2).rolls,[15,2])
  assert.deepEqual(run('2d6!p',6,6,3,2).rolls,[6,5,2,2])
  assert.deepEqual(run('3d100s',99,1,75).rolls,[1,75,99])
  assert.equal(run('2d20-3',12,10).total,19)
  assert.throws(()=>rollDice('1d6!',()=>6),/200/)
  assert.throws(()=>rollDice('2dF!'),/Fudge/)
})
