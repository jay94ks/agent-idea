// Built renderer, isolated origin and in-memory IPC only. No provider or user profile.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const dist = path.resolve(process.env.UI_DIST_DIR || path.resolve(__dirname, '../../apps/desktop/dist'));
const origin = 'https://renderer.test';

function mock({locale, darkMode}) {
  const model = (provider, id, maxOutputTokens = 4096, modalities = ['text']) =>
    ({provider, id, maxOutputTokens, modalities, tierHint:'balanced'});
  const models = [model('openai','gpt-role'), model('anthropic','claude-explore'),
    model('xai','grok-missing-key'), model('openai','short',1024), model('openai','images',4096,['image'])];
  const snapshot = {messages:[{id:'m',role:'user',text:'private chat',timestamp:1}], sessions:[]};
  const projects = ['Alpha','Beta'].map(name => ({name, projectId:name,
    source:{kind:'LOCAL_FOLDER',canonicalIdentity:'/private/' + name}}));
  const states = {Alpha:{running:false},Beta:{running:false}};
  const permissions = new Map();
  const state = project => structuredClone({...states[project],coordinatorModelId:permissions.get(project)});
  const jobs = new Map();
  let emit, seq=0;
  const push = (projectId,stopped=false) => emit({kind:'RUNTIME_EVENT',projectId,seq:++seq,
    reason:'EXPLORER_UPDATED',snapshot:{...snapshot,stopped}});
  window.calls=[];
  window.invalidate = (stop=false,notify=true) => {
    states.Alpha = {running:false};
    if (notify) push('Alpha',stop);
  };
  window.revise = () => {
    states.Alpha = {running:false};
    emit({kind:'RUNTIME_EVENT',projectId:'Alpha',seq:++seq,reason:'CHECKLIST_UPDATED',
      snapshot:{...snapshot,checklistsFull:[{id:'c1',subject:'New brief',generation:2,state:'DOC'}]}});
  };
  window.consult = (origin='coordinator') => {
    const modelId = permissions.get('Alpha');
    if(!modelId) throw Error('No Coordinator permission');
    states.Alpha={running:false,session:{requestId:origin,origin,modelId,trigger:'review',
      focus:'measurement',timestamp:456,result:{outcome:'none',summary:'Coordinator result',candidates:[]}}};
    push('Alpha');
  };
  window.complete = (id, outcome='experiment') => {
    const {req, resolve} = jobs.get(id);
    jobs.delete(id);
    const {modelId, trigger, focus} = req.input;
    const result = {
      outcome, summary:'Result for ' + req.projectId,
      candidates:outcome === 'experiment' ? [{
        title:'Independent replay', source:'Long source ' + 'field'.repeat(45),
        mechanism:'Parallel observation', mapping:'One input, two traces', limit:'Clock variance',
        prediction:'Different frame times',test:'Replay frozen input',rejectIf:'Reject on divergent input',
      }] : [],
      ...(outcome==='question' ? {question:'Keep the present target?'} : {}),
    };
    const data = {running:false,session:{requestId:id,modelId,trigger,focus,timestamp:123,
      usage:{inputTokens:456, outputTokens:78},result}};
    // A cancelled job can deliver a late IPC reply but is no longer authoritative.
    if (states[req.projectId].requestId===id) {
      states[req.projectId]=data;
      push(req.projectId);
    }
    resolve({ok:true,data});
  };
  window.agentIdeaBridge = {
    onRuntimeEvent(cb) { emit=cb; },
    async sendCommand(req) {
      window.calls.push(structuredClone(req));
      const project=req.projectId;
      if(req.type==='EXPLORER_GET_STATE') {
        if(window.failState) return {ok:false,error:'private state failure'};
        return {ok:true,data:state(project)};
      }
      if(req.type==='EXPLORER_SET_COORDINATOR') {
        if(window.failPermission) return {ok:false,error:'private provider response'};
        if(req.modelId===null) permissions.delete(project);
        else permissions.set(project,req.modelId);
        // No push. The initiating pane must reread server state even without a notification.
        return {ok:true,data:state(project)};
      }
      if(req.type==='EXPLORER_CANCEL') {
        if(req.requestId!==states[project].requestId) throw Error('Cancelled wrong job');
        states[project]={running:false};
        push(project);
        return {ok:true,data:states[project]};
      }
      if(req.type==='EXPLORER_RUN') {
        if (window.fail) return {ok:false,error:'private provider response'};
        states[project]={running:true,requestId:req.id};
        push(project);
        return new Promise(resolve=>jobs.set(req.id,{req,resolve}));
      }
      const commands={
        GET_APP_SETTINGS:{locale,darkMode,workspaceViewMode:'advanced',inspectorOpen:true,activeProjectId:'Alpha'},
        GET_PROVIDER_STATUS:{configured:true,providers:{openai:true,anthropic:true,xai:false},
          model:'gpt-role',roleModels:{executor:'gpt-role'},models},
        GET_MODEL_CATALOG:{models}, PROJECT_LIST:projects, PROJECT_REOPEN:snapshot,
        STATUS_SNAPSHOT:snapshot, SET_APP_SETTINGS:{},
      };
      return {ok:Object.hasOwn(commands,req.type), data:commands[req.type]};
    },
  };
}

