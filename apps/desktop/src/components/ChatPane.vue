<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { type ChatAttachment, type ChatItem, type InteractiveUiWidget, useRuntimeStore } from '../stores/runtime';
import { extractInlineWidgets, isDecisionKind } from '../utils/interactive-widgets';
import DecisionCard from './DecisionCard.vue';
import InteractiveWidgetCard from './InteractiveWidgetCard.vue';
import MarkdownContent from './MarkdownContent.vue';

const props = defineProps<{
  compact?: boolean;
}>();

const store = useRuntimeStore();
const { t } = useI18n();
const checklistOpen = ref(false);
const pendingAttachments = ref<ChatAttachment[]>([]);
const expandedMessageSteps = ref<Record<string, boolean>>({});
const showSlashMenu = ref(false);
const stream = ref<HTMLElement>();
const readingHistory = ref(false);

function trackPosition() {
  const el = stream.value;
  readingHistory.value = !!el && el.scrollHeight - el.scrollTop - el.clientHeight > 64;
}
function goToLatest() {
  if (stream.value) stream.value.scrollTop = stream.value.scrollHeight;
  readingHistory.value = false;
}
onMounted(goToLatest);
watch(() => store.currentProject?.projectId, goToLatest, { flush: 'post' });
watch(() => store.currentProject?.messages.at(-1)?.id, () => {
  if (!readingHistory.value || store.currentProject?.messages.at(-1)?.role === 'user') goToLatest();
}, { flush: 'post' });

function stepSummary(steps: NonNullable<ChatItem['steps']>) {
  const failed = steps.filter(step => step.status === 'failed').length;
  const running = steps.filter(step => step.status === 'running').length;
  const parts = [t('chat.stepsCompleted', { count: steps.length - failed - running })];
  if (failed) parts.push(t('chat.stepsFailed', { count: failed }));
  if (running) parts.push(t('chat.stepsRunning', { count: running }));
  return parts.join(' · ');
}

const slashCommands = computed(() => [
  { cmd: '/plan ', desc: t('chat.slashPlanDesc') },
  { cmd: '/status ', desc: t('chat.slashStatusDesc') },
  { cmd: '/review ', desc: t('chat.slashReviewDesc') },
]);

function insertSlashCommand(cmd: string) {
  if (!store.currentProject) return;
  store.currentProject.composerDraft = cmd + store.currentProject.composerDraft;
  showSlashMenu.value = false;
}

function getParsedMessage(m: ChatItem): { cleanText: string; widgets: InteractiveUiWidget[] } {
  const { cleanText, inlineWidgets } = extractInlineWidgets(m.text, m.id);
  const issued = (m.uiWidgets ?? []).filter(w => m.role === 'assistant' || !isDecisionKind(w.kind));
  const widgets = [...inlineWidgets.filter(w => !issued.some(record => record.id === w.id)), ...issued];
  return {
    // A recovered request may use the card title as its fallback chat text.
    cleanText: issued.some(w => isDecisionKind(w.kind) && w.title === cleanText.trim()) ? '' : cleanText,
    widgets,
  };
}

const chatRows = computed(() => (store.currentProject?.messages ?? []).map(m => ({
  m, parsed: m.role === 'user' ? undefined : getParsedMessage(m),
})));
const pendingCards = computed(() => (store.currentProject?.messages ?? [])
  .flatMap(m => m.role === 'assistant' ? m.uiWidgets ?? [] : [])
  .filter(w => isDecisionKind(w.kind) && !w.stale && !w.response));
function showPending() {
  const next = pendingCards.value[0];
  if (!next) return;
  const card = stream.value?.querySelector<HTMLElement>('[data-decision-id="' + CSS.escape(next.id) + '"]');
  card?.scrollIntoView({ block: 'start' });
  card?.focus({ preventScroll: true });
}

const loadingFiles = ref(false);
const fileError = ref(false);
let selection = 0;
watch(() => store.currentProject?.projectId, () => {
  selection++;
  pendingAttachments.value = [];
  loadingFiles.value = fileError.value = false;
}, { flush: 'sync' });

