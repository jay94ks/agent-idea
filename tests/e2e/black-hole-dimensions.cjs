// Independent check of the table in the authored literature supplement.
// Coordinates use the common horizon radius and c=1. This is radial free
// fall with E=1 in the neutral, asymptotically flat Tangherlini solution.
'use strict'
const fs = require('node:fs')
const assert = require('node:assert/strict')
const path = require('node:path')

function sample(D, x = 1, steps = 32768) {
  assert.ok(Number.isInteger(D) && D >= 4 && D <= 11 && x > 0)
  const f = r => 1 - r ** (3-D)
  const h = 0.0002*x
  const radial = (f(x+2*h)-16*f(x+h)+30*f(x)-16*f(x-h)+f(x-2*h))/(24*h*h)
  const transverse = (f(x+2*h)-8*f(x+h)+8*f(x-h)-f(x-2*h))/(24*h*x)
  // Endpoint-free midpoint integral. Substitute r=x*u² to resolve r=0.
  let clock = 0
  for (let i=0; i<steps; i++) {
    const u = (i+0.5)/steps
    clock += (2*x*u) / Math.sqrt(1-f(x*u*u))
  }
  return [radial,transverse,clock/steps]
}

function number(cell) {
  const s = cell.trim().replace('−','-')
  assert.match(s,/^-?\d+(?:\.\d+)?(?:\/\d+)?$/)
  const [a,b=1] = s.split('/').map(Number)
  assert.ok(b > 0)
  return a/b
}

function verify(file) {
  const rows = fs.readFileSync(file,'utf8').split(/\r?\n/)
    .filter(line=>/^\|\s*(?:[4-9]|1[01])\s*\|/.test(line))
    .map(row=>row.split('|').slice(1,7).map(number))
  assert.deepEqual(rows.map(row=>row[0]),[4,5,6,7,8,9,10,11])
  for (const [d,space,radial,transverse,ratio,clock] of rows) {
    assert.equal(space,d-1)
    assert.equal(radial+(space-1)*transverse,0,'vacuum trace')
    assert.equal(ratio,-radial/transverse)
    const expected=[radial,transverse,clock]
    const fine=sample(d)
    const coarse=sample(d,1,16384)
    for (let k=0;k<3;k++) {
      assert.ok(Math.abs(fine[k]-expected[k])<2e-7,'table mismatch D='+d+' column '+k)
      assert.ok(Math.abs(fine[k]-coarse[k])<1e-8,'clock convergence D='+d)
    }
    console.log('D='+d,'radial',radial,'transverse',transverse,'remaining',clock.toFixed(6))
  }
}

if (require.main === module) verify(process.argv[2] || path.join(__dirname,'../../examples/black-hole/godot/dimensions-ko.md'))
module.exports={sample,verify}
