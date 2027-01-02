<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';
import MarkdownContent from './MarkdownContent.vue';

const store = useRuntimeStore();
const { t } = useI18n();

const viewport = ref<'desktop' | 'tablet' | 'mobile'>('desktop');
const reloadKey = ref(0);
const buildCmdDraft = ref('');
const testCmdDraft = ref('');
const selectedEntry = ref('');
const loadingTargets = ref(true);

const discovery = computed(() => store.deliverableDiscovery);
const entries = computed(() => discovery.value?.entries ?? []);
const otherTargets = computed(() =>
  (discovery.value?.targets ?? []).filter((tgt) => tgt.kind !== 'web-entry'),
);
const primaryProfile = computed(() => discovery.value?.primaryProfile ?? 'docs-assets');
const detectedProfiles = computed(() => discovery.value?.detectedProfiles ?? []);
const environment = computed(() => discovery.value?.environment ?? null);
const activeToolchains = computed(() => {
  const tc = environment.value?.toolchains ?? {};
  return Object.entries(tc)
    .filter(([, ok]) => ok)
    .map(([name]) => name);
});

const isHtmlSelected = computed(() => /\.html?$/i.test(selectedEntry.value));
const godotEntries = computed(() => otherTargets.value.filter(target => target.language === 'godot').map(t => t.path));
const hasGodot = computed(() => godotEntries.value.length > 0);
const verificationTargets = computed(() =>
  [...new Set([...godotEntries.value, ...entries.value, ...otherTargets.value.map(t => t.path)])],
);
const selectedVerification = computed({
  get() {
    const choice = store.verificationTarget;
    if (choice && choice.projectId === store.activeProjectId && verificationTargets.value.includes(choice.path)) return choice.path;
    return discovery.value?.suggestedVerificationEntry || '';
  },
  set(path: string) {
    if (store.activeProjectId) store.verificationTarget = { projectId: store.activeProjectId, path };
  },
});
const target = computed(() => hasGodot.value ? selectedVerification.value : selectedEntry.value);
const checksGodot = computed(() => godotEntries.value.includes(target.value));
const targetProfile = computed(() => {
  if (!hasGodot.value || !target.value) return primaryProfile.value;
  if (checksGodot.value) return 'desktop-gui';
  return /\.html?$/i.test(target.value) ? 'web' : 'docs-assets';
});
const verifications = computed(() =>
  [...(store.currentProject?.deliverableVerifications ?? [])].reverse(),
);
const activeVerification = computed(() => hasGodot.value
  ? verifications.value.find(v => v.entryPath === target.value && v.profile === targetProfile.value &&
    (!checksGodot.value || v.staticChecks.godot)) ?? null
  : verifications.value[0] ?? null);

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

async function loadSelectedTarget() {
  if (!selectedEntry.value) {
    store.previewHtml = '';
    store.previewAsset = null;
    return;
  }
  if (/\.html?$/i.test(selectedEntry.value)) {
    await store.loadDeliverablePreview(selectedEntry.value);
  } else {
    await store.loadDeliverableAssetPreview(selectedEntry.value);
  }
}

async function selectTargetFromOverview(path: string) {
  selectedEntry.value = path;
  await loadSelectedTarget();
}

async function initPane() {
  if (!store.currentProject) return;
  const projectId = store.activeProjectId;
  loadingTargets.value = true;
  const data = await store.refreshDeliverables();
  if (store.activeProjectId !== projectId) return;
  loadingTargets.value = false;
  if (!data) return;
  selectedEntry.value = store.previewEntryPath || data.suggestedEntry || data.suggestedVerificationEntry || '';
  if (!hasGodot.value && !testCmdDraft.value) {
    testCmdDraft.value = store.deliverableDiscovery?.suggestedTestCommand ?? '';
  }
  if (!hasGodot.value && !buildCmdDraft.value) {
    buildCmdDraft.value = store.deliverableDiscovery?.suggestedBuildCommand ?? '';
  }
  await loadSelectedTarget();
}

