'use strict'
// Read only the viewport between the instrument panels. Measure what survived
// rendering separately from the checks of camera, time and MeshInstance state.
const assert = require('node:assert/strict')
const {read} = require('./black-hole-pixels.cjs')
const folder = process.argv[2]
const data = new Map()

function measure(key) {
  const frame = read(folder, key)
  const {width, height, data: rgb} = frame
  let left = width, right = 0, lit = 0, warm = 0, cool = 0, purple = 0, yellow = 0
  for (let y = Math.ceil(height * 0.26); y < height * 0.73; y++) {
    for (let x = 0; x < width; x++) {
      const i = 3*(width*y+x)
      const r = rgb[i], g = rgb[i+1], b = rgb[i+2]
      if (Math.max(r,g,b) < 105) continue
      lit++
      if (r > b+50 && r > g+35) {
        warm++
        left = Math.min(left, x)
        right = Math.max(right, x)
      }
      if (b > r+40 && g > r+55) cool++
      if (b > g+30 && r > g+25) purple++
      if (r > b+30 && g > b+30 && Math.abs(r-g) < 35) yellow++
    }
  }
  const stats = {lit,warm,cool,purple,yellow,span: warm ? right-left+1 : 0}
  console.log(key, stats)
  data.set(key,stats)
  return stats
}

for (const key of ['horizon','dark','baseline','d4','d5','d6','d7','d8','d9','d10','d11','signal','reply','late','cutoff','gap','outward']) measure(key)
assert.ok(data.get('dark').lit < data.get('horizon').lit)
assert.ok(data.get('dark').cool > 0 && data.get('dark').warm > 0)
let previous = data.get('baseline').span
for (let d = 4; d <= 11; d++) {
  const span = data.get('d'+d).span
  assert.ok(span > previous, 'D='+d+' rendered separation')
  previous = span
}
assert.ok(data.get('signal').yellow > 0)
assert.ok(data.get('reply').purple > 0)
assert.equal(data.get('late').purple,0)
assert.equal(data.get('cutoff').purple,0)
assert.equal(data.get('gap').lit,0)
assert.ok(data.get('outward').purple > 30)
console.log('RESEARCH_PIXELS 0')