async function check(browser,width,locale,darkMode) {
  const page = await browser.newPage({viewport:{width,height:800},reducedMotion:'reduce'});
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
  const pane=page.locator('.explorer-pane');
  const field=name=>pane.locator('[name='+name+']');
  const action=name=>pane.locator('[data-explorer='+name+']');
  const confirmation=pane.locator('input[type=checkbox]');
  const draft=page.locator('.composer-textarea');
  const project=name=>page.locator('.project-item').filter({hasText:name});
  const runs=()=>page.evaluate(()=>window.calls.filter(c=>c.type==='EXPLORER_RUN'));
  const grants=()=>page.evaluate(()=>window.calls.filter(c=>c.type==='EXPLORER_SET_COORDINATOR'));
  const enable=action('coordinator-enable'),disable=action('coordinator-disable');
  const status=action('coordinator-status');
  const off=locale==='ko'?'꺼짐':'Off';
  const allow=async()=>{
    await field('coordinatorModel').selectOption('gpt-role');
    await enable.focus();
    await page.keyboard.press('Enter');
    await disable.waitFor();
    await status.filter({hasText:'OpenAI · gpt-role'}).waitFor();
  };
  const capture=async mode=>{
    const clipped=await pane.evaluate(el=>[el,...el.querySelectorAll('.card,.row,label,button,dt,dd,p,.summary')]
      .filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className||e.tagName));
    assert.deepEqual(clipped,[]);
    if(process.env.UI_SCREENSHOTS) {
      fs.mkdirSync(process.env.UI_SCREENSHOTS,{recursive:true});
      await page.screenshot({path:path.join(process.env.UI_SCREENSHOTS,
        'explorer-'+[width,locale,darkMode?'dark':'light',mode].join('-')+'.png')});
    }
  };
  await page.locator('[data-advanced-tab=explorer]').click();
  await pane.waitFor();
  assert.equal(await page.locator('.orch-shell.dark').count(),Number(darkMode));
  assert.equal(await field('model').inputValue(),'');
  const choices=name=>field(name).locator('option:not([disabled])').evaluateAll(xs=>xs.map(x=>x.value));
  assert.deepEqual(await choices('trigger'),['failure','tradeoff','assumption','review','opportunity']);
  assert.deepEqual(await choices('focus'),['implementation','architecture','framing','measurement','requirements','goal']);
  assert.deepEqual(await choices('model'),['gpt-role','claude-explore']);
  assert.deepEqual(await choices('coordinatorModel'),['gpt-role','claude-explore']);
  assert.equal(await field('coordinatorModel').inputValue(),'');
  await status.filter({hasText:off}).waitFor();
  assert.equal(await status.innerText(),off);
  assert(await enable.isDisabled());
  assert.equal((await grants()).length,0);
  const note=await enable.evaluate(b=>document.getElementById(b.getAttribute('aria-describedby')).innerText);
  assert.match(note,locale==='ko'?/질문과 근거/:/question and evidence/);
  assert.match(note,locale==='ko'?/요금이 추가/:/Extra provider charges/);
  assert.match(note,locale==='ko'?/파이프라인당 최대 한 번/:/one Quick Explorer call per pipeline/);
  assert.match(note,locale==='ko'?/반복.*자동으로 탐색/:/automatic exploration after repeated review failures/);
  assert.match(note,locale==='ko'?/조율자가 직접 요청하는 경우를 포함/:/Coordinator can also request advice.*Both share/);
  assert.match(note,locale==='ko'?/백엔드가 재시작/:/backend restarts/);
  await capture('opt-in');
  await allow();
  const grant=(await grants())[0];
  assert.deepEqual(grant,{id:grant.id,projectId:'Alpha',type:'EXPLORER_SET_COORDINATOR',modelId:'gpt-role'});
  assert.equal(await field('model').inputValue(),'');
  assert.equal((await runs()).length,0);
  assert.equal(await field('question').getAttribute('maxlength'),'1200');
  assert.equal(await field('evidence').getAttribute('maxlength'),'6000');
  assert.match(await pane.innerText(),locale==='ko'?/비용 미확정/:/Price unknown/);
  assert.match(await pane.innerText(),/2,048/);
  await draft.fill('Keep this draft');
  await field('trigger').selectOption('opportunity');
  await field('focus').selectOption('goal');
  await field('question').fill('새로운 접근?');
  await field('model').selectOption('claude-explore');
  assert(await confirmation.isDisabled());
  await field('evidence').fill('Preserve the baseline');
  await capture('advanced');
  await confirmation.check();
  await field('evidence').fill('Preserve the board');
  assert(!await confirmation.isChecked());
  assert(await action('run').isDisabled());
  assert.equal((await runs()).length,0);
  async function start() {
    await confirmation.check();
    await action('run').click();
    await action('cancel').waitFor();
    return (await runs()).at(-1);
  }
  const first=await start();
  assert(await disable.isVisible());
  assert.deepEqual(first,{id:first.id,type:'EXPLORER_RUN',projectId:'Alpha',input:{
    modelId:'claude-explore',trigger:'opportunity',focus:'goal',language:locale,
    question:'새로운 접근?',evidence:'Preserve the board',
  }});
  await action('cancel').click();
  await confirmation.waitFor();
  assert(!await confirmation.isChecked());
  const cancel=await page.evaluate(()=>window.calls.find(c=>c.type==='EXPLORER_CANCEL'));
  assert.equal(cancel.requestId,first.id);
  assert.equal(cancel.projectId,'Alpha');
  await page.evaluate(id=>window.complete(id),first.id);
  const second=await start();
  assert.notEqual(first.id,second.id);
  await project('Beta').click();
  await page.waitForFunction(()=>document.querySelector('.explorer-pane [name=question]')?.value==='');
  await status.filter({hasText:off}).waitFor();
  assert.equal(await field('coordinatorModel').inputValue(),'');
  assert.equal(await disable.count(),0);
  await page.evaluate(id=>window.complete(id),second.id);
  assert.equal(await pane.locator('.results').count(),0);
  assert.equal(await draft.inputValue(),'');
  await project('Alpha').click();
  await pane.locator('.rejection').waitFor();
  assert(await disable.isVisible());
  assert.match(await status.innerText(),/OpenAI · gpt-role/);
  assert.match(await pane.locator('.rejection').innerText(),/Reject on divergent input/);
  assert.match(await pane.locator('.results').innerText(),/456/);
  await capture('result');
  await action('draft').click();
  await page.waitForFunction(()=>document.querySelector('.composer-textarea').value.includes('Reject on divergent input'));
  const text=await draft.inputValue();
  assert(text.startsWith('Keep this draft'));
  assert(text.includes('Replay frozen input'));
  // Invalidate without a push. The explicit draft action must recheck the backend.
  await draft.fill('Unchanged');
  await page.evaluate(()=>window.invalidate(false,false));
  await action('draft').click();
  await pane.locator('.results').waitFor({state:'detached'});
  assert.equal(await draft.inputValue(),'Unchanged');
  await page.locator('[data-view-mode=deep]').click();
  await page.locator('.add-tab').click();
  await page.locator('#tab-picker [data-tab-kind=explorer]').click();
  await confirmation.waitFor();
  assert.equal(await field('question').inputValue(),'새로운 접근?');
  assert(!await confirmation.isChecked());
  await capture('deep');
  await page.evaluate(()=>window.consult());
  await pane.locator('.results').filter({hasText:'Coordinator result'}).waitFor();
  assert.match(await pane.locator('.results').innerText(),locale==='ko'?/조율자가 요청한 탐색/:/Requested by the Coordinator/);
  await page.evaluate(()=>window.consult('automatic'));
  await pane.locator('.results').filter({hasText:locale==='ko'?'반복된 검토 실패':'Triggered automatically'}).waitFor();
  assert.doesNotMatch(await pane.locator('.results').innerText(),locale==='ko'?/조율자가 요청한 탐색/:/Requested by the Coordinator/);
  await capture('automatic');
  await disable.click();
  await status.filter({hasText:off}).waitFor();
  assert.equal((await grants()).at(-1).modelId,null);
  assert.equal(await field('coordinatorModel').inputValue(),'');
  assert(await enable.isDisabled());
  await page.evaluate(()=>{ window.failPermission=true; });
  await field('coordinatorModel').selectOption('claude-explore');
  await enable.click();
  await pane.locator('[role=alert]').waitFor();
  assert.equal(await status.innerText(),off);
  assert(!(await pane.innerText()).includes('private provider response'));
  // If an allowance went through but the subsequent GET failed, keep revocation accessible.
  await page.evaluate(()=>{ window.failPermission=false; window.failState=true; });
  await field('coordinatorModel').selectOption('gpt-role');
  await enable.click();
  await status.filter({hasText:locale==='ko'?'상태 미확인':'Status unknown'}).waitFor();
  assert(!(await pane.innerText()).includes('private state failure'));
  await page.evaluate(()=>{ window.failState=false; });
  await disable.click();
  await status.filter({hasText:off}).waitFor();
  await allow();
  await page.evaluate(()=>window.invalidate());
  await confirmation.waitFor();
  for(const outcome of ['question','none']) {
    const next=await start();
    await page.evaluate(({id,outcome})=>window.complete(id,outcome),{id:next.id,outcome});
    await pane.locator('.results').waitFor();
    assert.equal(await pane.locator('.results article').count(),0);
    assert.equal((await pane.locator('.results').innerText()).includes('Keep the present target?'),outcome==='question');
    if (outcome==='question') await page.evaluate(()=>window.revise());
    else await page.evaluate(()=>window.invalidate());
    await confirmation.waitFor();
  }
  await page.evaluate(()=>window.invalidate(true));
  await confirmation.waitFor({state:'detached'});
  await disable.click();
  await status.filter({hasText:off}).waitFor();
  assert.deepEqual((await grants()).map(c=>[c.projectId,c.modelId]),[
    ['Alpha','gpt-role'],['Alpha',null],['Alpha','claude-explore'],
    ['Alpha','gpt-role'],['Alpha',null],['Alpha','gpt-role'],['Alpha',null],
  ]);
  assert.equal(await enable.count(),0);
  await page.evaluate(()=>{window.fail=true;window.invalidate()});
  await confirmation.check();
  await action('run').click();
  await pane.locator('[role=alert]').waitFor();
  assert(!(await pane.innerText()).includes('private provider response'));
  assert.equal((await runs()).length,5);
  const unexpected=await page.evaluate(()=>window.calls.filter(c=>
    ['CHAT_SEND','CHAT_RESPOND','SET_SESSION_MODEL','SET_ROLE_MODEL'].includes(c.type) ||
    (c.type!=='EXPLORER_RUN' && JSON.stringify(c).includes('Preserve the board'))));
  assert.deepEqual(unexpected,[]);
  assert.deepEqual(errors,[]);
  console.log(width,locale,darkMode?'dark':'light','PASS · Explorer manual + Coordinator consent, project scope, revocation, cancellation, stale guard, draft only, Advanced + Deep');
  await page.close();
}

(async()=>{
  const browser=await chromium.launch({channel:process.env.UI_BROWSER_CHANNEL||undefined});
  try {
    for(const width of [1024,1440]) for(const locale of ['ko','en']) for(const dark of [true,false]) {
      await check(browser,width,locale,dark);
    }
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
