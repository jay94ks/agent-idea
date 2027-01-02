// Built renderer over an isolated origin with a mocked bridge. No engine or provider calls.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const dist = path.resolve(process.env.UI_DIST_DIR || path.resolve(__dirname, '../../apps/desktop/dist'));
const origin = 'https://renderer.test';
const html = 'black-hole.html';
const project = 'godot/project.godot';

function mock({ locale, darkMode, html, project }) {
  const snapshot = { sessions: [], messages: [{
    id: 'report', role: 'assistant', text: 'Report',
    uiWidgets: [
      { kind: 'deliverable-preview', id: 'select-project', title: 'Select a project', entryPath: html,
        actions: [{ label: 'Choose native project', actionType: 'verify-deliverable' }] },
      { kind: 'deliverable-preview', id: 'report-preview', title: 'Report', entryPath: html,
        actions: [{ label: 'Check Godot source', actionType: 'verify-deliverable', entryPath: project }] },
    ],
  }] };
  const verifications = [];
  window.calls = [];
  window.agentIdeaBridge = {
    onRuntimeEvent() {},
    async sendCommand(req) {
      window.calls.push(structuredClone(req));
      if (req.type === 'DELIVERABLE_VERIFY') {
        const native = req.entryPath === project;
        const result = {
          id: String(verifications.length), entryPath: req.entryPath,
          profile: native ? 'desktop-gui' : 'web', overallStatus: native ? 'WARN' : 'PASS',
          staticChecks: {
            entryExists: true, missingAssets: [], syntaxErrors: [], inlinedAssetsCount: 0,
            godot: native ? { projectPath: project, mainScenePath: 'godot/main.tscn', sourceStatus: 'FOUND', runtime: 'NOT_RUN' } : undefined,
          },
        };
        verifications.push(result);
        return { ok: true, data: result };
      }
      const data = {
        GET_APP_SETTINGS: { locale, darkMode, workspaceViewMode: 'advanced', inspectorOpen: true, activeProjectId: 'a' },
        GET_PROVIDER_STATUS: { configured: false, providerMode: 'ScriptedTestProvider' },
        PROJECT_LIST: [{ projectId: 'a', name: 'Mixed', source: { kind: 'LOCAL_FOLDER', canonicalIdentity: '/project' } }],
        PROJECT_REOPEN: snapshot, STATUS_SNAPSHOT: snapshot, SET_APP_SETTINGS: {},
        DELIVERABLE_LIST: {
          entries: [html], primaryProfile: 'desktop-gui', suggestedEntry: html, suggestedVerificationEntry: project,
          suggestedTestCommand: 'node unrelated.js', suggestedBuildCommand: 'npm run build',
          targets: [{ kind: 'build-manifest', path: project, language: 'godot' }], verifications,
        },
        DELIVERABLE_PREVIEW_BUNDLE: { entryPath: html, bundledHtml: '<article>Report</article>' },
      };
      return { ok: Object.hasOwn(data, req.type), data: structuredClone(data[req.type]) };
    },
  };
}

async function check(browser, width, locale, darkMode) {
  const page = await browser.newPage({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(7000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    const file = path.resolve(dist, '.' + url.pathname);
    return url.origin === origin && file.startsWith(dist + path.sep) && fs.existsSync(file)
      ? route.fulfill({ path: file }) : route.abort();
  });
  await page.addInitScript(mock, { locale, darkMode, html, project });
  await page.goto(origin + '/index.html');
  await page.locator('[data-advanced-tab=preview]').click();
  const pane = page.locator('.deliverable-preview-pane');
  const preview = pane.getByTestId('preview-target');
  const verify = pane.getByTestId('verify-target');
  const run = pane.getByTestId('run-target-verification');
  const evidence = pane.getByTestId('godot-evidence');
  await verify.waitFor();
  assert.equal(await preview.inputValue(), html);
  assert.equal(await verify.inputValue(), project);
  await run.click();
  await evidence.waitFor();
  assert.match(await evidence.innerText(), /godot\/main\.tscn/);
  assert.match(await evidence.innerText(), locale === 'ko' ? /미실행/ : /Not run/);
  await verify.selectOption(html);
  assert.equal(await evidence.count(), 0);
  await run.click();
  await pane.locator('.verify-card-header .pill').filter({ hasText: 'PASS' }).waitFor();
  // A browser PASS must not label the Godot action or the ambiguous action.
  assert.deepEqual(await page.getByTestId('widget-verification').allTextContents(), ['Godot · WARN']);
  await page.getByRole('button', { name: 'Check Godot source' }).click();
  await page.waitForFunction(() => window.calls.filter(req => req.type === 'DELIVERABLE_VERIFY').length === 3);
  await evidence.waitFor();
  assert.equal(await verify.inputValue(), project);
  assert.equal(await preview.inputValue(), html);
  const calls = await page.evaluate(() => window.calls);
  const checks = calls.filter(c => c.type === 'DELIVERABLE_VERIFY');
  assert.deepEqual(checks.map(c => c.entryPath), [project, html, project]);
  assert.deepEqual(checks.map(c => c.captureScreenshot), [false, true, false]);
  assert.deepEqual(checks.slice(0, 2).map(c => c.profile), ['desktop-gui', 'web']);
  assert.ok(!checks[0].assertions && !checks[0].testCommand && !checks[0].buildCommand);
  assert.ok(!calls.some(c => c.type === 'DELIVERABLE_PREVIEW_BUNDLE' && c.entryPath === project));
  const overflow = await pane.evaluate(el => [el, ...el.querySelectorAll(
    '.preview-toolbar,.preview-content-grid,.preview-verify-col,.verify-card,.target-note,.verify-picker',
  )].filter(n => n.scrollWidth > n.clientWidth + 1).map(n => n.className));
  assert.deepEqual(overflow, []);
  assert.deepEqual(errors, []);
  if (process.env.UI_SCREENSHOTS) {
    fs.mkdirSync(process.env.UI_SCREENSHOTS, { recursive: true });
    await page.screenshot({ path: path.join(process.env.UI_SCREENSHOTS, ['godot', width, locale, darkMode].join('-') + '.png') });
  }
  console.log(width, locale, darkMode ? 'dark' : 'light', 'PASS · native source, browser preview, explicit selection and widget');
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.UI_BROWSER_CHANNEL || undefined });
  try {
    for (const width of [1024, 1440]) for (const locale of ['ko', 'en']) for (const dark of [true, false]) {
      await check(browser, width, locale, dark);
    }
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
