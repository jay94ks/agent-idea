// Optional renderer test. Build @agent-idea/desktop and make Playwright available to Node.
// All requests are fulfilled from Vite output. No Electron, user profile or live provider.
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const dist = path.resolve(process.env.UI_DIST_DIR || path.resolve(__dirname, '../../apps/desktop/dist'));
const origin = 'https://renderer.test';
const cases = [[1024, 720, 'en', true], [1280, 800, 'ko', false], [1440, 900, 'ko', true]];

async function checkKeyStorage() {
  const entry = path.resolve(process.env.UI_ELECTRON_DIR || path.join(__dirname, '../../apps/desktop/dist-electron'), 'main.js');
  const { createProviderKeyBridge } = await import(pathToFileURL(entry).href);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-idea-test-keys-'));
  let secure = false;
  const restored = [];
  const bridge = () => createProviderKeyBridge(dir, {
    isEncryptionAvailable: () => secure,
    encryptString: s => Buffer.from(s.split('').reverse().join('')),
    decryptString: buf => buf.toString().split('').reverse().join(''),
  }, async req => {
    if (req.apiKey === 'rejected') return { ok: false };
    if (req.id.startsWith('hydrate-')) restored.push([req.type, req.apiKey, req.model]);
    return { ok: true, data: {} };
  });
  const openai = ['SET_OPENAI_API_KEY', 'fixture-openai', undefined];
  const anthropic = ['SET_ANTHROPIC_API_KEY', 'fixture-anthropic', undefined];
  const xai = ['SET_XAI_API_KEY', 'xai-fixture', undefined];
  const save = ([type, apiKey]) => bridge().command({ id: 'save', type, apiKey });
  try {
    assert.equal((await save(openai)).data.storageKind, 'local-encrypted');
    secure = true;
    assert.equal((await save(anthropic)).data.storageKind, 'safeStorage');
    assert.equal((await save([openai[0], 'rejected'])).ok, false);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['anthropic-key.enc', 'openai-key.local.enc']);
    await bridge().hydrate();
    assert.deepEqual(restored.splice(0), [openai, anthropic]);
    await bridge().command({ id: 'clear', type: 'CLEAR_ANTHROPIC_API_KEY' });
    await bridge().hydrate();
    assert.deepEqual(restored.splice(0), [openai]);
    await save(anthropic);
    await save(openai);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['anthropic-key.enc', 'openai-key.enc']);
    await bridge().command({ id: 'clear', type: 'CLEAR_OPENAI_API_KEY' });
    await bridge().hydrate();
    assert.deepEqual(restored.splice(0), [anthropic]);
    await save(openai);
    secure = false;
    assert.equal((await save(xai)).data.storageKind, 'local-encrypted');
    secure = true;
    await bridge().hydrate();
    assert.deepEqual(restored.splice(0), [openai, anthropic, xai]);
    assert.equal((await save(xai)).data.storageKind, 'safeStorage');
    assert.equal((await save([xai[0], 'rejected'])).ok, false);
    assert.deepEqual(fs.readdirSync(dir).sort(), ['anthropic-key.enc', 'openai-key.enc', 'xai-key.enc']);
    await bridge().hydrate();
    assert.deepEqual(restored.splice(0), [openai, anthropic, xai]);
    await bridge().command({ id: 'clear', type: 'CLEAR_XAI_API_KEY' });
    await bridge().hydrate();
    assert.deepEqual(restored, [openai, anthropic]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function mockBridge({ locale, darkMode }) {
  const providers = { openai: true, anthropic: false, xai: false };
  const names = { openai: 'OpenAI', anthropic: 'Anthropic', xai: 'xAI' };
  const catalog = [
    { provider: 'openai', id: 'gpt-fixture', source: 'openai-api', tierHint: 'high' },
    { provider: 'anthropic', id: 'claude-fixture', source: 'anthropic-api', tierHint: 'high' },
    { provider: 'xai', id: 'grok-fixture', source: 'xai-api', tierHint: 'high' },
  ];
  const status = () => {
    const models = catalog.filter(m => providers[m.provider]);
    const model = models[0]?.id;
    return {
      providers: { ...providers }, configured: models.length > 0,
      providerMode: models.map(m => names[m.provider]).join(' + ') + ' (Live)',
      model, roleModels: { conversation: model }, models,
    };
  };
  const builtinFeatures = ['image_generation', 'xai_image_generation', 'xai_voice_generation', 'xai_video_generation']
    .map(featureKey => ({ id: 'builtin:' + featureKey, featureKey, name: featureKey, description: featureKey,
      defaultEnabled: featureKey === 'image_generation', effects: 'external' }));
  const data = {
    GET_APP_SETTINGS: { locale, darkMode, workspaceViewMode: 'deep', inspectorOpen: true, roleModels: { conversation: 'gpt-fixture' }, builtinFeatures },
    INSPECTOR_GET_STATE: { meta: { modelId: 'gpt-fixture', cacheHitRatePct: 0 } },
    PROJECT_LIST: [
      { name: '별빛 지뢰찾기', projectId: 'game', source: { kind: 'LOCAL_FOLDER', canonicalIdentity: '/examples/miner' } },
      { name: 'Agent Idea', projectId: 'app', source: { kind: 'LOCAL_GIT', canonicalIdentity: '/workspace/agent-idea' } },
    ],
    PROJECT_REOPEN: { sessions: [{
      sessionId: 'exec-' + 'projection'.repeat(7) + '-slot-12', role: 'executor', state: 'RUNNING',
      modelId: 'model-' + 'large'.repeat(12), modelSource: 'coordinator-plan',
      modelRationale: '긴모델배정근거'.repeat(14),
      totalInputTokens: 1123456, totalCachedTokens: 945621, totalOutputTokens: 47953,
      events: [{seq: 1, kind:'TOOL', title:'attachments.import_model', summary:'assets/'+'attachment'.repeat(14)+'.glb'}],
    }], messages: [
      { id: 'a', role: 'user', text: '3D 보드에서 숫자와 깃발이 더 잘 보이게 해줘.' },
      { id: 'b', role: 'assistant', text: [
        '### 보드 가독성 개선', '밝은 칸과 어두운 칸에서 **숫자와 깃발**이 잘 구분되도록 조정했습니다.',
        '', '| 항목 | 확인 결과 |', '| --- | --- |', '| 데스크톱 | 1366 × 768 |', '| 모바일 | 390 × 844 |',
        '', '```sh', 'node --test scene-3d.test.js', '```',
      ].join('\n'), steps: [
        { label: 'Read project', status: 'done' },
        { label: 'Build', status: 'failed' },
        { label: 'Review', status: 'running' },
      ] },
    ] },
    CONTROL_STOP: {}, CONTROL_RESUME: {},
  };
  window.commands = [];
  window.modelChanges = [];
  window.featureChanges = [];
  data.DELIVERABLE_PREVIEW_BUNDLE = { entryPath: 'index.html', bundledHtml: '<input id="progress">' };
  window.agentIdeaBridge = { onRuntimeEvent: receive => {
    window.pushActivity = (seq, toolInputAt) => receive({
      kind:'RUNTIME_EVENT', seq, projectId:'game', reason:'TOOL_ARGUMENT_ACTIVITY',
      snapshot:{sessionId:data.PROJECT_REOPEN.sessions[0].sessionId,toolInputAt},
    });
    window.pushPreview = seq => {
      const messages = structuredClone(data.PROJECT_REOPEN.messages);
      messages[1].uiWidgets = [{ kind: 'deliverable-preview', id: 'game-card', title: 'Game', entryPath: 'index.html' }];
      receive({ kind: 'RUNTIME_EVENT', seq, projectId: 'game', snapshot: {
        messages, deliverableVerifications: [{ id: 'other', entryPath: 'other.html', overallStatus: 'PASS' }],
      } });
    };
  }, sendCommand: async ({ type, attachments, apiKey, model, role, modelId, roleModels, enabledFeatures }) => {
    window.commands.push(type);
    if (type === 'GET_PROVIDER_STATUS' || type === 'GET_MODEL_CATALOG') return { ok: true, data: status() };
    if (type === 'INSPECTOR_CHAT_SEND') {
      window.inspectorModel = modelId;
      return { ok: true, data: { meta: { modelId, cacheHitRatePct: 0 } } };
    }
    const match = /^(SET|CLEAR|TEST)_(OPENAI|ANTHROPIC|XAI)_(API_KEY|CONNECTION)$/.exec(type);
    if (match) {
      const provider = match[2].toLowerCase();
      const expected = provider === 'xai' ? 'xai-fixture' : 'fixture-' + provider;
      if (model || (match[1] === 'SET' && apiKey !== expected)) return { ok: false, error: apiKey };
      if (match[1] === 'TEST') return { ok: providers[provider] };
      providers[provider] = match[1] === 'SET';
      return { ok: true, data: status() };
    }
    if (enabledFeatures) {
      if (window.rejectNextFeature) {
        window.rejectNextFeature = false;
        return { ok: false, error: 'DENIED' };
      }
      window.featureChanges.push([type, enabledFeatures]);
      return { ok: true, data: {} };
    }
    if (type === 'SET_SESSION_MODEL' || type === 'SET_ROLE_MODEL' || roleModels) {
      window.modelChanges.push([type, role ?? null, modelId ?? roleModels]);
      return { ok: true };
    }
    if (type === 'CHAT_SEND') {
      window.chatFiles = attachments.map(a => [a.name, a.mimeType, a.dataUrl.split(',')[0]]);
      return { ok: false, error: 'INVALID_GLB_CONTAINER' };
    }
    return { ok: Object.hasOwn(data, type), data: data[type] };
  } };
}

async function checkMediaPermissions(page, locale) {
  await page.locator('.settings-nav-item').nth(4).click();
  const feature = name => page.locator('[data-feature="builtin:xai_' + name + '_generation"]');
  const options = page.locator('[data-feature^="builtin:xai_"] select');
  const values = () => options.evaluateAll(nodes => nodes.map(node => node.value));
  assert.deepEqual(await page.evaluate(() => window.featureChanges), []);
  assert.deepEqual(await values(), ['disallow', 'disallow', 'disallow']);
  for (const name of ['image', 'voice', 'video']) {
    const text = await feature(name).innerText();
    assert.match(text, locale === 'ko' ? /유료 외부 API/ : /Paid external API/);
    assert.match(text, locale === 'ko' ? /비용이 발생/ : /incur charges/);
  }
  assert.match(await feature('voice').innerText(), /TTS/);
  await page.evaluate(() => { window.rejectNextFeature = true; });
  await feature('video').locator('select').selectOption('allow');
  assert.match(await feature('video').locator('[role=status]').innerText(), locale === 'ko' ? /확인하지 못/ : /Could not confirm/);
  assert.deepEqual(await values(), ['disallow', 'disallow', 'disallow']);
  await feature('voice').locator('select').selectOption('allow');
  assert.deepEqual(await values(), ['disallow', 'allow', 'disallow']);
  await page.locator('.scope-pill').last().click();
  assert.deepEqual(await values(), ['', '', '']);
  assert.match(await feature('voice').locator('option:checked').innerText(), locale === 'ko' ? /허용/ : /Allow/);
  await feature('image').locator('select').selectOption('allow');
  await feature('video').locator('select').selectOption('allow');
  await feature('voice').locator('select').selectOption('disallow');
  assert.deepEqual(await values(), ['allow', 'disallow', 'allow']);
  await feature('video').locator('select').selectOption('');
  assert.deepEqual(await values(), ['allow', 'disallow', '']);
  assert.deepEqual(await page.evaluate(() => window.featureChanges), [
    ['SET_APP_SETTINGS', { 'builtin:xai_voice_generation': true }],
    ['SET_PROJECT_SETTINGS', { 'builtin:xai_image_generation': true }],
    ['SET_PROJECT_SETTINGS', { 'builtin:xai_video_generation': true }],
    ['SET_PROJECT_SETTINGS', { 'builtin:xai_voice_generation': false }],
    ['SET_PROJECT_SETTINGS', { 'builtin:xai_video_generation': null }],
  ]);
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('.settings-content,.feature-row,.feature-info')]
    .filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className)), []);
  await page.locator('.scope-pill').first().click();
  assert.deepEqual(await values(), ['disallow', 'allow', 'disallow']);
}

