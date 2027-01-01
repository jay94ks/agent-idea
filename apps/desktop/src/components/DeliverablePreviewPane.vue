<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';

const store = useRuntimeStore();
const { t } = useI18n();

const viewport = ref<'desktop' | 'tablet' | 'mobile'>('desktop');
const reloadKey = ref(0);
const testCmdDraft = ref('');
const selectedEntry = ref('');

const entries = computed(() => store.deliverableDiscovery?.entries ?? []);
const verifications = computed(() =>
  [...(store.currentProject?.deliverableVerifications ?? [])].reverse(),
);
const activeVerification = computed(() => verifications.value[0] ?? null);

const iframeWidthStyle = computed(() => {
  if (viewport.value === 'mobile') return '390px';
  if (viewport.value === 'tablet') return '768px';
  return '100%';
});

function onPreviewMessage(ev: MessageEvent) {
  const data = ev.data as { __agentPreviewLog?: boolean; level?: string; message?: string } | null;
  if (!data || data.__agentPreviewLog !== true) return;
  store.pushPreviewConsoleLog(
    data.level === 'error' ? 'error' : 'warn',
    String(data.message ?? ''),
  );
}

async function initPane() {
  if (!store.currentProject) return;
  await store.refreshDeliverables();
  selectedEntry.value = store.previewEntryPath || store.deliverableDiscovery?.suggestedEntry || '';
  if (!testCmdDraft.value) {
    testCmdDraft.value = store.deliverableDiscovery?.suggestedTestCommand ?? '';
  }
  if (selectedEntry.value) {
    await store.loadDeliverablePreview(selectedEntry.value);
  }
}

async function onReload() {
  reloadKey.value += 1;
  store.previewConsoleLogs = [];
  if (selectedEntry.value) {
    await store.loadDeliverablePreview(selectedEntry.value);
  } else {
    await initPane();
  }
}

async function onVerify() {
  await store.verifyDeliverable({
    entryPath: selectedEntry.value || undefined,
    testCommand: testCmdDraft.value.trim() || undefined,
    runTests: true,
    captureScreenshot: true,
    assertions: [
      { label: 'DOM rendered', selector: 'body', expectExists: true },
      { label: 'Interactive/Canvas present', selector: 'button, canvas, svg, main, #app, #board', expectExists: true },
    ],
  });
}

