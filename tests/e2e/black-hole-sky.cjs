// Independent reference for the angular map of a Schwarzschild sky.
// Run from the repository root with node tests/e2e/black-hole-sky.cjs.
// The angular radius is measured from the inward radial direction.
'use strict'
const assert = require('node:assert/strict')
const bc = 3 * Math.sqrt(3) / 2
const deg = 180 / Math.PI

function critical(x) {
  // b = x sin(theta)/(1 - cos(theta)/sqrt(x)). The past critical ray
  // approaches the photon sphere from opposite radial directions at x=1.5.
  const v = 1 / Math.sqrt(x)
  const cos = (bc * bc * v + x * (x - 1.5) * Math.sqrt(1 + 3 / x)) / (x * x + bc * bc * v * v)
  return Math.acos(cos)
}

function trace(x, theta, step) {
  // In the rain frame the past-directed radial velocity is v - cos(theta).
  // Use u = rs/r and azimuth as independent variable. No Schwarzschild t.
  const v = 1 / Math.sqrt(x)
  const c = Math.cos(theta)
  if (1 - v * c <= 0 || theta === 0) return null // not from our past infinity
  if (theta === Math.PI) return 0
  let u = 1 / x
  let p = (c - v) / (x * Math.sin(theta))
  const f = a => a * (1.5 * a - 1)
  for (let phi = 0; phi < 48;) {
    if (p >= 0 && u >= 2 / 3) return null // monotonically increasing u
    // RK4 for u'' = -u + 3u²/2. Limit step in the deep interior.
    const h = step / Math.max(1, Math.sqrt(u))
    const a = f(u)
    const pb = p + h * a / 2
    const b = f(u + h * p / 2)
    const pc = p + h * b / 2
    const k = f(u + h * pb / 2)
    const pd = p + h * k
    const old = u
    u += h * (p + 2 * pb + 2 * pc + pd) / 6
    p += h * (a + 2 * b + 2 * k + f(old + h * pc)) / 6
    if (u <= 0) return phi + h * old / (old - u)
    phi += h
  }
  throw Error('Unresolved critical ray at x=' + x + ', angle=' + theta)
}

function boundary(x, step) {
  let lo = 0, hi = Math.PI
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) * 0.5
    if (trace(x, mid, step) === null) lo = mid
    else hi = mid
  }
  return (lo + hi) * 0.5
}

function run() {
  assert.ok(Math.abs(critical(1) - 2 * Math.atan(1 / bc)) < 1e-14)
  let worst = 0, samples = 0, maximumError = 0
  for (const x of [100, 4, 2, 1.5, 1.01, 1, 0.99, 0.73, 0.5, 0.2, 0.05]) {
    const expected = critical(x)
    const coarse = boundary(x, 0.01)
    const fine = boundary(x, 0.005)
    maximumError = Math.max(maximumError, Math.abs(fine - expected) * deg)
    assert.ok(Math.abs(coarse - fine) * deg < 1e-5, 'boundary convergence ' + x)
    assert.ok(Math.abs(fine - expected) * deg < 1e-5, 'critical cone ' + x)
    for (let i = 0; i < 720; i++) {
      const theta = Math.PI * (i + 0.5) / 720
      if (Math.abs(theta - expected) * deg < 0.1) continue
      const a = trace(x, theta, 0.01)
      const b = trace(x, theta, 0.005)
      assert.equal(a !== null, theta > expected)
      assert.equal(b !== null, theta > expected)
      if (a !== null) worst = Math.max(worst, Math.abs(a - b) * deg)
      samples++
    }
    // Reference from the archived illustrative shader before spatial modeling.
    const depth = x ** -0.52
    const original = 0.24 + 0.82 * depth / (1 + depth)
    console.log('x', x, 'traced deg', (fine * deg).toFixed(5), 'original deg', (original * deg).toFixed(5),
      'sky at 90 deg', (trace(x, Math.PI / 2, 0.005) * deg).toFixed(6))
  }
  assert.ok(worst < 0.001, 'azimuth convergence ' + worst)
  console.log('SKY_CHECKS', samples, 'max boundary error deg', maximumError, 'max change deg', worst)
}

function compareRender(folder) {
  const { read } = require('./black-hole-pixels.cjs')
  const { readFileSync } = require('node:fs')
  const { join } = require('node:path')
  let worst = 0, count = 0
  for (const label of ['fall','photon-sphere','before','crossing','justinside','inside','end']) {
    const {x,edge,first,phi} = JSON.parse(readFileSync(join(folder, label + '.json'), 'utf8'))
    const angle = critical(x)
    assert.ok(Math.abs(angle - edge) * deg < 0.00001, label + ' edge')
    assert.ok(first > edge && first - edge < 0.001 && phi.every(p => Number.isFinite(p) && p >= 0))
    // Grid midpoints exercise the interpolation between actual GPU texels.
    // Avoid the unresolved neighborhood within one degree of the separatrix.
    for (let i = 0; i < phi.length - 1; i++) {
      const theta = first + (Math.PI - first) * ((i + 0.5) / (phi.length - 1)) ** 2
      if (theta - angle < Math.PI / 180) continue
      const expected = trace(x, theta, 0.0025)
      assert.ok(expected !== null)
      worst = Math.max(worst, Math.abs((phi[i] + phi[i+1]) / 2 - expected) * deg)
      count++
    }
    const img = read(folder,label)
    const radius = angle * img.height / Math.PI
    // Equidistant projection. Detect a local blue-channel edge to reject the smooth stress vignette.
    const blue = (i,j) => img.data[(img.width*j+i)*3+2]
    const cx = img.width / 2, cy = img.height / 2
    const deviations = []
    for (let y=cy-12; y<cy+12; y++) {
      for (const side of [-1,1]) {
        for (let j=3; j<cx; j++) {
          const col = side < 0 ? cx - 1 - j : cx + j
          if (blue(col,y) - blue(col-3*side,y) > 4) {
            deviations.push(Math.hypot(j+0.5,y+0.5-cy)-radius)
            break
          }
        }
      }
    }
    assert.equal(deviations.length,48)
    deviations.sort((a,b)=>a-b)
    const median = deviations[24]
    console.log(label, 'angular radius', (angle*deg).toFixed(4), 'predicted px', radius.toFixed(2), 'median deviation px', median.toFixed(2))
    assert.ok(Math.abs(median) < 2, label + ' projected edge')
  }
  console.log('GPU_SKY',count,'max angular error deg',worst)
  assert.ok(count > 1400 && worst < 0.1)
}

if (require.main === module) process.argv[2] ? compareRender(process.argv[2]) : run()
module.exports = { trace, critical }
