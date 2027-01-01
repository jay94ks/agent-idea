// Production Vue bundle with a mock IPC bridge. No native picker, host files or provider access.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const dist = path.resolve(process.env.UI_DIST_DIR || path.resolve(__dirname, '../../apps/desktop/dist'));
const origin = 'https://renderer.test';

function mock({locale,darkMode}) {
  let emit, seq=0;
  const reviewer='claude-global-reviewer';
  const projects=['Alpha','Beta'].map(name=>({projectId:name,name,source:{kind:'LOCAL_FOLDER',canonicalIdentity:'/demo/'+name}}));
  const states={
    Alpha:{
      references:[{alias:'A'.repeat(32),path:'/demo/외부자료/'+'designReference'.repeat(17)+'/source'}],
      review:{fingerprint:'1'.repeat(64),timestamp:111,modelId:reviewer,files:['AGENT.md','AGENT.REV.md'],
        changed:['AGENT.REV.md'],findings:[locale==='ko'?'검토자가 수정할 수 없습니다.':'Reviewer cannot edit.']},
    },
    Beta:{references:[],review:{fingerprint:'0'.repeat(64),timestamp:200,files:[],changed:[],findings:[]}},
  };
  const snapshot={sessions:[],messages:[]};
  const push=projectId=>emit({kind:'RUNTIME_EVENT',seq:++seq,projectId,reason:'PROJECT_CONTEXT_UPDATED',snapshot});
  window.change=(revision,notify=true)=>{
    const review=states.Alpha.review;
    Object.assign(review,{fingerprint:revision.slice(-1).repeat(64),changed:['AGENT.EXP.md','AGENT.REV.md'],
      files:['AGENT.md','AGENT.EXP.md'],findings:['Check '+revision],advice:undefined});
    if(notify) push('Alpha');
  };
  window.calls=[];
  let cancel=true;
  window.agentIdeaBridge={
    onRuntimeEvent(cb){emit=cb;},
    async sendCommand(req){
      window.calls.push(JSON.parse(JSON.stringify(req)));
      const data=states[req.projectId];
      if(req.type==='PROJECT_CONTEXT_GET'){
        const copy=structuredClone(data);
        if(window.defer){
          window.defer=false;
          return new Promise(resolve=>{window.release=()=>resolve({ok:true,data:copy});});
        }
        return {ok:true,data:copy};
      }
      if(req.type==='REFERENCE_PICK'){
        if(cancel){cancel=false;return {ok:false,error:'REFERENCE_CANCELLED'};}
        if(req.alias==='Denied') return {ok:false,error:'server internal /private/confidential'};
        data.references.push({alias:req.alias,path:'/selected/by/native-picker'});
        push(req.projectId);
        return {ok:true,data:structuredClone(data)};
      }
      if(req.type==='REFERENCE_REMOVE'){
        data.references=data.references.filter(r=>r.alias!==req.alias);
        push(req.projectId);
        return {ok:true,data:structuredClone(data)};
      }
      if(req.type==='GUIDANCE_REVIEW'){
        if(req.fingerprint!==data.review.fingerprint) return {ok:false,error:'GUIDANCE_STALE'};
        data.review.advice='Compare role instructions <em>as evidence</em>. '+ 'Boundary'.repeat(40);
        push(req.projectId);
        return {ok:true,data:structuredClone(data)};
      }
      const commands={
        GET_APP_SETTINGS:{locale,darkMode,workspaceViewMode:'simple',activeProjectId:'Alpha',
          roleModels:{reviewer},reportLanguage:'en'},
        GET_PROVIDER_STATUS:{configured:true,providers:{openai:true,anthropic:true,xai:false},model:'gpt-default'},
        GET_MODEL_CATALOG:{models:[{id:reviewer,provider:'anthropic',modalities:['text'],maxOutputTokens:4096}]},
        PROJECT_LIST:projects,PROJECT_REOPEN:{...snapshot,effectiveSettings:{
          projectOverrides:{roleModels:{reviewer:'gpt-project-override'},reportLanguage:'ko'}}},
        STATUS_SNAPSHOT:snapshot,SET_APP_SETTINGS:{},
      };
      return {ok:Object.hasOwn(commands,req.type),data:commands[req.type]};
    },
  };
}