function sendSummaryToChat() {
  const v = activeVerification.value;
  if (!v) return;
  const summary = [
    `Verification Report (${v.overallStatus}) for ${v.entryPath ?? 'deliverable'}:`,
    v.staticChecks.missingAssets.length ? `- Missing assets: ${v.staticChecks.missingAssets.join(', ')}` : '- Assets: OK',
    v.staticChecks.syntaxErrors.length
      ? `- JS syntax errors: ${v.staticChecks.syntaxErrors.map((e) => `${e.file}: ${e.message}`).join('; ')}`
      : '- JS syntax: OK',
    v.testRun ? `- Tests (${v.testRun.command}): ${v.testRun.status}` : '',
    v.browserRun
      ? `- Browser verify: ${v.browserRun.status} (consoleErrors=${v.browserRun.consoleErrors.length}, pageErrors=${v.browserRun.pageErrors.length})`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
  store.discussInMainChat(summary);
}

onMounted(() => {
  window.addEventListener('message', onPreviewMessage);
  void initPane();
});

onBeforeUnmount(() => {
  window.removeEventListener('message', onPreviewMessage);
});

watch(
  () => store.activeProjectId,
  () => {
    void initPane();
  },
);

watch(
  () => store.previewEntryPath,
  (val) => {
    if (val && val !== selectedEntry.value) {
      selectedEntry.value = val;
    }
  },
);
</script>

<template>
  <div class="deliverable-preview-pane">
    <header class="preview-toolbar">
      <div class="preview-toolbar-left">
        <strong class="preview-heading">{{ t('preview.title') }}</strong>
        <select v-model="selectedEntry" class="preview-select" @change="onReload">
          <option v-if="entries.length === 0" value="">{{ t('preview.noEntry') }}</option>
          <option v-for="ent in entries" :key="ent" :value="ent">{{ ent }}</option>
        </select>
        <input
          v-model="testCmdDraft"
          type="text"
          class="preview-cmd-input"
          :placeholder="t('preview.testCmdPlaceholder')"
        />
      </div>

      <div class="preview-toolbar-right">
        <div class="vp-group">
          <button
            type="button"
            :class="['btn-xs', { 'vp-active': viewport === 'desktop' }]"
            @click="viewport = 'desktop'"
          >
            {{ t('preview.desktop') }}
          </button>
          <button
            type="button"
            :class="['btn-xs', { 'vp-active': viewport === 'tablet' }]"
            @click="viewport = 'tablet'"
          >
            {{ t('preview.tablet') }}
          </button>
          <button
            type="button"
            :class="['btn-xs', { 'vp-active': viewport === 'mobile' }]"
            @click="viewport = 'mobile'"
          >
            {{ t('preview.mobile') }}
          </button>
        </div>
        <button type="button" class="btn-xs" @click="onReload">{{ t('preview.reload') }}</button>
        <button
          type="button"
          class="btn-primary btn-xs"
          :disabled="store.verifyingDeliverable"
          @click="onVerify"
        >
          {{ store.verifyingDeliverable ? t('preview.verifying') : t('preview.verifyBtn') }}
        </button>
        <button
          v-if="activeVerification"
          type="button"
          class="btn-xs"
          @click="sendSummaryToChat"
        >
          {{ t('preview.sendToChat') }}
        </button>
      </div>
    </header>

    <div class="preview-content-grid">
      <section class="preview-stage-col">
        <div class="preview-frame-well">
          <div v-if="!store.previewHtml" class="preview-empty">
            {{ t('preview.noEntryHint') }}
          </div>
          <iframe
            v-else
            :key="reloadKey"
            class="preview-iframe"
            sandbox="allow-scripts"
            :srcdoc="store.previewHtml"
            :style="{ width: iframeWidthStyle }"
            :title="selectedEntry || 'Deliverable Preview'"
          />
        </div>

        <div class="preview-console">
          <div class="console-header">
            <span>{{ t('preview.consoleTitle', { count: store.previewConsoleLogs.length }) }}</span>
            <button type="button" class="btn-xs" @click="store.previewConsoleLogs = []">{{ t('preview.clearConsole') }}</button>
          </div>
          <div v-if="store.previewConsoleLogs.length === 0" class="console-empty">
            {{ t('preview.consoleEmpty') }}
          </div>
          <div
            v-for="(log, idx) in store.previewConsoleLogs"
            :key="idx"
            :class="['console-line', log.level === 'error' ? 'console-err' : 'console-warn']"
          >
            <strong>[{{ log.level.toUpperCase() }}]</strong> {{ log.message }}
          </div>
        </div>
      </section>

      <aside class="preview-verify-col">
        <div class="verify-card">
          <div class="verify-card-header">
            <strong>{{ t('preview.verificationTitle') }}</strong>
            <span
              v-if="activeVerification"
              :class="[
                'pill',
                activeVerification.overallStatus === 'PASS'
                  ? 'pill-ok'
                  : activeVerification.overallStatus === 'FAIL'
                    ? 'pill-danger'
                    : 'pill-muted',
              ]"
            >
              {{ activeVerification.overallStatus }}
            </span>
          </div>

          <div v-if="!activeVerification" class="console-empty">
            {{ t('preview.noVerificationYet') }}
          </div>

          <template v-else>
            <div class="verify-section">
              <div class="verify-section-title">{{ t('preview.staticChecks') }}</div>
              <div class="verify-kv">
                <span>{{ t('preview.inlinedAssets') }}</span>
                <strong>{{ activeVerification.staticChecks.inlinedAssetsCount }}</strong>
              </div>
              <div class="verify-kv">
                <span>{{ t('preview.missingAssets') }}</span>
                <strong :class="activeVerification.staticChecks.missingAssets.length ? 'text-fail' : ''">
                  {{ activeVerification.staticChecks.missingAssets.length }}
                </strong>
              </div>
              <div class="verify-kv">
                <span>{{ t('preview.syntaxErrors') }}</span>
                <strong :class="activeVerification.staticChecks.syntaxErrors.length ? 'text-fail' : ''">
                  {{ activeVerification.staticChecks.syntaxErrors.length }}
                </strong>
              </div>
              <div
                v-for="(se, i) in activeVerification.staticChecks.syntaxErrors"
                :key="i"
                class="console-line console-err"
              >
                {{ se.file }}: {{ se.message }}
              </div>
            </div>

            <div v-if="activeVerification.testRun" class="verify-section">
              <div class="verify-section-title">
                {{ t('preview.testRunTitle') }} · {{ activeVerification.testRun.status }}
              </div>
              <code class="verify-cmd">{{ activeVerification.testRun.command }}</code>
              <div v-if="activeVerification.testRun.reason" class="console-empty">
                {{ activeVerification.testRun.reason }}
              </div>
              <pre v-if="activeVerification.testRun.stdout" class="verify-pre">{{ activeVerification.testRun.stdout }}</pre>
              <pre v-if="activeVerification.testRun.stderr" class="verify-pre verify-pre-err">{{ activeVerification.testRun.stderr }}</pre>
            </div>

            <div v-if="activeVerification.browserRun" class="verify-section">
              <div class="verify-section-title">
                {{ t('preview.browserRunTitle') }} · {{ activeVerification.browserRun.status }}
              </div>
              <div v-if="activeVerification.browserRun.reason" class="console-empty">
                {{ activeVerification.browserRun.reason }}
              </div>
              <div v-else class="verify-stats">
                <span>DOM: {{ activeVerification.browserRun.visibleElements ?? 0 }}</span>
                <span>Canvas: {{ activeVerification.browserRun.canvasCount ?? 0 }}</span>
                <span>SVG: {{ activeVerification.browserRun.svgCount ?? 0 }}</span>
                <span>Errors: {{ activeVerification.browserRun.consoleErrors.length + activeVerification.browserRun.pageErrors.length }}</span>
              </div>
              <div
                v-for="(ar, i) in activeVerification.browserRun.assertionResults"
                :key="i"
                :class="['console-line', ar.passed ? 'console-ok' : 'console-err']"
              >
                {{ ar.passed ? '✓' : '✕' }} {{ ar.label }} — {{ ar.detail }}
              </div>
              <div
                v-for="(ce, i) in [...activeVerification.browserRun.consoleErrors, ...activeVerification.browserRun.pageErrors]"
                :key="`ce-${i}`"
                class="console-line console-err"
              >
                {{ ce }}
              </div>
            </div>

            <div v-if="activeVerification.screenshotDataUrl" class="verify-section">
              <div class="verify-section-title">{{ t('preview.screenshotTitle') }}</div>
              <img
                :src="activeVerification.screenshotDataUrl"
                class="verify-screenshot"
                :alt="activeVerification.entryPath || 'Verification screenshot'"
              />
              <span v-if="activeVerification.screenshotPath" class="verify-path">
                {{ activeVerification.screenshotPath }}
              </span>
            </div>
          </template>
        </div>

        <div v-if="verifications.length > 1" class="verify-card">
          <div class="verify-section-title">{{ t('preview.historyTitle', { count: verifications.length }) }}</div>
          <div v-for="v in verifications.slice(0, 6)" :key="v.id" class="verify-history-row">
            <span>{{ v.entryPath || 'workspace' }}</span>
            <span
              :class="[
                'pill',
                v.overallStatus === 'PASS' ? 'pill-ok' : v.overallStatus === 'FAIL' ? 'pill-danger' : 'pill-muted',
              ]"
            >
              {{ v.overallStatus }}
            </span>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.deliverable-preview-pane { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--paper); }