async function onFilesSelected(e: Event) {
  const input = e.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  input.value = '';
  if (!files.length || loadingFiles.value || store.sendingChat) return;
  const id = ++selection;
  const total = pendingAttachments.value.reduce((n, a) => n + a.sizeBytes, 0) + files.reduce((n, f) => n + f.size, 0);
  fileError.value = files.length + pendingAttachments.value.length > 8 || total > 16 * 1024 * 1024 || files.some(f => !f.size);
  if (fileError.value) return;
  loadingFiles.value = true;
  try {
    const batch = await Promise.all(files.map(file => new Promise<ChatAttachment>((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = reader.onabort = () => reject(new Error('FILE_READ_FAILED'));
      const mimeType = /\.glb$/i.test(file.name) ? 'model/gltf-binary'
        : file.type || (/\.(md|txt)$/i.test(file.name) ? 'text/plain' : 'application/octet-stream');
      reader.onload = () => typeof reader.result === 'string'
        ? resolve({ name: file.name, mimeType, sizeBytes: file.size, dataUrl: reader.result }) : reject();
      reader.readAsDataURL(file.slice(0, file.size, mimeType));
    })));
    if (id === selection) pendingAttachments.value.push(...batch);
  } catch {
    if (id === selection) fileError.value = true;
  } finally {
    if (id === selection) loadingFiles.value = false;
  }
}

async function submit() {
  if (loadingFiles.value || store.sendingChat) return;
  const id = selection;
  if (await store.sendPrompt(store.currentProject?.composerDraft ?? '', pendingAttachments.value) && id === selection) {
    pendingAttachments.value = [];
    fileError.value = false;
  }
}

function onComposerKeydown(e: KeyboardEvent) {
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    void submit();
  }
}
</script>