async function checkProviders(page, locale) {
  const form = provider => page.locator('[data-provider="' + provider + '"]');
  const action = (provider, name) => form(provider).locator('[data-action="' + name + '"]');
  const save = async (provider, key = provider === 'xai' ? 'xai-fixture' : 'fixture-' + provider) => {
    const input = form(provider).locator('input[type=password]');
    await input.fill(key);
    await input.press('Enter');
    await form(provider).locator('[role=status]').waitFor();
    assert.equal(await input.inputValue(), '');
    assert(!(await page.locator('body').innerText()).includes(key));
  };
  await page.locator('.sidebar-footer > button').click();
  const defaultModel = page.locator('#default-model');
  assert.equal(await defaultModel.inputValue(), 'gpt-fixture');
  assert(await action('anthropic', 'test').isDisabled());
  assert(await action('openai', 'test').isEnabled());
  assert.match(await page.getByTestId('image-provider').innerText(), /OpenAI/);
  assert.match(await page.getByTestId('image-provider').innerText(), /xAI/);
  assert(await action('xai', 'test').isDisabled());
  assert.match(await page.locator('#key-xai').getAttribute('placeholder'), /^xai-/);
  await save('anthropic', 'rejected-input');
  assert(await action('anthropic', 'test').isDisabled());
  await save('anthropic');
  assert.equal(await defaultModel.inputValue(), 'gpt-fixture');
  assert.equal(await page.locator('.provider-form .pill-ok').count(), 2);
  for (const provider of ['openai', 'anthropic']) {
    await action(provider, 'test').click();
    assert.match(await form(provider).locator('[role=status]').innerText(), locale === 'ko' ? /성공/ : /successful/);
    await action(provider, 'clear').click();
    assert(await action(provider, 'test').isDisabled());
    assert(await action(provider === 'openai' ? 'anthropic' : 'openai', 'test').isEnabled());
    const remainingModel = provider === 'openai' ? 'claude-fixture' : 'gpt-fixture';
    assert.equal(await defaultModel.inputValue(), remainingModel);
    await page.locator('.settings-nav-item').nth(1).click();
    assert.equal(await page.locator('#role-model-conversation').inputValue(), remainingModel);
    await page.locator('.settings-nav-item').first().click();
    await save(provider);
  }
  await save('xai', 'rejected-input');
  assert(await action('xai', 'test').isDisabled());
  await save('xai');
  assert.equal(await page.locator('.provider-form .pill-ok').count(), 3);
  await action('xai', 'test').click();
  assert.match(await form('xai').locator('[role=status]').innerText(), locale === 'ko' ? /성공/ : /successful/);
  await action('xai', 'clear').click();
  assert(await action('xai', 'test').isDisabled());
  assert.equal(await page.locator('.provider-form .pill-ok').count(), 2);
  assert.equal(await defaultModel.locator('option[value=grok-fixture]').count(), 0);
  await save('xai');
  await action('openai', 'clear').click();
  await action('anthropic', 'clear').click();
  assert.equal(await defaultModel.inputValue(), 'grok-fixture');
  assert.match(await defaultModel.locator('option:checked').innerText(), /xAI/);
  await save('openai');
  await save('anthropic');
  assert.equal(await defaultModel.inputValue(), 'gpt-fixture');
  const clipped = await page.evaluate(() => [...document.querySelectorAll(
    '.settings-content,.settings-card,.provider-form,.provider-form .input-row'
  )].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className));
  assert.deepEqual(clipped, []);
  await checkMediaPermissions(page, locale);
  await page.locator('.settings-nav-item').nth(1).click();
  const roles = page.locator('.role-grid select');
  assert.equal(await roles.first().inputValue(), 'gpt-fixture');
  await roles.nth(2).selectOption('claude-fixture');
  assert.match(await roles.nth(2).locator('option:checked').innerText(), /Anthropic/);
  await roles.nth(3).selectOption('grok-fixture');
  assert.match(await roles.nth(3).locator('option:checked').innerText(), /xAI/);
  await page.locator('.scope-pill').last().click();
  await roles.nth(3).selectOption('claude-fixture');
  await roles.nth(2).selectOption('grok-fixture');
  await page.locator('.settings-modal-header > button').click();
  await page.locator('.observer-controls select').first().selectOption('claude-fixture');
  assert.match(await page.locator('.session-card-sub').first().innerText(), /Anthropic.*claude-fixture/);
  await page.locator('.observer-controls select').first().selectOption('grok-fixture');
  assert.match(await page.locator('.session-card-sub').first().innerText(), /xAI.*grok-fixture/);
  assert.deepEqual(await page.evaluate(() => window.modelChanges), [
    ['SET_ROLE_MODEL', 'executor', 'claude-fixture'],
    ['SET_ROLE_MODEL', 'reviewer', 'grok-fixture'],
    ['SET_PROJECT_SETTINGS', null, { reviewer: 'claude-fixture' }],
    ['SET_PROJECT_SETTINGS', null, { executor: 'grok-fixture' }],
    ['SET_SESSION_MODEL', null, 'claude-fixture'],
    ['SET_SESSION_MODEL', null, 'grok-fixture'],
  ]);
  await page.locator('.add-tab').click();
  await page.locator('#tab-picker button').nth(5).click();
  const inspectorModel = page.locator('.inspector-model select');
  await inspectorModel.selectOption('claude-fixture');
  await page.locator('.inspector-chat-rail button').first().click();
  assert.equal(await inspectorModel.inputValue(), 'claude-fixture', 'A refresh must not override an explicit choice');
  const input = page.locator('.insp-composer textarea');
  await input.fill('검토');
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  assert.equal(await input.inputValue(), '검토');
  await input.press('Enter');
  assert.equal(await page.evaluate(() => window.inspectorModel), 'claude-fixture');
  const inspectorOverflow = await page.evaluate(() => [...document.querySelectorAll(
    '.inspector-chat-pane,.inspector-chat-main,.insp-header,.inspector-model,.insp-composer'
  )].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => [el.className, el.scrollWidth, el.clientWidth]));
  assert.deepEqual(inspectorOverflow, []);
}