.preview-toolbar { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 12px; background: var(--surface); border-bottom: 1px solid var(--border); }
.preview-toolbar-left, .preview-toolbar-right { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.preview-heading { font-size: 13px; color: var(--ink); }
.preview-select, .preview-cmd-input { padding: 4px 8px; font-size: 12px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface-alt); color: var(--ink); }
.preview-cmd-input { min-width: 170px; }
.vp-group { display: inline-flex; gap: 2px; }
.vp-active { border-color: var(--accent) !important; color: var(--accent) !important; background: var(--accent-soft) !important; }
.preview-content-grid { flex: 1; display: flex; min-height: 0; min-width: 0; gap: 1px; background: var(--border); overflow: hidden; }
.preview-stage-col { flex: 1.4; min-width: 280px; min-height: 0; display: flex; flex-direction: column; background: var(--paper); }
.preview-frame-well { flex: 1; min-height: 200px; display: flex; justify-content: center; align-items: stretch; padding: 10px; overflow: auto; background: var(--surface-alt); }
.preview-iframe { height: 100%; min-height: 360px; border: 1px solid var(--border); border-radius: 8px; background: #fff; }
.preview-empty { align-self: center; font-size: 12px; color: var(--ink-muted); padding: 24px; text-align: center; }
.preview-console { max-height: 140px; overflow-y: auto; background: var(--surface); border-top: 1px solid var(--border); padding: 6px 10px; }
.console-header { display: flex; justify-content: space-between; align-items: center; font-size: 11px; font-weight: 600; color: var(--ink-muted); margin-bottom: 4px; }
.console-empty { font-size: 11px; color: var(--ink-subtle); }
.console-line { font-size: 11px; font-family: monospace; padding: 2px 4px; border-radius: 4px; }
.console-err { color: #b91c1c; background: rgba(239, 68, 68, 0.08); }
.console-warn { color: #b45309; background: rgba(245, 158, 11, 0.08); }
.console-ok { color: #15803d; background: rgba(34, 197, 94, 0.08); }
.preview-verify-col { flex: 0.9; min-width: 260px; max-width: 420px; overflow-y: auto; background: var(--paper); padding: 10px; display: flex; flex-direction: column; gap: 10px; }
.verify-card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 10px; display: flex; flex-direction: column; gap: 8px; }
.verify-card-header { display: flex; justify-content: space-between; align-items: center; font-size: 12px; }
.verify-section { border-top: 1px solid var(--border); padding-top: 8px; display: flex; flex-direction: column; gap: 4px; }
.verify-section-title { font-size: 11px; font-weight: 600; color: var(--ink-muted); }
.verify-kv { display: flex; justify-content: space-between; font-size: 12px; }
.verify-stats { display: flex; flex-wrap: wrap; gap: 8px; font-size: 11px; color: var(--ink-muted); }
.verify-cmd { font-size: 11px; background: var(--surface-alt); padding: 2px 6px; border-radius: 4px; }
.verify-pre { margin: 0; font-size: 11px; background: #141513; color: #e9ede6; padding: 6px; border-radius: 6px; max-height: 110px; overflow: auto; white-space: pre-wrap; }
.verify-pre-err { color: #fca5a5; }
.verify-screenshot { width: 100%; border-radius: 6px; border: 1px solid var(--border); }
.verify-path { font-size: 10px; color: var(--ink-subtle); }
.verify-history-row { display: flex; justify-content: space-between; align-items: center; font-size: 11px; }
.text-fail { color: #b91c1c; }
</style>
