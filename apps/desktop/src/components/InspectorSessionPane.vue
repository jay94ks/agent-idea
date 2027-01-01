<script setup lang="ts">
import ModelOptions from './ModelOptions.vue';
import { onMounted, ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';
import type { InspectorChatMessage } from '../types/runtime';
import MarkdownContent from './MarkdownContent.vue';

const store = useRuntimeStore();
const { t } = useI18n();

const expandedSteps = ref<Record<string, boolean>>({});
const forwardOpenFor = ref<string | null>(null);
const forwardForm = ref({
  title: '',
  summary: '',
  actionsText: '',
  relatedIdsText: '',
});

const presets = [
  { key: 'inspectorChat.presetErrors', prompt: 'Investigate recent errors, blocked/failed events, and execution bottlenecks across all sessions. Cite sessionIds and event seqs.' },
  { key: 'inspectorChat.presetCache', prompt: 'Audit warm session reuse and prompt cache hit rates across roles. Suggest improvements to reduce token cost.' },
  { key: 'inspectorChat.presetBlocked', prompt: 'Inspect blocked or failed milestones, stale checklist revisions, and dependency bottlenecks. Recommend concrete next steps for the Coordinator.' },
  { key: 'inspectorChat.presetMemory', prompt: 'Review adaptive memory distribution, recent compactions, and recall effectiveness across roles.' },
];

function openForwardForm(msg: InspectorChatMessage) {
  forwardOpenFor.value = msg.id;
  forwardForm.value = {
    title: msg.findings?.[0]?.title ?? 'Inspector Diagnostic Findings',
    summary: msg.text.slice(0, 800),
    actionsText: (msg.findings ?? []).map((f) => f.suggestedAction).join('\n'),
    relatedIdsText: '',
  };
}

async function submitForward(wakeCoordinator: boolean) {
  if (!forwardForm.value.title.trim() || !forwardForm.value.summary.trim()) return;
  const actions = forwardForm.value.actionsText
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
  const relatedIds = forwardForm.value.relatedIdsText
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  await store.forwardInspectorToCoordinator({
    title: forwardForm.value.title.trim(),
    summary: forwardForm.value.summary.trim(),
    suggestedActions: actions,
    relatedIds,
    wakeCoordinator,
  });
  forwardOpenFor.value = null;
}

function submitChat() {
  void store.sendInspectorChat(store.inspectorSession.draft);
}

function onKeydown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    submitChat();
  }
}

function anomalyClass(sev: string): string {
  if (sev === 'critical') return 'pill-danger';
  if (sev === 'warn') return 'pill-warn';
  return 'pill-info';
}

onMounted(() => {
  void store.refreshInspectorSession();
});

watch(
  () => [store.currentProject?.projectId, store.lastPushSeq],
  () => {
    if (store.currentProject) {
      void store.refreshInspectorSession(store.currentProject.projectId);
    }
  },
);
</script>