async function onReload() {
  reloadKey.value += 1;
  store.previewConsoleLogs = [];
  if (selectedEntry.value) {
    await loadSelectedTarget();
  } else {
    await initPane();
  }
}

function guessArtifactFormat(relPath: string): string | undefined {
  const low = relPath.toLowerCase();
  if (low.endsWith('.json') || low.endsWith('.ipynb')) return 'json';
  if (low.endsWith('.svg')) return 'svg';
  if (low.endsWith('.xml')) return 'xml';
  if (low.endsWith('.md') || low.endsWith('.markdown')) return 'markdown';
  if (low.endsWith('.png')) return 'png';
  if (low.endsWith('.jpg') || low.endsWith('.jpeg')) return 'jpeg';
  if (low.endsWith('.webp')) return 'webp';
  if (low.endsWith('.gif')) return 'gif';
  if (low.endsWith('.pdf')) return 'pdf';
  if (low.endsWith('.wasm')) return 'wasm';
  if (low.endsWith('.elf')) return 'elf';
  if (low.endsWith('.glb')) return 'glb';
  return undefined;
}

async function onVerify() {
  const path = target.value;
  if (loadingTargets.value || (hasGodot.value && !verificationTargets.value.includes(path))) return;
  const isHtml = /\.html?$/i.test(path);
  const format = guessArtifactFormat(path);
  const artifactChecks =
    !isHtml && !checksGodot.value && path
      ? [
          {
            label: path,
            path,
            expectExists: true,
            ...(format ? { expectFormat: format } : {}),
            ...(format === 'markdown' ? { checkRelativeLinks: true } : {}),
          },
        ]
      : undefined;

  await store.verifyDeliverable({
    profile: targetProfile.value,
    entryPath: path || undefined,
    buildCommand: buildCmdDraft.value.trim() || undefined,
    testCommand: testCmdDraft.value.trim() || undefined,
    runTests: !hasGodot.value || Boolean(testCmdDraft.value.trim()),
    captureScreenshot: isHtml,
    assertions: isHtml
      ? [
          { label: 'DOM rendered', selector: 'body', expectExists: true },
          { label: 'Interactive/Canvas present', selector: 'button, canvas, svg, main, #app, #board', expectExists: true },
        ]
      : undefined,
    artifactChecks,
  });
}

