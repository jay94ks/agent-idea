// Exercise the built Memory pane against isolated, deterministic IPC fixtures.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const dist = path.resolve(process.env.UI_DIST_DIR || path.resolve(__dirname, '../../apps/desktop/dist'));
const origin = 'https://renderer.test';

function mock({locale, darkMode}) {
  const projects = ['Alpha','Beta'].map(name => ({name, projectId:name, source:{kind:'LOCAL_FOLDER'}}));
  const entries = Array.from({length:200}, (_,i)=>({
    id:'e'+i,kind:'project',content:'Lesson '+i,validity:'active',sourceRefs:[],
  }));
  const older = {id:'old',kind:'norm',content:'Older norm',validity:'active',sourceRefs:[],retentionClass:'original'};
  const memory = (entries,guidanceEntries=[]) => ({
    entries,guidanceEntries,totalCount:entries.length+guidanceEntries.length,
    recentSignals:[],heads:{},validityEpoch:1,
  });
  const records = {Alpha:memory(entries,[older]),Beta:memory([])};
  let emit,seq=0;
  window.calls=[];
  const snapshot=project=>({sessions:[],messages:[],memorySummary:structuredClone(records[project])});
  window.push=(recentSignals,stopped=false,recallActivity)=>{
    records.Alpha.recentSignals=recentSignals;
    if (recallActivity) records.Alpha.recallActivity=recallActivity;
    emit({kind:'RUNTIME_EVENT',projectId:'Alpha',seq:++seq,reason:'MEMORY_UPDATED',snapshot:{...snapshot('Alpha'),stopped}});
  };
  window.agentIdeaBridge = {
    onRuntimeEvent(cb) { emit=cb; },
    async sendCommand(req) {
      const project=req.projectId;
      if (req.type==='STATUS_SNAPSHOT' || req.type==='PROJECT_REOPEN') return {ok:true,data:snapshot(project)};
      if (req.type.startsWith('MEMORY_')) {
        window.calls.push(structuredClone(req));
        if (window.fail) return {ok:false,error:'private transport details'};
        const m=records[project];
        if(req.type==='MEMORY_ADD_GUIDANCE') {
          const row={...older,id:req.id,kind:req.kind,content:req.content,retentionClass:'user-guidance',
            sourceRefs:['user-guidance:'+req.id]};
          m.entries=[...m.entries,row].slice(-200);
          m.guidanceEntries.unshift(row);
          m.totalCount++;
        } else if(req.type==='MEMORY_REMOVE_GUIDANCE') {
          m.entries=m.entries.filter(e=>e.id!==req.memoryId);
          m.guidanceEntries=m.guidanceEntries.filter(e=>e.id!==req.memoryId);
          m.totalCount--;
        } else throw Error('Unexpected memory command');
        if (window.hold) await new Promise(resolve=>{window.release=resolve});
        return {ok:true,data:structuredClone(m)};
      }
      const commands = {
        GET_APP_SETTINGS:{locale,darkMode,workspaceViewMode:'advanced',inspectorOpen:true,activeProjectId:'Alpha'},
        GET_PROVIDER_STATUS:{configured:false,models:[]}, GET_MODEL_CATALOG:{models:[]},
        PROJECT_LIST:projects, SET_APP_SETTINGS:{},
      };
      return {ok:Object.hasOwn(commands,req.type), data:commands[req.type]};
    },
  };
}