<template>
  <div v-if="store.currentProject" class="inspector-chat-pane">
    <div class="inspector-chat-main">
      <header class="insp-header">
        <div>
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap;">
            <h3 style="margin: 0; font-size: 16px;">{{ t('inspectorChat.title') }}</h3>
            <span class="pill pill-info">{{ t('inspectorChat.badge') }}</span>
            <span class="pill pill-muted">cache: {{ store.inspectorSession.meta.cacheHitRatePct }}%</span>
          </div>
          <div class="muted-text" style="font-size: 12px; margin-top: 2px;">
            {{ t('inspectorChat.subtitle') }}
          </div>
        </div>
        <div class="inspector-model">
          <select :value="store.currentProject.inspectorModelId || ''" :aria-label="t('detail.modelLabel')"
            @change="store.currentProject.inspectorModelId = ($event.target as HTMLSelectElement).value" class="select-light">
            <option value="">{{ t('inspectorChat.autoModel') }}{{ store.inspectorSession.meta.modelId ? ' · ' + store.inspectorSession.meta.modelId : '' }}</option>
            <ModelOptions :selected="store.currentProject.inspectorModelId" />
          </select>
          <button class="btn-secondary btn-xs" @click="store.clearInspectorChat()">
            {{ t('inspectorChat.clearBtn') }}
          </button>
        </div>
      </header>

      <div class="preset-bar">
        <button
          v-for="pr in presets"
          :key="pr.key"
          class="btn-xs preset-chip"
          @click="store.sendInspectorChat(pr.prompt)"
        >
          {{ t(pr.key) }}
        </button>
      </div>

      <div class="insp-stream">
        <div
          v-for="m in store.inspectorSession.messages"
          :key="m.id"
          :class="['insp-msg', m.role === 'user' ? 'insp-user' : 'insp-assistant']"
        >
          <div v-if="m.role === 'user'" class="insp-user-bubble">{{ m.text }}</div>
          <div v-else class="insp-assistant-card">
            <div class="insp-msg-top">
              <strong>Inspector</strong>
              <button class="btn-secondary btn-xs" style="margin-left: auto;" @click="openForwardForm(m)">
                {{ t('inspectorChat.forwardBtn') }}
              </button>
            </div>
            <div v-if="m.steps && m.steps.length > 0" class="insp-steps">
              <button class="steps-btn" @click="expandedSteps[m.id] = !expandedSteps[m.id]">
                {{ expandedSteps[m.id] ? '▾' : '▸' }} {{ m.steps.length }} read-only inspect call(s)
              </button>
              <div v-if="expandedSteps[m.id]" class="steps-items">
                <div v-for="(st, i) in m.steps" :key="i" class="step-line">
                  <span :class="['pill', st.status === 'done' ? 'pill-live' : 'pill-danger']">{{ st.status }}</span>
                  <code>{{ st.label }}</code>
                  <span class="muted-text">{{ st.summary }}</span>
                </div>
              </div>
            </div>
            <MarkdownContent :content="m.text" compact />

            <!-- Inline Forward to Coordinator Form -->
            <div v-if="forwardOpenFor === m.id" class="forward-box">
              <label>
                {{ t('inspectorChat.forwardTitle') }}
                <input v-model="forwardForm.title" type="text" class="input-light" style="width: 100%; margin-top: 3px;" />
              </label>
              <label>
                {{ t('inspectorChat.forwardSummary') }}
                <textarea v-model="forwardForm.summary" rows="3" class="input-light" style="width: 100%; margin-top: 3px;" />
              </label>
              <label>
                {{ t('inspectorChat.forwardActions') }}
                <textarea v-model="forwardForm.actionsText" rows="2" class="input-light" style="width: 100%; margin-top: 3px;" />
              </label>
              <div style="display: flex; gap: 6px; justify-content: flex-end; flex-wrap: wrap;">
                <button class="btn-ghost-dark btn-xs" @click="forwardOpenFor = null">{{ t('inspectorChat.cancelBtn') }}</button>
                <button class="btn-secondary btn-xs" :disabled="store.inspectorSession.forwarding" @click="submitForward(false)">
                  {{ t('inspectorChat.queueBtn') }}
                </button>
                <button class="btn-primary btn-xs" :disabled="store.inspectorSession.forwarding" @click="submitForward(true)">
                  {{ t('inspectorChat.sendWakeBtn') }}
                </button>
              </div>
            </div>
          </div>
        </div>
        <div v-if="store.inspectorSession.messages.length === 0" class="empty-hint" style="padding: 20px;">
          {{ t('inspectorChat.emptyChat') }}
        </div>
      </div>

      <div class="insp-composer">
        <div v-if="store.inspectorSession.focusContext" class="focus-chip">
          <span>Focus: {{ store.inspectorSession.focusContext }}</span>
          <button @click="store.inspectorSession.focusContext = ''" class="chip-x">×</button>
        </div>
        <div style="display: flex; gap: 8px; align-items: flex-end;">
          <textarea
            v-model="store.inspectorSession.draft"
            rows="2"
            :placeholder="t('inspectorChat.placeholder')"
            :disabled="store.inspectorSession.sending"
            class="input-light"
            style="flex: 1; resize: none;"
            @keydown="onKeydown"
          />
          <button
            class="btn-primary btn-sm"
            :disabled="store.inspectorSession.sending || !store.inspectorSession.draft.trim()"
            @click="submitChat"
          >
            {{ store.inspectorSession.sending ? t('inspectorChat.sending') : t('inspectorChat.sendBtn') }}
          </button>
        </div>
      </div>
    </div>

    <aside class="inspector-chat-rail">
      <section class="rail-card">
        <div class="rail-head">
          <strong>{{ t('inspectorChat.healthTitle') }}</strong>
          <button class="btn-xs" @click="store.refreshInspectorSession()">↻</button>
        </div>
        <div v-if="store.inspectorSession.health" class="health-grid">
          <div class="h-stat"><span>Sessions</span><strong>{{ store.inspectorSession.health.totalSessions }}</strong></div>
          <div class="h-stat"><span>Running</span><strong>{{ store.inspectorSession.health.runningCount }}</strong></div>
          <div class="h-stat"><span>Cache</span><strong>{{ store.inspectorSession.health.avgCacheHitPct }}%</strong></div>
          <div class="h-stat"><span>Blocked</span><strong>{{ store.inspectorSession.health.blockedMilestones.length }}</strong></div>
        </div>
        <div class="rail-subhead">
          {{ t('inspectorChat.anomaliesTitle', { count: store.inspectorSession.health?.anomalies.length ?? 0 }) }}
        </div>
        <div class="rail-list">
          <div
            v-for="(a, idx) in store.inspectorSession.health?.anomalies ?? []"
            :key="idx"
            class="anomaly-row"
          >
            <div style="display: flex; justify-content: space-between; gap: 6px; align-items: center;">
              <span :class="['pill', anomalyClass(a.severity)]">{{ a.code }}</span>
              <button
                class="btn-xs"
                @click="store.sendInspectorChat(`Investigate anomaly ${a.code}: ${a.message}`)"
              >
                {{ t('inspectorChat.investigateBtn') }}
              </button>
            </div>
            <div class="muted-text" style="font-size: 11px;">{{ a.message }}</div>
          </div>
          <div v-if="(store.inspectorSession.health?.anomalies.length ?? 0) === 0" class="muted-text" style="font-size: 11px;">
            {{ t('inspectorChat.noAnomalies') }}
          </div>
        </div>
      </section>

      <section class="rail-card">
        <div class="rail-head">
          <strong>{{ t('inspectorChat.escalationsTitle', { count: store.inspectorSession.escalations.length }) }}</strong>
        </div>
        <div class="rail-list">
          <div v-for="esc in store.inspectorSession.escalations" :key="esc.id" class="anomaly-row">
            <div style="display: flex; justify-content: space-between; gap: 6px; align-items: center;">
              <strong style="font-size: 11px;">{{ esc.title }}</strong>
              <span :class="['pill', esc.status === 'DELIVERED_TO_COORDINATOR' ? 'pill-live' : 'pill-warn']">
                {{ esc.status }}
              </span>
            </div>
            <div class="muted-text" style="font-size: 11px;">{{ esc.summary.slice(0, 140) }}</div>
            <button class="btn-link" @click="store.openDocumentInPipeline(esc.docRef)">
              📄 {{ esc.docRef }}
            </button>
            <div v-if="esc.coordinatorReplyPreview" class="coord-reply-preview">
              {{ esc.coordinatorReplyPreview }}
            </div>
          </div>
          <div v-if="store.inspectorSession.escalations.length === 0" class="muted-text" style="font-size: 11px;">
            {{ t('inspectorChat.noEscalations') }}
          </div>
        </div>
      </section>
    </aside>
  </div>
