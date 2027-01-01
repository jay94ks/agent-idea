<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from '../i18n';
import { type ChatAttachment, type ChatItem, type InteractiveUiWidget, useRuntimeStore } from '../stores/runtime';
import { extractInlineWidgets } from '../utils/interactive-widgets';
import InteractiveWidgetCard from './InteractiveWidgetCard.vue';

const props = defineProps<{
  compact?: boolean;
}>();

const store = useRuntimeStore();
const { t } = useI18n();
const checklistOpen = ref(true);
const pendingAttachments = ref<ChatAttachment[]>([]);
const expandedMessageSteps = ref<Record<string, boolean>>({});
const showSlashMenu = ref(false);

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

function renderMarkdownSafe(raw: string): string {
  const escaped = raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return escaped
    .replace(/```([\s\S]*?)```/g, '<pre class="md-pre"><code>$1</code></pre>')
    .replace(/`([^`]+)`/g, '<code class="md-code">$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/^- (.+)$/gm, '<div class="md-li">• $1</div>')
    .replace(/\n/g, '<br/>');
}

function getParsedMessage(m: ChatItem): { html: string; widgets: InteractiveUiWidget[] } {
  const { cleanText, inlineWidgets } = extractInlineWidgets(m.text, m.id);
  const widgets = [...inlineWidgets, ...(m.uiWidgets ?? [])];
  return {
    html: cleanText ? renderMarkdownSafe(cleanText) : '',
    widgets,
  };
}

function onFilesSelected(e: Event) {
  const input = e.target as HTMLInputElement;
  if (!input.files) return;
  for (const file of Array.from(input.files)) {
    const reader = new FileReader();
    reader.onload = () => {
      pendingAttachments.value.push({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        sizeBytes: file.size,
        dataUrl: typeof reader.result === 'string' ? reader.result : undefined,
      });
    };
    reader.readAsDataURL(file);
  }
  input.value = '';
}

async function submit() {
  await store.sendPrompt(store.currentProject?.composerDraft ?? '', pendingAttachments.value);
  pendingAttachments.value = [];
}

function onComposerKeydown(e: KeyboardEvent) {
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
        <button @click="checklistOpen = !checklistOpen" class="checklist-toggle">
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
        </button>
      </div>
    </section>

    <section class="chat-stream">
      <div class="chat-column">
        <div
          v-for="m in store.currentProject.messages"
          :key="m.id"
          :class="['conv-row', m.role === 'user' ? 'conv-user' : 'conv-assistant']"
        >
          <template v-if="m.role === 'user'">
            <div class="user-bubble">
              <div class="msg-text">{{ m.text }}</div>
              <div v-if="m.attachments && m.attachments.length > 0" class="msg-attachments">
                <div v-for="(att, idx) in m.attachments" :key="idx" class="att-card">
                  <img v-if="att.mimeType.startsWith('image/') && att.dataUrl" :src="att.dataUrl" class="att-img" />
                  <span>📎 {{ att.name }}</span>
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
                <button type="button" class="steps-toggle" @click="expandedMessageSteps[m.id] = !expandedMessageSteps[m.id]">
                  <span>{{ expandedMessageSteps[m.id] ? '▾' : '▸' }}</span>
                  <span>{{ t('chat.stepsCompleted', { count: m.steps.length }) }}</span>
                </button>
                <div v-if="expandedMessageSteps[m.id]" class="steps-list">
                  <div v-for="(st, sIdx) in m.steps" :key="sIdx" class="step-row">
                    <span class="pill pill-ok">✓</span>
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

              <div v-if="getParsedMessage(m).html" class="assistant-prose" v-html="getParsedMessage(m).html"></div>

              <div v-if="getParsedMessage(m).widgets.length > 0" class="message-widgets">
                <InteractiveWidgetCard
                  v-for="w in getParsedMessage(m).widgets"
                  :key="w.id"
                  :widget="w"
                />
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
            <button type="button" @click="pendingAttachments.splice(idx, 1)" class="chip-close">×</button>
          </span>
        </div>

        <textarea
          v-model="store.currentProject.composerDraft"
          rows="2"
          :disabled="store.currentProject.stopped || store.sendingChat"
          @keydown="onComposerKeydown"
          :placeholder="t('chat.composerPlaceholder')"
          class="composer-textarea"
        />

        <div class="composer-toolbar">
          <div class="composer-tools-left">
            <label class="tool-icon-btn" :title="t('chat.attachTitle')">
              {{ t('chat.attachBtn') }}
              <input type="file" multiple accept="image/*,.pdf,.txt,.md,.json" @change="onFilesSelected" style="display: none;" />
            </label>
            <button type="button" class="tool-icon-btn" @click="showSlashMenu = !showSlashMenu" :title="t('chat.commandsTitle')">
              {{ t('chat.commandsBtn') }}
            </button>
            <span class="pill pill-muted">{{ store.currentProject.settingsOverride.defaultModel ?? store.selectedModel }}</span>
          </div>
          <div class="composer-tools-right">
            <button
              type="button"
              class="btn-primary btn-sm"
              :disabled="store.currentProject.stopped || store.sendingChat"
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
.checklist-chips { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
.chat-stream { flex: 1; overflow-y: auto; padding: 8px 4px 16px; }
.chat-column { max-width: 820px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
.conv-row { display: flex; flex-direction: column; }
.conv-user { align-items: flex-end; }
.user-bubble { max-width: 78%; background: var(--accent-soft); border: 1px solid rgba(0, 130, 101, 0.25); color: var(--ink); padding: 10px 14px; border-radius: 14px 14px 4px 14px; line-height: 1.55; font-size: 14px; }
.msg-attachments { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 6px; }
.att-card { border: 1px solid var(--border); background: var(--surface); padding: 5px 8px; border-radius: 6px; font-size: 12px; }
.att-img { max-height: 80px; display: block; margin-bottom: 4px; border-radius: 4px; }
.assistant-block { width: 100%; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 14px 16px; }
.assistant-header { display: flex; align-items: center; gap: 8px; font-size: 13px; margin-bottom: 8px; }
.steps-accordion { background: var(--surface-alt); border: 1px solid var(--border); border-radius: 8px; padding: 6px 10px; margin-bottom: 10px; }
.steps-toggle { background: none; border: none; color: var(--ink-muted); font-size: 12px; font-weight: 500; cursor: pointer; display: flex; gap: 6px; align-items: center; padding: 2px 0; }
.steps-list { margin-top: 6px; display: flex; flex-direction: column; gap: 5px; border-top: 1px solid var(--border); padding-top: 6px; }
.step-row { display: flex; align-items: center; gap: 8px; font-size: 12px; }
.assistant-prose { font-size: 14px; line-height: 1.65; color: var(--ink); }
.assistant-prose :deep(.md-code) { background: var(--paper); border: 1px solid var(--border); padding: 1px 5px; border-radius: 4px; font-family: 'Geist Mono', 'Nanum Gothic Coding', monospace; font-size: 12px; }
.assistant-prose :deep(.md-pre) { background: #141513; color: #f0f2ed; padding: 10px; border-radius: 8px; overflow-x: auto; font-family: 'Geist Mono', 'Nanum Gothic Coding', monospace; font-size: 12px; }
.assistant-prose :deep(.md-li) { padding-left: 4px; margin: 2px 0; }
.artifact-refs-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; padding-top: 8px; border-top: 1px dashed var(--border); }
.composer-wrap { max-width: 820px; width: 100%; margin: 6px auto 0; position: relative; }
.stopped-banner { display: flex; justify-content: space-between; align-items: center; gap: 10px; background: #fee2e2; color: #991b1b; border: 1px solid #f87171; border-radius: 10px; padding: 8px 12px; margin-bottom: 8px; font-size: 12px; font-weight: 600; }
.composer-card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 10px 12px; box-shadow: 0 4px 16px -4px rgba(20, 21, 19, 0.08); }
.composer-card:focus-within { border-color: var(--accent); }
.composer-chips { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
.chip-close { border: none; background: none; cursor: pointer; font-weight: 700; color: inherit; }
.composer-textarea { width: 100%; border: none; background: transparent; color: var(--ink); font-family: inherit; font-size: 14px; line-height: 1.5; resize: none; outline: none; box-sizing: border-box; }
.composer-toolbar { display: flex; justify-content: space-between; align-items: center; margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--border); }
.composer-tools-left, .composer-tools-right { display: flex; gap: 6px; align-items: center; }
.tool-icon-btn { background: var(--surface-alt); color: var(--ink-muted); border: 1px solid var(--border); border-radius: 6px; padding: 4px 9px; font-size: 12px; cursor: pointer; }
.slash-popover { position: absolute; bottom: 100%; left: 0; margin-bottom: 6px; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 6px; width: 340px; box-shadow: 0 10px 24px -6px rgba(20, 21, 19, 0.18); display: flex; flex-direction: column; gap: 4px; z-index: 20; }
.slash-item { display: flex; gap: 8px; align-items: center; text-align: left; background: transparent; border: none; border-radius: 6px; padding: 6px 8px; cursor: pointer; color: var(--ink); }
.slash-item:hover { background: var(--accent-soft); }
</style>