async function check(browser,width,locale,darkMode){
  const page=await browser.newPage({viewport:{width,height:840},reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error' || m.text().includes('Duplicate keys'))errors.push(m.text());});
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    const file=path.resolve(dist,'.'+url.pathname);
    return url.origin===origin && file.startsWith(dist+path.sep) && fs.existsSync(file)
      ? route.fulfill({path:file}) : route.abort();
  });
  await page.addInitScript(mock,{locale,darkMode});
  await page.goto(origin+'/index.html');
  const pane=page.locator('.project-context');
  const button=name=>pane.locator('[data-context='+name+']');
  const alias=pane.locator('[name=referenceAlias]');
  const confirm=pane.locator('input[type=checkbox]');
  const refs=pane.locator('.references li');
  const requests=type=>page.evaluate(t=>window.calls.filter(c=>c.type===t),type);
  const open=async()=>{
    await page.locator('.orch-header').getByRole('button',{name:locale==='ko'?'프로젝트 설정':'Project Settings'}).click();
    await pane.locator('.guidance').waitFor();
  };
  const capture=async stage=>{
    const clipped=await pane.evaluate(root=>[root,...root.querySelectorAll(
      '.context-card,header,button,label,.review,.references li,.file-list li,div,bdi,code,p,h4,h5,small'
    )].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className||el.tagName));
    assert.deepEqual(clipped,[]);
    if(process.env.UI_SCREENSHOTS){
      fs.mkdirSync(process.env.UI_SCREENSHOTS,{recursive:true});
      await page.screenshot({path:path.join(process.env.UI_SCREENSHOTS,
        'project-context-'+[width,locale,darkMode?'dark':'light',stage].join('-')+'.png')});
    }
  };
  await open();
  assert.equal(await page.locator('.orch-shell.dark').count(),Number(darkMode));
  assert.equal(await pane.locator('select,textarea').count(),0);
  assert.deepEqual(await pane.locator('.file-list code').allTextContents(),[
    'AGENT.md','AGENT.CNV.md','AGENT.CRD.md','AGENT.EXE.md','AGENT.REV.md',
    'AGENT.RPT.md','AGENT.EXP.md','AGENT.INS.md',
  ]);
  assert.equal(await pane.locator('.file-list .status strong').count(),1);
  assert.match(await pane.locator('.reload-note').innerText(),locale==='ko'?/자동 압축/:/compact context locally/);
  assert.match(await pane.locator('.findings').innerText(),locale==='ko'?/검토자/:/Reviewer/);
  assert.match(await pane.locator('.recipient').innerText(),/Anthropic · claude-global-reviewer/);
  assert.match(await pane.locator('.review small').first().innerText(),/EN/);
  assert.match(await pane.locator('.review').innerText(),/1,400/);
  assert.match(await pane.locator('.review').innerText(),/4 KiB/);
  assert.equal((await requests('GUIDANCE_REVIEW')).length,0);
  assert(await button('review').isDisabled());
  await capture('folders');
  for(const value of ['1bad','../folder','a b','한글','A'.repeat(33),'']){
    await alias.fill(value);
    assert(await button('pick').isDisabled());
  }
  assert.equal((await requests('REFERENCE_PICK')).length,0);
  await alias.fill('Design-notes_01');
  await button('pick').click();
  await pane.locator('[role=status]').waitFor();
  assert.equal(await refs.count(),1);
  assert.equal(await alias.inputValue(),'Design-notes_01');
  await button('pick').click();
  await refs.nth(1).waitFor();
  assert.match(await refs.nth(1).innerText(),/selected\/by\/native-picker/);
  await button('remove').nth(1).click();
  await refs.nth(1).waitFor({state:'detached'});
  assert.equal(await refs.count(),1);
  await alias.fill('Denied');
  await button('pick').click();
  await pane.locator('[role=status]').waitFor();
  assert(!(await pane.innerText()).includes('/private/confidential'));
  for(const type of ['REFERENCE_PICK','REFERENCE_REMOVE']){
    const calls=await requests(type);
    assert.deepEqual(calls.map(c=>c.alias),type==='REFERENCE_PICK'?['Design-notes_01','Design-notes_01','Denied']:['Design-notes_01']);
    for(const c of calls) assert.deepEqual(c,{id:c.id,type,projectId:'Alpha',alias:c.alias});
  }

  await confirm.check();
  await page.evaluate(()=>window.change('v2'));
  await pane.getByText('Check v2').waitFor();
  assert(!await confirm.isChecked());
  assert(await button('review').isDisabled());
  assert.equal(await pane.locator('.file-list .status strong').count(),2);
  await confirm.check();
  await button('review').click();
  await pane.locator('.advice').waitFor();
  assert.match(await pane.locator('.advice').innerText(),/<em>as evidence<\/em>/);
  assert.equal(await pane.locator('.advice em').count(),0);
  assert(!await confirm.isChecked());
  await capture('advice');
  await confirm.check();
  await page.evaluate(()=>window.change('v3',false));
  await button('review').click();
  await pane.getByText('Check v3').waitFor();
  assert.equal(await pane.locator('.advice').count(),0);
  assert(!await confirm.isChecked());
  assert.equal(await pane.locator('.review [role=alert]').count(),1);
  const reviews=await requests('GUIDANCE_REVIEW');
  assert.equal(reviews.length,2);
  for(const c of reviews) assert.deepEqual(c,{id:c.id,type:'GUIDANCE_REVIEW',projectId:'Alpha',fingerprint:'2'.repeat(64)});

  // Keep Alpha's last read pending across a project switch.
  await page.evaluate(()=>{window.defer=true;});
  await button('refresh').click();
  await page.waitForFunction(()=>!!window.release);
  await page.locator('.settings-modal-header > button').click();
  await page.locator('.project-item').filter({hasText:'Beta'}).click();
  await open();
  const before=(await requests('PROJECT_CONTEXT_GET')).length;
  await page.evaluate(()=>{window.release(); window.change('v4');});
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  assert.equal((await requests('PROJECT_CONTEXT_GET')).length,before);
  assert.equal(await refs.count(),0);
  assert.equal(await alias.inputValue(),'');
  assert(await confirm.isDisabled());
  assert(!(await pane.innerText()).includes('claude-global-reviewer'));
  assert(!(await pane.innerText()).includes('Check v'));
  assert.deepEqual(await page.evaluate(()=>window.calls.filter(c=>
    ['CHAT_SEND','SET_PROJECT_SETTINGS','SET_ROLE_MODEL','SET_SESSION_MODEL'].includes(c.type) ||
    JSON.stringify(c).includes('/demo/외부자료/'))),[]);
  assert.deepEqual(errors,[]);
  console.log(width,locale,darkMode?'dark':'light','PASS · references, guidance, app Reviewer, version consent, project isolation');
  await page.close();
}

(async()=>{
  const browser=await chromium.launch({channel:process.env.UI_BROWSER_CHANNEL||undefined});
  try {
    for(const width of [720,1440]) for(const locale of ['ko','en']) for(const dark of [true,false]){
      await check(browser,width,locale,dark);
    }
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