</template>

<style scoped>
.inspector-chat-pane {
  container-type: inline-size;
  flex-wrap: wrap;
  display: flex;
  flex: 1;
  min-width: 0;
  min-height: 0;
  width: 100%;
  height: 100%;
}
.inspector-chat-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  padding: 14px 16px;
  gap: 10px;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
}
.inspector-model { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; max-width: 100%; }
.inspector-model select { flex: 1 1 190px; min-width: 0; max-width: 100%; font-size: 13px; }
.insp-composer textarea { min-width: 0; }
@container (max-width: 710px) {
  .inspector-chat-main { flex: 1 0 100%; height: 78%; }
  .inspector-chat-rail { flex: 1 0 100%; height: 22%; }
  .insp-stream { min-height: 80px; }
}
.insp-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 10px;
  border-bottom: 1px solid var(--border);
  padding-bottom: 8px;
  flex-wrap: wrap;
}
.preset-bar {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.preset-chip {
  background: var(--surface);
  border: 1px solid var(--border);
  color: var(--ink-muted);
}
.preset-chip:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.insp-stream {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-right: 4px;
}
.insp-msg {
  display: flex;
  flex-direction: column;
}
.insp-user {
  align-items: flex-end;
}
.insp-user-bubble {
  max-width: 78%;
  background: var(--accent-soft);
  border: 1px solid var(--accent);
  padding: 9px 13px;
  border-radius: 12px 12px 4px 12px;
  font-size: 13px;
}
.insp-assistant-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.insp-msg-top {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
}
.insp-steps {
  background: var(--surface-alt);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 6px 8px;
  font-size: 11px;
}
.steps-btn {
  background: none;
  border: none;
  padding: 0;
  color: var(--ink-muted);
  cursor: pointer;
  font-size: 11px;
}
.steps-items {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 5px;
}
.step-line {
  display: flex;
  gap: 6px;
  align-items: center;
  flex-wrap: wrap;
}
.insp-prose {
  font-size: 13px;
  line-height: 1.55;
}
.insp-prose :deep(.md-code) {
  background: var(--paper);
  border: 1px solid var(--border);
  padding: 1px 4px;
  border-radius: 4px;
  font-size: 11px;
}
.forward-box {
  background: var(--surface-alt);
  border: 1px solid var(--accent);
  border-radius: 8px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  font-size: 12px;
}
.insp-composer {
  border-top: 1px solid var(--border);
  padding-top: 8px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.focus-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  width: fit-content;
  font-size: 11px;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
}
.chip-x {
  background: none;
  border: none;
  cursor: pointer;
  font-weight: 700;
  color: inherit;
}
.inspector-chat-rail {
  width: 300px;
  border-left: 1px solid var(--border);
  background: var(--surface);
  padding: 12px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.rail-card {
  background: var(--surface-alt);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.rail-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
}
.rail-subhead {
  font-size: 11px;
  font-weight: 700;
  color: var(--ink-muted);
}
.health-grid {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 5px;
}
.h-stat {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 5px;
  display: flex;
  flex-direction: column;
  align-items: center;
  font-size: 10px;
}
.h-stat strong {
  font-size: 13px;
}
.rail-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
}
.anomaly-row {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 7px 8px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.coord-reply-preview {
  font-size: 11px;
  padding: 5px 7px;
  border-left: 2px solid var(--accent);
  background: var(--surface-alt);
}
.btn-link {
  background: none;
  border: none;
  color: var(--accent, #4f46e5);
  cursor: pointer;
  padding: 0;
  font-size: 11px;
  text-decoration: underline;
  text-align: left;
}
</style>
