// Playwright with UI_BROWSER_CHANNEL=msedge. Accept the same offline root as miner-model.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');
const root = path.resolve(process.argv[2] || 'examples/miner');
const entry = pathToFileURL(path.join(root, 'index.html')).href;

async function reference(browser) {
  const source = fs.readFileSync('fixtures/methodologies/photorealistic-graphics-pbr/files/pbr-ggx-shader.glsl','utf8');
  const page = await browser.newPage({offline:true});
  const pixel = await page.evaluate(source => {
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=1;
    const gl = canvas.getContext('webgl',{antialias:false,premultipliedAlpha:false});
    const program = gl.createProgram();
    function attach(type, src) {
      const s = gl.createShader(type);
      gl.shaderSource(s,src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s));
      gl.attachShader(program,s);
    }
    attach(gl.VERTEX_SHADER,'void main(){gl_Position=vec4(0.,0.,0.,1.);gl_PointSize=1.;}');
    attach(gl.FRAGMENT_SHADER, 'precision highp float;\n'+source+
      '\nvoid main(){ vec3 N=vec3(0.,0.,1.), R=vec3(1.), A=vec3(.5); gl_FragColor=vec4('+
      'evalPbrDirectLight(N,N,N,R,A,0.,.5).x, evalPbrDirectLight(N,N,N,R,A,0.,1.).x,'+
      'evalPbrDirectLight(N,N,N,R,A,1.,1.).x, evalPbrDirectLight(N,N,-N,R,A,0.,.5).x); }');
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program,gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.drawArrays(gl.POINTS,0,1);
    const out = new Uint8Array(4);
    gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,out);
    return Array.from(out);
  },source);
  console.log('Direct light',pixel);
  [.64,.49,.125,0].forEach((v,i)=>assert(Math.abs(255*v/Math.PI-pixel[i])<1));
  await page.close();
}

async function sample(browser, mode) {
  const page = await browser.newPage({offline:true, viewport:{width:1366,height:768}, reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{ if (m.type()==='error') errors.push(m.text().slice(0,180)); });
  await page.addInitScript(()=>{
    // Read the real framebuffer before the browser discards the drawing buffer.
    const prototype = WebGLRenderingContext.prototype, draw = prototype.drawArrays;
    prototype.drawArrays = function(...args) {
      draw.apply(this,args);
      if(this.canvas.id!=='field'||!window.captureBoard)return;
      window.captureBoard=false;
      const w=this.drawingBufferWidth,h=this.drawingBufferHeight;
      const pixels=new Uint8Array(w*h*4);
      this.readPixels(0,0,w,h,this.RGBA,this.UNSIGNED_BYTE,pixels);
      if(this.getError()!==this.NO_ERROR)throw Error('board readback failed');
      // Sample at a four-pixel interval on both axes.
      const colors=[];
      for(let y=1;y<h;y+=4) for(let x=1;x<w;x+=4){
        const i=4*(y*w+x);
        colors.push((pixels[i]<<24)|(pixels[i+1]<<16)|(pixels[i+2]<<8)|pixels[i+3]);
      }
      window.readback=colors;
    };
  });
  await page.goto(entry+(mode==='pbr'?'?shading=pbr':''));
  await page.waitForSelector('#overlay[data-backend="webgl"]');
  await page.waitForSelector('#luna-model[data-active="true"]');
  await page.evaluate(()=>{
    const seed=Minefield.prototype.seed;
    Minefield.prototype.seed=function(i){
      let s=5;
      this.rng=()=>(s=(Math.imul(1664525,s)+1013904223)>>>0)/4294967296;
      return seed.call(this,i);
    };
  });
  await page.locator('#board').press('Enter');
  await page.waitForSelector('#board[data-opened="41"]');
  await page.evaluate(()=>{window.captureBoard=true;document.querySelector('#view-reset').click();});
  await page.waitForFunction(()=>window.readback);
  const colors=await page.evaluate(()=>window.readback);
  assert.deepEqual(errors,[]);
  if(process.env.UI_SCREENSHOTS){
    fs.mkdirSync(process.env.UI_SCREENSHOTS,{recursive:true});
    await page.screenshot({path:path.join(process.env.UI_SCREENSHOTS,'webgl-'+mode+'.png')});
  }
  await page.close();
  return colors;
}

(async()=>{
  const browser=await chromium.launch({channel:process.env.UI_BROWSER_CHANNEL||undefined});
  try{
    await reference(browser);
    const pbr=await sample(browser,'pbr'), style=await sample(browser,'stylized');
    assert.equal(style.length,pbr.length);
    let changed=0,opaque=0;
    for(let i=0;i<pbr.length;i++){
      assert.equal(pbr[i]&255,style[i]&255,'silhouette changed');
      if((pbr[i]&255)!==255)continue;
      opaque++;
      if([8,16,24].some(n=>Math.abs(((pbr[i]>>>n)&255)-((style[i]>>>n)&255))>=4))changed++;
    }
    console.log('Board samples',{opaque,changed});
    assert(opaque>1000&&changed>opaque/10,'no substantial material difference');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
