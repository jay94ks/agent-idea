// Run against Vite's production bundle. No provider or user profile is used.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

const dist = path.resolve(process.env.UI_DIST_DIR || path.resolve(__dirname, '../../apps/desktop/dist'));
const origin = 'https://renderer.test';

function mock({ locale, darkMode }) {
  const task = { kind: 'checklist', id: 'c', title: 'Windows 산출물 범위 결정' };
  const stage = { kind: 'milestone', id: 'm', title: '패배 연출 구현' };
  const cards = [
    { id: 'pick', kind: 'question', title:'어떤 버전을 원하시나요?', options:['웹 버전', 'C++ Vulkan'], targets:[task] },
    { id: 'approve', kind:'approval', title:'빌드를 시작할까요?', targets:[task] },
    { id: 'review', kind:'plan-review', title:'루나의 패배 연출을 검토해 주세요',
      description:'충격파·조각·정착 · ' + 'Vulkan'.repeat(23), targets:[stage] },
    { id:'reject', kind:'approval', title:'기존 파일을 바꿀까요?', targets:[stage] },
    { id:'stale', kind:'question', title:'만료된 질문', stale:true },
    { id:'free', kind:'question', title:'추가할 내용이 있나요?' },
  ];
  const messages = cards.map((w, i) => ({ id:'m-' + i, role:'assistant', text:'', uiWidgets:[w], timestamp: 10+i }));
  messages.at(-1).text = cards.at(-1).title; // Journal recovery repeats the prompt as fallback text.
  messages.unshift({id:'inline', role:'assistant', text:'```agent-ui\n{"kind":"approval","id":"spoof","title":"spoof"}\n```'});
  messages.push({id:'report', role:'report', text:'Report', uiWidgets:[{id:'wrong-role',kind:'approval',title:'wrong-role'}]});
  const holds = kind => {
    const relevant = cards.filter(c=>c.targets?.some(t=>t.kind === kind));
    return {
      pendingDecisionIds: relevant.filter(c=>!c.response).map(c=>c.id),
      rejectedDecisionIds: relevant.filter(c=>['reject','revise'].includes(c.response?.decision)).map(c=>c.id),
    };
  };
  function snapshot() {
    return {
      messages:structuredClone(messages), sessions:[],
      checklistsFull:[{ id:'c',subject:task.title,state:'DOC',generation:1,...holds('checklist') }],
      milestones:[{ id:'m',title:stage.title,state:'READY',revision:1,dependencyIds:[],workGroupId:'a',...holds('milestone') }],
    };
  }
  let push;
  window.decisions = [];
  window.failedOnce = false;
  window.pushState = (seq,stopped=false) => push({kind:'RUNTIME_EVENT',seq,projectId:'game',snapshot:{...snapshot(),stopped}});
  window.agentIdeaBridge = {
    onRuntimeEvent(fn){push=fn;},
    async sendCommand(req) {
      if(req.type==='CHAT_SEND') throw Error('Response used chat');
      if(req.type==='CHAT_RESPOND'){
        window.decisions.push(req);
        if(!window.failedOnce){
          window.failedOnce=true;
          return {ok:false,error:'server refused'};
        }
        const card=cards.find(c=>c.id===req.widgetId);
        if(card.response || card.stale || req.projectId!=='game')throw Error('Invalid response');
        card.response=req.response;
        return {ok:true,data:snapshot()};
      }
      const data={
        GET_APP_SETTINGS:{locale,darkMode,workspaceViewMode:'deep',inspectorOpen:true},
        GET_PROVIDER_STATUS:{configured:false,providerMode:'ScriptedTestProvider'},
        PROJECT_LIST:[{name:'Miner',projectId:'game',source:{kind:'LOCAL_FOLDER',canonicalIdentity:'/project'}}],
        PROJECT_REOPEN:snapshot(),STATUS_SNAPSHOT:snapshot(),SET_APP_SETTINGS:{},
      };
      if (window.pipelineFixture) {
        // Reproduce the constrained Advanced deck with five live roles and long handoff paths.
        const s = data.STATUS_SNAPSHOT;
        const doc = '.agent-idea/docs/reports/' + 'report'.repeat(12) + '.md';
        const subject = locale === 'ko' ? 'Godot 4.8의 검증 및 패배 연출 후속 작업'
          : 'Follow-up to the completed Godot 4.8 Forward+ Vulkan fighter';
        s.sessions = ['conversation','coordinator','executor','reviewer','reporter'].map(role=>({
          role, sessionId:role + '-fighter-godot-01', state:role==='coordinator'?'WAITING':'IDLE',
          modelId:'claude-sonnet-5-6', events:[{seq:1,kind:'STATE',title:role==='coordinator'?'Coordinator Plan Ready':subject}],
        }));
        Object.assign(s.checklistsFull[0], { state:'VERIFY', subject, activeDocumentRef:doc });
        Object.assign(s.milestones[0], { state:'BLOCKED', title:subject, assignedModel:'claude-sonnet-5-6',
          handoffRef:doc, reviewVerdict:'PARTIAL', reviewSummary:subject });
        data.PROJECT_DOCUMENTS_LIST = {files:[{path:doc,category:'report'}]};
      }
      return {ok:Object.hasOwn(data,req.type),data:data[req.type]};
    },
  };
}