function sendSummaryToChat() {
  const v = activeVerification.value;
  if (!v) return;
  const godot = v.staticChecks.godot;
  const lines = [
    `### Verification Report — ${v.overallStatus} (${v.profile ?? 'auto'})`,
    '',
    `- **Target:** \`${v.entryPath ?? 'workspace'}\``,
    v.staticChecks.inlinedAssetsCount > 0 ? `- **Inlined assets:** ${v.staticChecks.inlinedAssetsCount}` : '',
    v.staticChecks.checkedFilesCount !== undefined ? `- **Files scanned:** ${v.staticChecks.checkedFilesCount}` : '',
    godot ? '- **Godot source** ' + godot.sourceStatus + ' · ' + (godot.mainScenePath ?? godot.projectPath) : '',
    godot ? '- **Godot runtime** NOT_RUN' : '',
    v.staticChecks.incompleteReason ? '- ' + v.staticChecks.incompleteReason : '',
    v.staticChecks.missingAssets.length ? `- **Missing assets:** ${v.staticChecks.missingAssets.join(', ')}` : godot ? '' : '- **Assets:** OK',
    v.staticChecks.syntaxErrors.length
      ? `- **Syntax errors:** ${v.staticChecks.syntaxErrors.map((e) => `${e.file}: ${e.message}`).join('; ')}`
      : godot ? '' : '- **Syntax:** OK',
    v.staticChecks.brokenLinks && v.staticChecks.brokenLinks.length
      ? `- **Broken links:** ${v.staticChecks.brokenLinks.map((b) => `${b.file} → ${b.target}`).join('; ')}`
      : '',
    v.buildRun ? `- **Build** (\`${v.buildRun.command}\`): **${v.buildRun.status}**` : '',
    v.lintRun ? `- **Lint** (\`${v.lintRun.command}\`): **${v.lintRun.status}**` : '',
    v.testRun ? `- **Tests** (\`${v.testRun.command}\`): **${v.testRun.status}**` : '',
    v.artifactResults?.length
      ? `- **Artifact checks:** ${v.artifactResults.filter((a) => a.status === 'PASS').length}/${v.artifactResults.length} PASS`
      : '',
    v.cliResults?.length
      ? `- **CLI checks:** ${v.cliResults.filter((c) => c.status === 'PASS').length}/${v.cliResults.length} PASS`
      : '',
    v.serviceResult
      ? `- **HTTP service:** **${v.serviceResult.status}** (${v.serviceResult.requestResults.filter((r) => r.passed).length}/${v.serviceResult.requestResults.length} OK)`
      : '',
    v.emulatorResult ? `- **QEMU (${v.emulatorResult.arch}):** **${v.emulatorResult.status}**` : '',
    v.browserRun
      ? `- **Browser verify:** **${v.browserRun.status}** (consoleErrors=${v.browserRun.consoleErrors.length}, pageErrors=${v.browserRun.pageErrors.length})`
      : '',
  ].filter(Boolean);
  store.discussInMainChat(lines.join('\n'));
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
    selectedEntry.value = '';
    store.previewEntryPath = '';
    store.previewHtml = '';
    store.previewAsset = null;
    store.deliverableDiscovery = null;
    buildCmdDraft.value = '';
    testCmdDraft.value = '';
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
        <span class="pill pill-accent" data-testid="verification-profile-pill">
          {{ t('preview.profileLabel') }}: {{ targetProfile }}
        </span>
        <span v-if="hasGodot" class="target-label">{{ t('preview.viewTarget') }}</span>
        <select v-model="selectedEntry" class="preview-select" :aria-label="t('preview.viewTarget')"
          data-testid="preview-target" @change="onReload">
          <option value="">{{ t('preview.overviewOption') }}</option>
          <optgroup v-if="entries.length > 0" :label="t('preview.groupWeb')">
            <option v-for="ent in entries" :key="ent" :value="ent">{{ ent }}</option>
          </optgroup>
          <optgroup v-if="otherTargets.length > 0" :label="t('preview.groupTargets')">
            <option v-for="tgt in otherTargets" :key="`${tgt.kind}:${tgt.path}`" :value="tgt.path">
              [{{ tgt.kind }}] {{ tgt.path }}
            </option>
          </optgroup>
        </select>
        <input
          v-model="buildCmdDraft"
          type="text"
          class="preview-cmd-input preview-cmd-sm"
          :placeholder="t('preview.buildCmdPlaceholder')"
        />
        <input
          v-model="testCmdDraft"
          type="text"
          class="preview-cmd-input"
          :placeholder="t('preview.testCmdPlaceholder')"
        />
      </div>

      <div class="preview-toolbar-right">
        <div v-if="isHtmlSelected" class="vp-group">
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
        <label v-if="hasGodot" class="target-label verify-picker">
          {{ t('preview.checkTarget') }}
          <select v-model="selectedVerification" data-testid="verify-target" class="preview-select"
            @change="buildCmdDraft = ''; testCmdDraft = ''">
            <option disabled value="">{{ t('preview.chooseTarget') }}</option>
            <option v-for="path in verificationTargets" :key="path" :value="path">{{ path }}</option>
          </select>
        </label>
        <button
          type="button"
          class="btn-primary btn-xs"
          data-testid="run-target-verification"
          :disabled="loadingTargets || store.verifyingDeliverable || (hasGodot && !verificationTargets.includes(target))"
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
        <!-- HTML Sandboxed Iframe -->
        <template v-if="isHtmlSelected && store.previewHtml">
          <div class="preview-frame-well">
            <iframe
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
        </template>

        <!-- Non-HTML Asset Preview -->
        <div v-else-if="store.previewAsset" class="asset-viewer">
          <div class="asset-meta">
            <strong>{{ store.previewAsset.path }}</strong>
            <span class="pill pill-muted">{{ store.previewAsset.detectedFormat ?? store.previewAsset.kind }}</span>
            <span class="pill pill-muted">{{ store.previewAsset.byteLength }} B</span>
            <span v-if="store.previewAsset.dimensions" class="pill pill-muted">
              {{ store.previewAsset.dimensions.width }}×{{ store.previewAsset.dimensions.height }}
            </span>
          </div>
          <div v-if="store.previewAsset.kind === 'image' && store.previewAsset.dataUrl" class="asset-image-well">
            <img :src="store.previewAsset.dataUrl" :alt="store.previewAsset.path" class="asset-image" />
          </div>
          <div v-else-if="store.previewAsset.kind === 'markdown'" class="asset-md-well">
            <MarkdownContent :source="store.previewAsset.text ?? ''" />
          </div>
          <pre v-else class="asset-code-well">{{ store.previewAsset.text ?? '' }}</pre>
        </div>

        <!-- Project Overview & Toolchain Dashboard -->
        <div v-else class="overview-dashboard">
          <p class="overview-hint">{{ t('preview.overviewHint') }}</p>

          <div class="overview-card">
            <div class="verify-section-title">{{ t('preview.profileLabel') }}</div>
            <div class="chip-row">
              <span
                v-for="prof in detectedProfiles"
                :key="prof"
                :class="['pill', prof === primaryProfile ? 'pill-ok' : 'pill-muted']"
              >
                {{ prof }}
              </span>
            </div>
            <div v-if="discovery?.recommendedChecks?.length" class="verify-section-title" style="margin-top:8px">
              {{ t('preview.recommendedTitle') }}
            </div>
            <div v-if="discovery?.recommendedChecks?.length" class="chip-row">
              <span v-for="rc in discovery.recommendedChecks" :key="rc" class="chip">{{ rc }}</span>
            </div>
          </div>

          <div v-if="environment" class="overview-card">
            <div class="verify-section-title">{{ t('preview.toolchainsTitle') }}</div>
            <div class="chip-row">
              <span class="pill pill-muted">sandbox: {{ environment.sandboxBackend }}</span>
              <span v-if="environment.allowNetwork !== undefined" class="pill pill-muted">
                network: {{ environment.allowNetwork ? 'open' : 'offline' }}
              </span>
              <span v-if="environment.browserVerifyAvailable" class="pill pill-ok">chromium</span>
              <span v-for="arch in environment.qemuArchitectures" :key="arch" class="pill pill-ok">
                qemu:{{ arch }}
              </span>
              <span v-for="tc in activeToolchains" :key="tc" class="chip">{{ tc }}</span>
            </div>
          </div>

          <div class="overview-card">
            <div class="verify-section-title">
              {{ t('preview.targetsTitle', { count: discovery?.targets?.length ?? 0 }) }}
            </div>
            <div v-if="!discovery?.targets?.length" class="console-empty">{{ t('preview.noEntryHint') }}</div>
            <button
              v-for="tgt in (discovery?.targets ?? []).slice(0, 30)"
              :key="`${tgt.kind}-${tgt.path}`"
              type="button"
              class="target-row"
              @click="selectTargetFromOverview(tgt.path)"
            >
              <span class="pill pill-muted">{{ tgt.kind }}</span>
              <span class="target-path">{{ tgt.path }}</span>
            </button>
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

          <div v-if="checksGodot" class="target-note">{{ t('preview.godotScope') }}</div>
          <div v-if="!activeVerification && !checksGodot" class="console-empty">
            {{ t('preview.noVerificationYet') }}
          </div>

          <template v-if="activeVerification">
            <strong v-if="activeVerification.entryPath" class="target-path">{{ activeVerification.entryPath }}</strong>
            <div v-if="activeVerification.profile" class="verify-kv">
              <span>{{ t('preview.profileLabel') }}</span>
              <span class="pill pill-muted">{{ activeVerification.profile }}</span>
            </div>

            <div v-if="activeVerification.staticChecks.godot" class="verify-section target-note" data-testid="godot-evidence">
              <strong>{{ t('preview.source.' + activeVerification.staticChecks.godot.sourceStatus) }}</strong>
              <span v-if="activeVerification.staticChecks.godot.mainScenePath">
                {{ t('preview.scene') }} · {{ activeVerification.staticChecks.godot.mainScenePath }}
              </span>
              <span v-if="activeVerification.staticChecks.godot.reason">{{ activeVerification.staticChecks.godot.reason }}</span>
              <strong>{{ t('preview.nativeNotRun') }}</strong>
            </div>
            <div v-else class="verify-section">
              <div class="verify-section-title">{{ t('preview.staticChecks') }}</div>
              <div v-if="activeVerification.staticChecks.incompleteReason" class="target-note">
                {{ activeVerification.staticChecks.incompleteReason }}
              </div>
              <div v-if="activeVerification.staticChecks.inlinedAssetsCount > 0" class="verify-kv">
                <span>{{ t('preview.inlinedAssets') }}</span>
                <strong>{{ activeVerification.staticChecks.inlinedAssetsCount }}</strong>
              </div>
              <div v-if="activeVerification.staticChecks.checkedFilesCount !== undefined" class="verify-kv">
                <span>{{ t('preview.checkedFiles') }}</span>
                <strong>{{ activeVerification.staticChecks.checkedFilesCount }}</strong>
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
              <div v-if="activeVerification.staticChecks.brokenLinks !== undefined" class="verify-kv">
                <span>{{ t('preview.brokenLinks') }}</span>
                <strong :class="activeVerification.staticChecks.brokenLinks.length ? 'text-fail' : ''">
                  {{ activeVerification.staticChecks.brokenLinks.length }}
                </strong>
              </div>
              <div
                v-for="(se, i) in activeVerification.staticChecks.syntaxErrors"
                :key="i"
                class="console-line console-err"
              >
                {{ se.file }}: {{ se.message }}
              </div>
              <div
                v-for="(bl, i) in activeVerification.staticChecks.brokenLinks ?? []"
                :key="`bl-${i}`"
                class="console-line console-err"
              >
                {{ bl.file }} → {{ bl.target }}
              </div>
            </div>

            <div v-if="activeVerification.buildRun" class="verify-section">
              <div class="verify-section-title">
                {{ t('preview.buildRunTitle') }} · {{ activeVerification.buildRun.status }}
              </div>
              <code class="verify-cmd">{{ activeVerification.buildRun.command }}</code>
              <pre v-if="activeVerification.buildRun.stdout" class="verify-pre">{{ activeVerification.buildRun.stdout }}</pre>
              <pre v-if="activeVerification.buildRun.stderr" class="verify-pre verify-pre-err">{{ activeVerification.buildRun.stderr }}</pre>
            </div>

            <div v-if="activeVerification.lintRun" class="verify-section">
              <div class="verify-section-title">
                {{ t('preview.lintRunTitle') }} · {{ activeVerification.lintRun.status }}
              </div>
              <code class="verify-cmd">{{ activeVerification.lintRun.command }}</code>
              <pre v-if="activeVerification.lintRun.stdout" class="verify-pre">{{ activeVerification.lintRun.stdout }}</pre>
              <pre v-if="activeVerification.lintRun.stderr" class="verify-pre verify-pre-err">{{ activeVerification.lintRun.stderr }}</pre>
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

            <div v-if="activeVerification.artifactResults?.length" class="verify-section">
              <div class="verify-section-title">
                {{ t('preview.artifactChecksTitle', { count: activeVerification.artifactResults.length }) }}
              </div>
              <div v-for="(ar, i) in activeVerification.artifactResults" :key="`art-${i}`" class="sub-result">
                <div class="verify-kv">
                  <strong>{{ ar.label }}</strong>
                  <span :class="ar.status === 'PASS' ? 'text-ok' : 'text-fail'">{{ ar.status }}</span>
                </div>
                <div v-for="(sr, j) in ar.assertionResults" :key="j" :class="['console-line', sr.passed ? 'console-ok' : 'console-err']">
                  {{ sr.passed ? '✓' : '✕' }} {{ sr.label }} — {{ sr.detail }}
                </div>
              </div>
            </div>

            <div v-if="activeVerification.cliResults?.length" class="verify-section">
              <div class="verify-section-title">
                {{ t('preview.cliChecksTitle', { count: activeVerification.cliResults.length }) }}
              </div>
              <div v-for="(cr, i) in activeVerification.cliResults" :key="`cli-${i}`" class="sub-result">
                <div class="verify-kv">
                  <strong>{{ cr.label }}</strong>
                  <span :class="cr.status === 'PASS' ? 'text-ok' : cr.status === 'FAIL' ? 'text-fail' : ''">{{ cr.status }}</span>
                </div>
                <code class="verify-cmd">{{ cr.command }}</code>
                <div v-for="(sr, j) in cr.assertionResults" :key="j" :class="['console-line', sr.passed ? 'console-ok' : 'console-err']">
                  {{ sr.passed ? '✓' : '✕' }} {{ sr.label }} — {{ sr.detail }}
                </div>
              </div>
            </div>

            <div v-if="activeVerification.serviceResult" class="verify-section">
              <div class="verify-section-title">
                {{ t('preview.serviceCheckTitle') }} · {{ activeVerification.serviceResult.status }}
              </div>
              <code class="verify-cmd">{{ activeVerification.serviceResult.startCommand }}</code>
              <div
                v-for="(rr, i) in activeVerification.serviceResult.requestResults"
                :key="`svc-${i}`"
                :class="['console-line', rr.passed ? 'console-ok' : 'console-err']"
              >
                {{ rr.passed ? '✓' : '✕' }} {{ rr.method }} {{ rr.path }} — {{ rr.detail }}
              </div>
            </div>

            <div v-if="activeVerification.emulatorResult" class="verify-section">
              <div class="verify-section-title">
                {{ t('preview.emulatorRunTitle') }} · {{ activeVerification.emulatorResult.status }}
              </div>
              <div class="verify-stats">
                <span>{{ activeVerification.emulatorResult.arch }}</span>
                <span v-if="activeVerification.emulatorResult.accel">{{ activeVerification.emulatorResult.accel }}</span>
              </div>
              <div v-if="activeVerification.emulatorResult.reason" class="console-empty">
                {{ activeVerification.emulatorResult.reason }}
              </div>
              <pre v-if="activeVerification.emulatorResult.serialOutput" class="verify-pre">{{ activeVerification.emulatorResult.serialOutput }}</pre>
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
            <span>{{ v.entryPath || v.profile || 'workspace' }}</span>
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
.deliverable-preview-pane { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; background: var(--paper); container: preview / inline-size; }
.preview-toolbar { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 12px; background: var(--surface); border-bottom: 1px solid var(--border); }
.preview-toolbar-left, .preview-toolbar-right { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0; max-width: 100%; }
.target-label { font-size: 12px; color: var(--ink); font-weight: 600; }
.verify-picker { display: flex; align-items: center; gap: 6px; min-width: 0; max-width: 100%; white-space: nowrap; }
.target-note { font-size: 13px; line-height: 1.5; color: var(--ink); overflow-wrap: anywhere; }
.verify-card { overflow-wrap: anywhere; }
.preview-heading { font-size: 13px; color: var(--ink); }
.pill-accent { background: var(--accent-soft); color: var(--accent); border: 1px solid var(--accent); }
.preview-select, .preview-cmd-input { padding: 4px 8px; font-size: 12px; border: 1px solid var(--border); border-radius: 6px; background: var(--surface-alt); color: var(--ink); max-width: 100%; min-width: 0; }
.preview-select { max-width: min(100%, 310px); text-overflow: ellipsis; }
.preview-cmd-input { min-width: 155px; }
.preview-cmd-sm { min-width: 125px; }
.vp-group { display: inline-flex; gap: 2px; }
.vp-active { border-color: var(--accent) !important; color: var(--accent) !important; background: var(--accent-soft) !important; }
.preview-content-grid { flex: 1; display: flex; min-height: 0; min-width: 0; gap: 1px; background: var(--border); overflow: hidden; }
.preview-stage-col { flex: 1.4; min-width: 280px; min-height: 0; display: flex; flex-direction: column; background: var(--paper); overflow: auto; }
.preview-frame-well { flex: 1; min-height: 200px; display: flex; justify-content: center; align-items: stretch; padding: 10px; overflow: auto; background: var(--surface-alt); }
.preview-iframe { height: 100%; min-height: 360px; border: 1px solid var(--border); border-radius: 8px; background: #fff; }
.asset-viewer { padding: 12px; display: flex; flex-direction: column; gap: 10px; min-height: 0; flex: 1; overflow: auto; }
.asset-meta { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; }
.asset-image-well { display: flex; justify-content: center; align-items: center; padding: 16px; background: var(--surface-alt); border: 1px solid var(--border); border-radius: 10px; }
.asset-image { max-width: 100%; max-height: 460px; object-fit: contain; }
.asset-md-well { padding: 14px; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow: auto; }
.asset-code-well { margin: 0; padding: 12px; background: #141513; color: #e9ede6; border-radius: 8px; font-size: 12px; overflow: auto; flex: 1; }
.overview-dashboard { padding: 14px; display: flex; flex-direction: column; gap: 10px; overflow-y: auto; }
.overview-hint { margin: 0; font-size: 12px; color: var(--ink-muted); }
.overview-card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
.chip-row { display: flex; flex-wrap: wrap; gap: 6px; }
.chip { font-size: 11px; padding: 2px 7px; border-radius: 999px; background: var(--surface-alt); border: 1px solid var(--border); color: var(--ink-muted); font-family: monospace; }
.target-row { display: flex; align-items: center; gap: 8px; padding: 4px 6px; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--ink); cursor: pointer; text-align: left; }
.target-row:hover { background: var(--surface-alt); border-color: var(--border); }
.target-path { font-size: 12px; font-family: monospace; word-break: break-all; }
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
.verify-kv { display: flex; justify-content: space-between; font-size: 12px; align-items: center; gap: 6px; }
.verify-stats { display: flex; flex-wrap: wrap; gap: 8px; font-size: 11px; color: var(--ink-muted); }
.verify-cmd { font-size: 11px; background: var(--surface-alt); padding: 2px 6px; border-radius: 4px; }
.verify-pre { margin: 0; font-size: 11px; background: #141513; color: #e9ede6; padding: 6px; border-radius: 6px; max-height: 110px; overflow: auto; white-space: pre-wrap; }
.verify-pre-err { color: #fca5a5; }
.verify-screenshot { width: 100%; border-radius: 6px; border: 1px solid var(--border); }
.verify-path { font-size: 10px; color: var(--ink-subtle); }
.verify-history-row { display: flex; justify-content: space-between; align-items: center; font-size: 11px; }
.sub-result { display: flex; flex-direction: column; gap: 3px; }
.text-fail { color: #b91c1c; }
.text-ok { color: #15803d; }
@container preview (max-width: 580px) {
  .preview-toolbar { max-height: 46%; overflow-y: auto; }
  .preview-content-grid { flex-direction: column; overflow: auto; }
  .preview-verify-col { order: -1; flex: none; min-width: 0; max-width: none; overflow: visible; }
  .preview-stage-col { flex: 1 0 340px; min-width: 0; }
  .preview-cmd-input { flex: 1 1 140px; min-width: 0; }
  .verify-kv, .verify-history-row { flex-wrap: wrap; }
}
</style>