function measure() {
  const targets = [
    'html', '.orch-sidebar', '.orch-header', '.orch-menubar', '.orch-inspector',
    '.chat-stream', '.composer-card', '.composer-toolbar', '.assistant-block',
    '.advanced-deck-tabs', '.watch-pane', '.watch-progress-strip', '.kpi-mini-grid', '.watch-stages', '.graphs-grid',
    '.tool-input-activity',
  ];
  const overflow = [...document.querySelectorAll(targets.join(','))]
    .filter(e => e.scrollWidth > e.clientWidth + 1)
    .map(e => [e.className || e.tagName, e.scrollWidth - e.clientWidth]);
  function luminance(color) {
    const rgb = color.match(/\d+/g).slice(0, 3).map(Number).map(v => v / 255)
      .map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  }
  const code = getComputedStyle(document.querySelector('.md-pre code'));
  const bg = luminance(getComputedStyle(document.querySelector('.md-pre')).backgroundColor);
  const fg = luminance(code.color);
  return { overflow, contrast: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05),
    codeSize: parseFloat(code.fontSize), chat: document.querySelector('.chat-stream').clientHeight };
}

async function check(browser, [width, height, locale, darkMode]) {
  const page = await browser.newPage({ viewport: { width, height }, reducedMotion: 'reduce' });
  const errors = [], assets = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = path.resolve(dist, '.' + url.pathname);
    if (url.origin !== origin || !file.startsWith(dist + path.sep) || !fs.existsSync(file)) return route.abort();
    assets.push(path.basename(file));
    return route.fulfill({ path: file });
  });
  await page.addInitScript(mockBridge, { locale, darkMode });
  await page.goto(origin + '/index.html');
  await page.locator('.assistant-block').waitFor();
  assert(!assets.some(file => file.startsWith('ActiveWatch')));
  assert.equal(await page.locator('.orch-shell.dark').count(), Number(darkMode));
  assert.equal(await page.locator('.tab-label').first().textContent(), locale === 'ko' ? '채팅' : 'Chat');
  const capture = async mode => {
    const result = await page.evaluate(measure);
    console.log(width, mode, result);
    assert.deepEqual(result.overflow, []);
    assert(result.contrast >= 4.5 && result.codeSize >= 13 && result.chat > 0);
    if (process.env.UI_SCREENSHOTS) {
      fs.mkdirSync(process.env.UI_SCREENSHOTS, { recursive: true });
      await page.screenshot({ path: path.join(process.env.UI_SCREENSHOTS, width + '-' + mode + '.png') });
    }
  };
  await page.evaluate(() => window.pushActivity(1, Date.UTC(2027,0,1,12,34,56)));
  const activity = page.locator('.tool-input-activity');
  await activity.waitFor();
  assert.match(await activity.innerText(), locale === 'ko' ? /도구 입력 마지막 수신/ : /Tool input last received/);
  assert.equal(await page.locator('.last-ev-line').innerText(), 'attachments.import_model');
  const usage = page.getByTestId('inspector-token-usage');
  await usage.waitFor({ state: 'visible' });
  assert.match(await usage.innerText(), locale === 'ko' ? /WORK 예산 원장/ : /WORK budget ledger/);
  assert.deepEqual((await usage.locator('strong').allTextContents()).slice(1), ['1,123,456', '945,621', '47,953']);
  assert(await usage.evaluate(el => [...el.querySelectorAll('.token-card,.token-row,.token-scope')]
    .every(row => row.scrollWidth <= row.clientWidth + 1)));
  await capture('deep');
  await page.evaluate(() => window.pushActivity(2, null));
  await activity.waitFor({state:'detached'});
  const stream = page.locator('.chat-stream');
  const toggle = page.locator('.steps-toggle');
  assert((await toggle.innerText()).includes(locale === 'ko' ? '1개 실패' : '1 failed'));
  assert(await stream.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight < 2));
  await toggle.click();
  assert.equal(await page.locator('.step-row .pill-danger').count(), 1);
  assert.equal(await page.locator('.step-row .pill-ok').count(), 1);
  assert.equal(await page.locator('.step-row .pill-warn').count(), 1);
  await toggle.click();
  if (await stream.evaluate(el => el.scrollHeight - el.clientHeight > 64)) {
    await stream.evaluate(el => { el.scrollTop = 0; });
    await page.locator('.jump-latest').click();
    assert(await stream.evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight < 2));
  }
  const picker = page.locator('.add-tab');
  await picker.press('Enter');
  await page.locator('#tab-picker').waitFor();
  await page.keyboard.press('Escape');
  await page.locator('#tab-picker').waitFor({ state: 'hidden' });
  const draft = page.locator('.composer-textarea');
  await draft.fill('한글');
  await draft.dispatchEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true });
  assert.equal(await draft.inputValue(), '한글');
  assert(!await page.evaluate(() => window.commands.includes('CHAT_SEND')));
  const files = page.locator('.attach-button input');
  assert((await files.getAttribute('accept')).includes('.glb'));
  await files.setInputFiles([
    { name: '테스트'.repeat(20)+'.glb', mimeType: 'application/octet-stream', buffer: Buffer.from('broken') },
    { name: 'portrait.png', mimeType: 'image/png', buffer: Buffer.from('reference') },
  ]);
  await page.locator('.composer-chips .pill').nth(1).waitFor();
  assert.match(await page.locator('.file-status').innerText(), /OpenAI/);
  assert.deepEqual((await page.evaluate(measure)).overflow, []);
  await draft.press('Enter');
  await page.getByText('Error: INVALID_GLB_CONTAINER').waitFor();
  assert.equal(await draft.inputValue(), '한글');
  assert.equal(await page.locator('.composer-chips .pill').count(), 2);
  assert.deepEqual(await page.evaluate(() => window.chatFiles), [
    ['테스트'.repeat(20)+'.glb', 'model/gltf-binary', 'data:model/gltf-binary;base64'],
    ['portrait.png', 'image/png', 'data:image/png;base64'],
  ]);
  await page.locator('.composer-chips .chip-close').first().click();
  await page.locator('.composer-chips .chip-close').first().click();
  await page.locator('.btn-stop').click();
  assert(await draft.isDisabled());
  await page.locator('.menu-group .btn-primary').click();
  await page.waitForSelector('.composer-textarea:enabled');
  assert.deepEqual(await page.evaluate(() => window.commands.filter(c => c.startsWith('CONTROL_'))),
    ['CONTROL_STOP', 'CONTROL_RESUME']);
  await draft.fill('');
  await page.locator('.sidebar-switch').click();
  assert(!await page.locator('#projects').isVisible());
  await page.locator('.sidebar-switch').click();
  await page.locator('.mdi-tabs .tab-label').nth(3).click();
  await page.locator('.session-card').first().click();
  await page.locator('.timeline-summary').waitFor();
  const clipped = await page.evaluate(() => [...document.querySelectorAll(
    '.observer-layout,.observer-list-pane,.session-cards,.session-card,.observer-detail-header,.observer-controls,.observer-detail-pane,.timeline-item,.timeline-summary,.live-session-card'
  )].filter(el => el.scrollWidth > el.clientWidth + 1).map(el => [el.className,el.scrollWidth,el.clientWidth]));
  console.log(width, 'observer overflow', clipped);
  assert.deepEqual(clipped, []);
  await checkProviders(page, locale);
  await page.locator('.mdi-tabs .tab-label').first().click();
  await page.locator('[data-view-mode=advanced]').click();
  await page.locator('.three-viewport canvas').waitFor();
  await page.locator('.chart-box canvas').nth(1).waitFor();
  assert.equal(await page.locator('.mini-stat').count(), 5);
  await capture('advanced');
  await page.locator('[data-view-mode=simple]').click();
  await page.locator('.simple-workspace').waitFor();
  await capture('simple');
  await page.evaluate(() => window.pushPreview(3));
  const card = page.locator('[data-widget-id="game-card"]');
  const progress = card.frameLocator('iframe').locator('#progress');
  await progress.fill('41');
  await page.evaluate(async () => {
    for (let i = 4; i <= 7; i++) {
      window.pushPreview(i);
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
  });
  const loads = () => page.evaluate(() => window.commands.filter(c => c === 'DELIVERABLE_PREVIEW_BUNDLE').length);
  assert.equal(await loads(), 1, 'Unrelated snapshots must keep the running game');
  assert.equal(await progress.inputValue(), '41');
  assert.equal(await card.locator('.pill-ok').count(), 0, 'Unrelated entry must not contribute a verdict');
  await card.locator('.widget-header-actions button').first().click();
  assert.equal(await loads(), 2);
  assert.equal(await progress.inputValue(), '');
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  await checkKeyStorage();
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER_CHANNEL || undefined });
  try {
    for (const params of cases) await check(browser, params);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