<template>
  <div v-if="store.currentProject" class="chat-shell">
    <section
      v-if="!props.compact && (store.currentProject.checklists.length > 0 || store.currentProject.milestones.length > 0)"
      class="checklist-bar"
    >
      <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap;">
        <button @click="checklistOpen = !checklistOpen" :aria-expanded="checklistOpen" class="checklist-toggle">
          {{ t('chat.pipelineSummary', { done: store.currentProject.checklists.filter((c) => c.state === 'DONE').length, total: store.currentProject.checklists.length, milestones: store.currentProject.milestones.length }) }}
          {{ store.pipelineRunning ? t('chat.running') : '' }} {{ checklistOpen ? '▾' : '▸' }}
        </button>
        <div style="display: flex; gap: 6px;">
          <button class="btn-xs" @click="store.openMdiTab('watch', t('tabs.watch'))">{{ t('chat.activeWatchBtn') }}</button>
          <button class="btn-xs" @click="store.openMdiTab('pipeline', t('tabs.pipeline'))">{{ t('chat.openPipelineBtn') }}</button>
        </div>
      </div>
      <div v-if="checklistOpen" class="checklist-chips">
        <button
          v-for="c in store.currentProject.checklists"
          :key="c.id"
          type="button"
          class="pill pill-info"
          style="cursor: pointer; border: 1px solid transparent;"
          :title="t('detail.openDetailTooltip')"
          @click="store.openChecklistDetail(c.id)"
        >
          {{ c.subject }} · {{ c.state }} (g{{ c.generation }})
          <span v-if="c.pendingDecisionIds?.length"> · {{ t('decision.pending') }}</span>
          <span v-if="c.rejectedDecisionIds?.length"> · {{ t('decision.onHold') }}</span>
        </button>
        <button
          v-for="m in store.currentProject.milestones"
          :key="m.id"
          type="button"
          class="pill pill-muted"
          style="cursor: pointer; border: 1px solid transparent;"
          :title="t('detail.openDetailTooltip')"
          @click="store.openMilestoneDetail(m.id)"
        >
          {{ m.title || m.id }} · {{ m.state }}
          <span v-if="m.pendingDecisionIds?.length"> · {{ t('decision.pending') }}</span>
          <span v-if="m.rejectedDecisionIds?.length"> · {{ t('decision.onHold') }}</span>
        </button>
      </div>
    </section>

    <button v-if="pendingCards.length" type="button" class="pending-decisions" @click="showPending">
      <span aria-live="polite">{{ t('decision.count', { count: pendingCards.length }) }}</span>
      <span>{{ t('decision.view') }} ↗</span>
    </button>
    <section ref="stream" class="chat-stream" @scroll.passive="trackPosition">
      <div class="chat-column">
        <div
          v-for="{ m, parsed } in chatRows"
          :key="m.id"
          :class="['conv-row', m.role === 'user' ? 'conv-user' : 'conv-assistant']"
        >
          <template v-if="m.role === 'user'">
            <div class="user-bubble">
              <div class="msg-text">{{ m.text }}</div>
              <div v-if="m.attachments && m.attachments.length > 0" class="msg-attachments">
                <div v-for="(att, idx) in m.attachments" :key="idx" class="att-card">
                  <img v-if="att.mimeType.startsWith('image/') && att.dataUrl" :src="att.dataUrl" class="att-img" />
                  <span>📎 {{ att.name }} · {{ (att.sizeBytes / 1024).toFixed(1) }} KiB</span>
                  <code v-if="att.sha256" :title="att.sha256">{{ att.sha256.slice(0, 12) }}</code>
                </div>
              </div>
            </div>
          </template>

          <template v-else>
            <div class="assistant-block">
              <div class="assistant-header">
                <span class="brand-dot" style="width: 7px; height: 7px;"></span>
                <strong>{{ m.reportKind ? t('chat.reportLabel', { kind: m.reportKind }) : 'AgentIdea' }}</strong>
                <button v-if="m.role === 'report'" class="btn-xs" style="margin-left: auto;" @click="store.replyToReportId = m.id">
                  {{ t('chat.replyBtn') }}
                </button>
              </div>

              <div v-if="m.steps && m.steps.length > 0" class="steps-accordion">
                <button type="button" class="steps-toggle" :aria-expanded="!!expandedMessageSteps[m.id]" @click="expandedMessageSteps[m.id] = !expandedMessageSteps[m.id]">
                  <span>{{ expandedMessageSteps[m.id] ? '▾' : '▸' }}</span>
                  <span :class="{ 'has-failure': m.steps.some(st => st.status === 'failed') }">{{ stepSummary(m.steps) }}</span>
                </button>
                <div v-if="expandedMessageSteps[m.id]" class="steps-list">
                  <div v-for="(st, sIdx) in m.steps" :key="sIdx" class="step-row">
                    <span v-if="st.status === 'failed'" class="pill pill-danger">{{ t('chat.failedStep') }}</span>
                    <span v-else-if="st.status === 'running'" class="pill pill-warn">{{ t('chat.runningStep') }}</span>
                    <span v-else class="pill pill-ok">✓</span>
                    <span>{{ st.label }}</span>
                    <button
                      v-if="st.sessionId"
                      type="button"
                      class="btn-xs"
                      style="margin-left: auto;"
                      @click="store.openMdiTab('observer', `${t('tabs.observerShort')}: ${st.sessionId}`, { sessionId: st.sessionId })"
                    >
                      {{ t('chat.inspectSession', { sessionId: st.sessionId }) }}
                    </button>
                  </div>
                </div>
              </div>

              <MarkdownContent
                v-if="parsed?.cleanText"
                :content="parsed.cleanText"
              />

              <div v-if="parsed?.widgets.length" class="message-widgets">
                <template v-for="w in parsed.widgets" :key="w.id">
                  <DecisionCard v-if="isDecisionKind(w.kind)" :widget="w" />
                  <InteractiveWidgetCard v-else :widget="w" />
                </template>
              </div>

              <div v-if="m.artifactRefs && m.artifactRefs.length > 0" class="artifact-refs-bar">
                <span class="muted-text" style="font-size: 11px; font-weight: 600;">{{ t('chat.artifactsLabel') }}</span>
                <button
                  v-for="refPath in m.artifactRefs"
                  :key="refPath"
                  type="button"
                  class="btn-xs"
                  @click="store.openDocumentInPipeline(refPath)"
                >
                  📄 {{ refPath }}
                </button>
              </div>
            </div>
          </template>
        </div>
      </div>
    </section>

    <div class="composer-wrap">
      <button v-if="readingHistory" type="button" class="btn-xs jump-latest" @click="goToLatest">↓ {{ t('chat.latest') }}</button>
      <div v-if="store.currentProject.stopped" class="stopped-banner">
        <span>⚠ {{ t('chat.stoppedBanner', { epoch: store.currentProject.safetyEpoch }) }}</span>
        <button type="button" class="btn-primary btn-xs" @click="store.triggerResume()">
          {{ t('chat.resumeNow') }}
        </button>
      </div>
      <div class="composer-card">
        <div v-if="showSlashMenu" class="slash-popover">
          <button v-for="sc in slashCommands" :key="sc.cmd" type="button" class="slash-item" @click="insertSlashCommand(sc.cmd)">
            <code>{{ sc.cmd.trim() }}</code>
            <span class="muted-text">{{ sc.desc }}</span>
          </button>
        </div>

        <div v-if="store.replyToReportId || pendingAttachments.length > 0" class="composer-chips">
          <span v-if="store.replyToReportId" class="pill pill-info">
            {{ t('chat.replyingTo', { id: store.replyToReportId }) }}
            <button type="button" @click="store.replyToReportId = null" class="chip-close">×</button>
          </span>
          <span v-for="(att, idx) in pendingAttachments" :key="idx" class="pill pill-info">
            📎 {{ att.name }}
            <button type="button" :disabled="store.sendingChat" @click="pendingAttachments.splice(idx, 1)" class="chip-close">×</button>
          </span>
        </div>

        <small v-if="loadingFiles || fileError || pendingAttachments.length" role="status" class="file-status">{{ t(loadingFiles ? 'chat.filesLoading' : fileError ? 'chat.fileError' : 'chat.filePolicy') }}</small>
        <textarea
          v-model="store.currentProject.composerDraft"
          rows="2"
          :disabled="store.currentProject.stopped || store.sendingChat"
          @keydown="onComposerKeydown"
          :aria-label="t('chat.composerPlaceholder')"
          :placeholder="t('chat.composerPlaceholder')"
          class="composer-textarea"
        />

        <div class="composer-toolbar">
          <div class="composer-tools-left">
            <label class="tool-icon-btn attach-button" :title="t('chat.attachTitle')">
              {{ t('chat.attachBtn') }}
              <input type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif,.pdf,.txt,.md,.json,.glb,model/gltf-binary" :disabled="loadingFiles || store.sendingChat" @change="onFilesSelected" />
            </label>
            <button type="button" class="tool-icon-btn" @click="showSlashMenu = !showSlashMenu" :title="t('chat.commandsTitle')">
              {{ t('chat.commandsBtn') }}
            </button>
            <span class="model-label" :title="store.currentProject.settingsOverride.defaultModel ?? store.selectedModel">{{ store.currentProject.settingsOverride.defaultModel ?? store.selectedModel }}</span>
          </div>
          <div class="composer-tools-right">
            <button
              type="button"
              class="btn-primary btn-sm"
              :disabled="loadingFiles || store.currentProject.stopped || store.sendingChat || !!store.respondingToDecision"
              @click="submit()"
            >
              {{ store.sendingChat ? t('chat.thinking') : t('chat.sendBtn') }}
            </button>
          </div>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.chat-shell { flex: 1; display: flex; flex-direction: column; padding: 12px 16px 14px; min-width: 0; min-height: 0; }