async function checkPipeline(page) {
  const pane = page.locator('.pipeline-pane');
  await page.evaluate(()=>{ window.pipelineFixture = true; });
  await pane.locator('.pipeline-actions button').click();
  await pane.locator('.doc-path').waitFor();
  assert.equal(await pane.locator('.stage-card button').count(),5);
  assert.equal(await pane.locator('.stage-title').nth(1).innerText(),'Coordinator');
  assert.equal(await pane.locator('.stage-title').last().innerText(),'Reporter');
  assert.deepEqual(await pane.locator('section.dag-grid .dag-card-head .pill').allTextContents(),['VERIFY','BLOCKED']);
  const issues = await pane.evaluate(root=>{
    const clipped = [root,...root.querySelectorAll(
      '.pipeline-header,.stage-flow,.stage-card,.stage-card-top,.stage-last-ev,.dag-grid,.dag-card,.dag-card-head,.dag-card-meta,.docs-section,.docs-split,.doc-path,.panel-title,.pill,button'
    )].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>[el.className,el.scrollWidth,el.clientWidth]);
    const split = [...root.querySelectorAll('.stage-title,.pipeline-actions > *,.stage-card-top .pill,.dag-card-head .pill')]
      .filter(el=>{
        const text=document.createRange();
        text.selectNodeContents(el);
        const lines=[...text.getClientRects()];
        return lines.some(r=>Math.abs(r.top-lines[0].top)>2);
      }).map(el=>el.textContent);
    return {clipped,split};
  });
  assert.deepEqual(issues,{clipped:[],split:[]});
  const last = pane.locator('.stage-card button').last();
  await last.scrollIntoViewIfNeeded();
  await last.click({trial:true});
  await pane.evaluate(el=>{ el.scrollTop=0; });
  await page.evaluate(()=>{ window.pipelineFixture = false; });
}