async function check(browser,width,locale,darkMode) {
  const page=await browser.newPage({viewport:{width,height:800},reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error' || m.text().includes('Duplicate keys')) errors.push(m.text());});
  await page.route('**/*',route=>{
    const url=new URL(route.request().url());
    const file=path.resolve(dist,'.'+url.pathname);
    return url.origin===origin && file.startsWith(dist+path.sep) && fs.existsSync(file)
      ? route.fulfill({path:file}) : route.abort();
  });
  await page.addInitScript(mock,{locale,darkMode});
  await page.goto(origin+'/index.html');
  await page.locator('[data-advanced-tab=memory]').click();
  const pane=page.locator('.memory-pane');
  const action=k=>pane.locator('[data-memory="'+k+'"]');
  const project=name=>page.locator('.project-item').filter({hasText:name});
  const draft=pane.locator('[name=guidanceContent]');
  const search=pane.locator('.memory-filters input');
  const calls=()=>page.evaluate(()=>window.calls);
  const checkLayout=async()=>{
    const clipped=await pane.evaluate(el=>[el,...el.querySelectorAll('.guidance-form,.memory-actions,.mem-card,.mem-content,.memory-tabs,.memory-note,.recall-summary,.recall-counts > div,.recall-summary li,.recall-summary summary')]
      .filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className));
    assert.deepEqual(clipped,[]);
  };
  await pane.locator('.memory-note').filter({hasText:'201'}).waitFor();
  assert.match(await pane.locator('.memory-header').innerText(), /201/);
  await action('guidance').click();
  await pane.locator('article').filter({hasText:'Older norm'}).waitFor();
  assert.equal(await action('remove').count(),0);
  assert.equal(await draft.getAttribute('maxlength'),'280');
  assert.match(await pane.locator('.guidance-form').innerText(),locale==='ko'?/모델에 참고용/:/models as advice/);
  await draft.fill('  ');
  assert(await action('add').isDisabled());
  await draft.fill('one\ntwo');
  assert(await action('add').isDisabled());
  await draft.fill('  '+ '긴'.repeat(277)+' ');
  await action('add').press('Enter');
  await action('remove').waitFor();
  const first=(await calls())[0];
  assert.deepEqual(first,{id:first.id,projectId:'Alpha',type:'MEMORY_ADD_GUIDANCE',kind:'norm',content:'긴'.repeat(277)});
  assert.equal(await pane.locator('article').count(),2);
  assert.equal(await pane.locator('.mem-refs button').count(),0);
  assert.match(await pane.locator('.mem-refs').innerText(),locale==='ko'?/사용자가 직접/:/Added by the user/);
  await checkLayout();
  await search.fill('absent');
  await action('filtered').waitFor();
  await action('clear').click();
  await action('remove').click();
  await action('cancel').click();
  assert.equal((await calls()).length,1);
  await action('remove').click();
  await action('confirm').click();
  await action('remove').waitFor({state:'detached'});
  assert.equal((await calls())[1].memoryId,first.id);

  await action('signals').click();
  await action('empty-signals').waitFor();
  assert.match(await pane.locator('.memory-note').innerText(),/12.*60/);
  const counts=()=>pane.locator('[data-memory-count]').allTextContents();
  assert.deepEqual(await counts(),['0','0','0']);
  await page.clock.install();
  await page.evaluate(()=>window.push([{id:'s',type:'hint',content:'Actual recall',sourceRefs:[],expiresAt:Date.now()+60_000}]));
  await pane.locator('.signal-card').waitFor();
  await page.evaluate(()=>{
    const issuedAt=Date.now();
    const rows=[
      {role:'coordinator',status:'selected',issuedAt},
      {role:'executor',status:'delivered',issuedAt:issuedAt-5000,deliveredAt:issuedAt-2000},
      {role:'reviewer',status:'cited',citedVia:'review.submit_verdict',issuedAt:issuedAt-70_000,deliveredAt:issuedAt-69_000,citedAt:issuedAt-68_000},
    ];
    window.push([{id:'s',type:'RECALL',content:'Actual recall',sourceRefs:[],...rows[0],expiresAt:issuedAt+60_000}],false,rows);
  });
  await pane.locator('[data-memory-count=selected]').filter({hasText:'3'}).waitFor();
  assert.deepEqual(await counts(),['3','2','1']);
  assert.match(await pane.locator('.signal-card').innerText(),locale==='ko'?/선택만 함/:/Selected only/);
  const history=action('activity');
  await history.locator('summary').press('Enter');
  await history.locator('code').filter({hasText:'review.submit_verdict'}).waitFor();
  const rows=history.locator('li');
  await rows.first().waitFor();
  assert.equal(await rows.count(),3);
  assert.match(await rows.nth(1).innerText(),locale==='ko'?/실행자.*모델에 전달/s:/Executor.*Sent to model/s);
  assert.match(await rows.last().innerText(),locale==='ko'?/검토자.*모델이 인용/s:/Reviewer.*Cited by model/s);
  assert.match(await pane.locator('.recall-summary p').innerText(),locale==='ko'?/영향은 알 수 없습니다/:/influence on the answer is unknown/);
  assert(!(await history.innerText()).includes('Actual recall'));
  await checkLayout();
  await search.fill('absent');
  await action('filtered').waitFor();
  await action('clear').click();
  await page.clock.fastForward(60_001);
  await action('empty-signals').waitFor();
  assert.deepEqual(await counts(),['3','2','1']);
  assert.equal(await rows.count(),3);
  assert(!(await pane.innerText()).includes('Actual recall'));
  assert.equal(await action('signals').locator('.tab-count').innerText(),'3');
  await project('Beta').click();
  await history.waitFor({state:'detached'});
  assert.deepEqual(await counts(),['0','0','0']);
  await project('Alpha').click();
  await history.waitFor();
  assert.deepEqual(await counts(),['3','2','1']);
  await page.locator('[data-advanced-tab=pipeline]').click();
  const pipeline=page.locator('.pipeline-pane');
  await pipeline.waitFor();
  assert(!(await pipeline.innerText()).includes('Actual recall'));
  await page.evaluate(()=>window.push([{id:'fresh',type:'RECALL',role:'reporter',status:'cited',
    content:'Latest excerpt',sourceRefs:[],expiresAt:Date.now()+60_000}]));
  const fresh=pipeline.locator('.dag-card').filter({hasText:'Latest excerpt'});
  await fresh.waitFor();
  assert.match(await fresh.innerText(),locale==='ko'?/모델이 인용.*보고자/s:/Cited by model.*Reporter/s);
  await page.clock.fastForward(60_001);
  await fresh.waitFor({state:'detached'});
  await page.locator('[data-advanced-tab=memory]').click();

  await action('guidance').click();
  await pane.locator('[name=guidanceKind]').selectOption('preference');
  await draft.fill('Alpha private preference');
  await page.evaluate(()=>{window.fail=true});
  await action('add').click();
  await pane.locator('[role=alert]').waitFor();
  assert(!(await pane.innerText()).includes('private transport details'));
  assert.equal(await draft.inputValue(),'Alpha private preference');
  await page.evaluate(()=>{window.fail=false;window.hold=true});
  await action('add').click();
  await page.waitForFunction(()=>!!window.release);
  assert(await action('add').isDisabled());
  await project('Beta').click();
  await pane.locator('.guidance-form').filter({hasText:'Beta'}).waitFor();
  await page.evaluate(()=>window.release());
  await action('empty').waitFor();
  assert.equal(await draft.inputValue(),'');
  assert.equal(await pane.locator('article').count(),0);
  await project('Alpha').click();
  await pane.locator('article').filter({hasText:'Alpha private preference'}).waitFor();
  assert.equal((await calls()).at(-1).kind,'preference');
  await page.evaluate(()=>window.push([],true));
  assert(await draft.isDisabled());
  assert(await action('remove').isEnabled());
  await page.locator('[data-view-mode=deep]').click();
  await page.locator('.add-tab').click();
  await page.locator('#tab-picker [data-tab-kind=memory]').click();
  await action('guidance').click();
  await action('remove').waitFor();
  await checkLayout();
  await action('signals').click();
  await history.locator('summary').click();
  await rows.first().waitFor();
  assert.deepEqual(await counts(),['3','2','1']);
  await checkLayout();
  assert.deepEqual(errors,[]);
  console.log(width,locale,darkMode?'dark':'light','PASS · Memory scopes, disclosure, deletion, filters, recall history and expiry, Pipeline, Advanced + Deep');
  await page.close();
}

(async()=>{
  const browser=await chromium.launch({channel:process.env.UI_BROWSER_CHANNEL||undefined});
  try {
    for(const width of [1024,1440]) for(const locale of ['ko','en']) for(const dark of [true,false]) {
      await check(browser,width,locale,dark);
    }
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