.checklist-bar { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 9px 12px; margin-bottom: 10px; }
.checklist-toggle { background: none; border: none; font-weight: 600; font-size: 13px; cursor: pointer; padding: 0; color: var(--ink); }
.checklist-chips { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; max-height: 17vh; overflow-y: auto; }
.checklist-chips button { text-align: left; white-space: normal; overflow-wrap: anywhere; }
.pending-decisions { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 5px; padding: 8px 12px; color: var(--warn); border: 1px solid currentColor; border-radius: 9px;
  background: var(--warn-soft); font-size: 13px; font-weight: 600; cursor: pointer; margin-bottom: 6px; }
.chat-stream { flex: 1; overflow-y: auto; padding: 8px 4px 16px; }
.chat-column { max-width: 820px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
.conv-row { display: flex; flex-direction: column; }
.conv-user { align-items: flex-end; }
.user-bubble { max-width: 85%; background: var(--accent-soft); border: 1px solid rgba(0, 130, 101, 0.25); color: var(--ink); padding: 11px 15px; border-radius: 14px 14px 4px 14px; line-height: 1.65; font-size: 15px; overflow-wrap: anywhere; }
.msg-text { white-space: pre-wrap; }
.file-status { display: block; font-size: 12px; margin: 4px 0; }
.att-card, .composer-chips .pill { max-width: 100%; overflow-wrap: anywhere; white-space: normal; }
.msg-attachments { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 6px; }
.att-card { border: 1px solid var(--border); background: var(--surface); padding: 5px 8px; border-radius: 6px; font-size: 12px; }
.att-img { max-height: 80px; display: block; margin-bottom: 4px; border-radius: 4px; }
.assistant-block { width: 100%; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; }
.assistant-header { display: flex; align-items: center; gap: 8px; font-size: 14px; margin-bottom: 12px; color: var(--accent); }
.steps-accordion { background: var(--surface-alt); border: 1px solid var(--border); border-radius: 8px; padding: 6px 10px; margin-bottom: 10px; }
.steps-toggle { background: none; border: none; color: var(--ink-muted); font-size: 12px; font-weight: 500; cursor: pointer; display: flex; gap: 6px; align-items: center; padding: 2px 0; }
.steps-list { margin-top: 6px; display: flex; flex-direction: column; gap: 5px; border-top: 1px solid var(--border); padding-top: 6px; }
.has-failure { color: var(--danger); }
.step-row { display: flex; align-items: center; gap: 8px; font-size: 12px; flex-wrap: wrap; overflow-wrap: anywhere; }
.step-row button { white-space: normal; overflow-wrap: anywhere; max-width: 100%; }
.jump-latest { display: block; margin: 0 auto 6px; color: var(--ink); background: var(--surface); }
.artifact-refs-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; padding-top: 8px; border-top: 1px dashed var(--border); }
.composer-wrap { max-width: 820px; width: 100%; margin: 6px auto 0; position: relative; container-type: inline-size; }
.stopped-banner { display: flex; justify-content: space-between; align-items: center; gap: 10px; background: #fee2e2; color: #991b1b; border: 1px solid #f87171; border-radius: 10px; padding: 8px 12px; margin-bottom: 8px; font-size: 12px; font-weight: 600; }
.composer-card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 10px 12px; box-shadow: 0 4px 16px -4px rgba(20, 21, 19, 0.08); }
.composer-card:focus-within { border-color: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.composer-chips { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; max-height: 15vh; overflow-y: auto; }
.assistant-header, .steps-toggle, .stopped-banner { flex-wrap: wrap; max-width: 100%; }
.assistant-block, .att-card, .step-row > * { min-width: 0; }
.artifact-refs-bar button { max-width: 100%; text-align: left; }
.att-img { max-width: 100%; object-fit: contain; }
.chip-close { border: none; background: none; cursor: pointer; font-weight: 700; color: inherit; }
.composer-textarea { width: 100%; border: none; background: transparent; color: var(--ink); font-family: inherit; font-size: 15px; line-height: 1.6; resize: none; outline: none; box-sizing: border-box; }
.composer-toolbar { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--border); }
.composer-tools-left, .composer-tools-right { display: flex; gap: 6px; align-items: center; }
.tool-icon-btn { background: var(--surface-alt); color: var(--ink-muted); border: 1px solid var(--border); border-radius: 6px; padding: 6px 9px; font-size: 13px; cursor: pointer; line-height: 1.4; }
.tool-icon-btn:hover { border-color: var(--accent); color: var(--accent); }
.composer-tools-right { margin-left: auto; }
.composer-tools-left { min-width: 0; flex-wrap: wrap; }
.model-label { color: var(--ink-subtle); font-size: 12px; max-width: 14em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.attach-button { position: relative; overflow: hidden; }
.attach-button input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.attach-button:focus-within { outline: 2px solid var(--accent); }
.composer-chips .pill, .artifact-refs-bar button { white-space: normal; overflow-wrap: anywhere; }
@container (max-width: 430px) { .model-label { display: none; } }
.slash-popover { position: absolute; bottom: 100%; left: 0; margin-bottom: 6px; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 6px; width: 340px; box-shadow: 0 10px 24px -6px rgba(20, 21, 19, 0.18); display: flex; flex-direction: column; gap: 4px; z-index: 20; }
.slash-item { display: flex; gap: 8px; align-items: center; text-align: left; background: transparent; border: none; border-radius: 6px; padding: 6px 8px; cursor: pointer; color: var(--ink); }
.slash-item:hover { background: var(--accent-soft); }
</style>
