// Compare the subject in PNG captures from black-hole-views.gd. Requires ffmpeg.
'use strict'
const {execFileSync} = require('node:child_process')
const path = require('node:path')
const fs = require('node:fs')
const assert = require('node:assert/strict')

function read(folder, name) {
  const src = path.join(folder, name + '.png')
  const header = fs.readFileSync(src)
  assert.equal(header.toString('ascii', 1, 4), 'PNG')
  const width = header.readUInt32BE(16), height = header.readUInt32BE(20)
  const data = execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', src, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], {maxBuffer: width * height * 4})
  assert.equal(data.length, width * height * 3)
  return {width, height, data}
}

function diff(a,b) {
  const {width:w,height:h,data} = a
  assert.equal(w,b.width)
  assert.equal(h,b.height)
  // Exclude the HUD, the atomic close-up and the left edge. Same build, same instant and camera.
  let count = 0, total = 0, left = w, right = 0, top = h, bottom = 0
  for (let y=Math.ceil(0.23*h); y<0.755*h; y++) {
    for (let x=Math.ceil(0.22*w); x<0.64*w; x++) {
      const i = 3*(y*w+x)
      total++
      if (Math.max(...[0,1,2].map(k=>Math.abs(data[i+k]-b.data[i+k]))) < 24) continue
      count++
      left = Math.min(left,x)
      right = Math.max(right,x)
      top = Math.min(top,y)
      bottom = Math.max(bottom,y)
    }
  }
  return {count, fraction:count/total, span:Math.max(0,right-left+1), height:Math.max(0,bottom-top+1)}
}

if (require.main === module) {
  const folder = process.argv[2]
  const changes = {}
  for (const key of ['tracked-horizon','fading','loss','rewind']) {
    const a = read(folder,key === 'rewind' ? 'fading' : key)
    const b = read(folder,key === 'rewind' ? 'fading-return' : key+'-alt')
    changes[key] = diff(a,b)
    console.log(key,changes[key])
  }
  // The outline stays fixed in both views. Only the soft parts should differ.
  for (const key of ['start','015','038','100']) {
    const change = diff(read(folder,'inside-'+key),read(folder,'bones-'+key))
    console.log('organ pixels',key,change.count,change.span)
    if (key === 'start' || key === '015') {
      assert.ok(change.fraction > 0.001 && change.span >= 12,'inside-'+key)
    }
  }
  for (const layer of ['spin','inside','bones']) {
    const replay = diff(read(folder,layer+'-038'),read(folder,layer+'-replay'))
    console.log('replay',layer,replay.count)
    assert.ok(replay.fraction < 0.0001,layer+' replay')
  }
  // Screens with different hidden captions alone must never pass.
  for (const key of ['tracked-horizon','rewind']) assert.ok(changes[key].fraction < 0.0001,key)
  for (const key of ['fading','loss']) assert.ok(changes[key].fraction > 0.001 && changes[key].span >= 12,key)
}
module.exports = {read,diff}