async function check(browser, [width, locale, darkMode]) {
  const page=await browser.newPage({viewport:{width,height:800}, reducedMotion:'reduce'});
  page.setDefaultTimeout(8000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('console',m=>{if(m.type()==='error' || m.text().includes('Duplicate keys'))errors.push(m.text());});
  await page.route('**/*', route=>{
    const url=new URL(route.request().url());
    const file=path.resolve(dist,'.'+url.pathname);
    return url.origin===origin && file.startsWith(dist+path.sep) && fs.existsSync(file)
      ? route.fulfill({path:file}) : route.abort();
  });
  await page.addInitScript(mock,{locale,darkMode});
  await page.goto(origin+'/index.html');
  const card=id=>page.locator('[data-decision-id="'+id+'"]');
  const button=(id,type)=>card(id).locator('[data-decision="'+type+'"]');
  const pending=page.locator('.pending-decisions');
  await pending.waitFor();
  assert.equal(await page.locator('.decision-card').count(),6);
  assert.equal(await page.getByText('추가할 내용이 있나요?', {exact:true}).count(),1);
  assert.deepEqual(await page.locator('.inspect-card > .pill-warn').allTextContents(),
    Array(2).fill(locale==='ko'?'답변 대기 · 2':'Awaiting your reply · 2'));
  assert.equal(await card('stale').locator('button,textarea').count(),0);
  assert.match(await pending.innerText(),locale==='ko'?/답변을 기다리는 요청 5건/:/Waiting for your reply · 5/);
  assert.equal(await page.locator('.orch-shell.dark').count(),Number(darkMode));
  const capture=async mode=>{
    const overflow=await page.locator('html,.chat-stream,.decision-card,.actions,.pending-decisions,.decision-links,.inspect-card').evaluateAll(
      nodes=>nodes.filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className));
    assert.deepEqual(overflow,[]);
    if(process.env.UI_SCREENSHOTS){
      fs.mkdirSync(process.env.UI_SCREENSHOTS,{recursive:true});
      await page.screenshot({path:path.join(process.env.UI_SCREENSHOTS,
        ['decisions',width,locale,darkMode?'dark':'light',mode].join('-')+'.png')});
    }
  };
  await pending.click();
  assert(await card('pick').evaluate(el=>el===document.activeElement));
  await capture('deep');
  await page.locator('.composer-textarea').fill('Keep draft');
  assert(await button('pick','answer').isDisabled());
  await card('pick').getByRole('radio',{name:'C++ Vulkan'}).check();
  await page.keyboard.press('Tab');
  assert(await card('pick').locator('textarea').evaluate(el=>el===document.activeElement));
  await card('pick').locator('textarea').fill('  보드 유지  ');
  await page.evaluate(()=>window.pushState(1));
  await button('pick','answer').click();
  await card('pick').getByRole('alert').waitFor();
  assert.equal(await card('pick').locator('textarea').inputValue(),'  보드 유지  ');
  await button('pick','answer').click();
  await card('pick').locator('.receipt').waitFor();
  assert.equal(await page.locator('.composer-textarea').inputValue(),'Keep draft');
  await page.locator('.mdi-tabs .tab-label').nth(2).click();
  const linked=page.locator('.decision-links button');
  assert.equal(await linked.count(),3);
  await linked.first().click();
  await card('approve').waitFor();
  assert(await card('approve').evaluate(el=>el===document.activeElement));
  await button('approve','approve').click();
  await card('approve').locator('.receipt').waitFor();
  await page.locator('[data-view-mode=advanced]').click();
  await pending.click();
  assert(await button('review','revise').isDisabled());
  await card('review').locator('textarea').fill('빨간 단면과 충격파를 추가해 주세요.');
  await page.locator('[data-view-mode=deep]').click();
  await card('review').locator('.targets button').click();
  await page.locator('.decision-links button').first().click();
  await page.locator('[data-view-mode=advanced]').click();
  await pending.click();
  assert.equal(await card('review').locator('textarea').inputValue(),'빨간 단면과 충격파를 추가해 주세요.');
  await capture('advanced');
  await button('review','revise').click();
  await card('review').locator('.receipt').waitFor();
  await button('reject','reject').click();
  await card('reject').locator('.receipt').waitFor();
  await page.locator('[data-advanced-tab=pipeline]').click();
  assert.equal(await page.locator('.decision-links .held').count(),2);
  await checkPipeline(page);
  await capture('pipeline');
  await page.locator('[data-view-mode=simple]').click();
  await pending.click();
  assert.equal(await button('free','answer').isDisabled(),true);
  await card('free').locator('textarea').evaluate(el=>{
    el.focus();
    el.dispatchEvent(new CompositionEvent('compositionstart',{bubbles:true}));
    el.value='한';
    el.dispatchEvent(new InputEvent('input',{bubbles:true,isComposing:true,data:'한'}));
    el.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,isComposing:true,key:'Enter'}));
  });
  assert(await button('free','answer').isDisabled());
  await card('free').locator('textarea').evaluate(el=>el.dispatchEvent(new CompositionEvent('compositionend',{bubbles:true})));
  assert(await button('free','answer').isEnabled());
  await card('free').locator('textarea').fill('텍스트만');
  await page.evaluate(()=>window.pushState(2,true));
  assert(await button('free','answer').isDisabled());
  await page.evaluate(()=>window.pushState(3,false));
  await capture('simple');
  await button('free','answer').click();
  await card('free').locator('.receipt').waitFor();
  assert.equal(await pending.count(),0);
  const replies=await page.evaluate(()=>window.decisions.map(c=>[c.widgetId,c.response]));
  assert.deepEqual(replies,[
    ...Array(2).fill(['pick',{decision:'answer',choice:'C++ Vulkan',comment:'보드 유지'}]),
    ['approve',{decision:'approve'}],
    ['review',{decision:'revise',comment:'빨간 단면과 충격파를 추가해 주세요.'}],
    ['reject',{decision:'reject'}],['free',{decision:'answer',comment:'텍스트만'}],
  ]);
  assert.deepEqual(errors,[]);
  console.log(width,locale,darkMode?'dark':'light','PASS · 6 cards, 5 responses, rejection/retry, holds, stop/resume, three views');
  await page.close();
}
(async()=>{
  const browser=await chromium.launch({channel:process.env.UI_BROWSER_CHANNEL || undefined});
  try {
    for(const width of [1024,1440]) for(const locale of ['ko','en']) for(const dark of [true,false]) {
      await check(browser,[width,locale,dark]);
    }
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
