<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';
import { useMemorySignals } from '../utils/memory-signals';
import type { SessionTimelineEntry } from '../types/runtime';
import DecisionLinks from './DecisionLinks.vue';

const store = useRuntimeStore();
const signals = useMemorySignals();
const { t } = useI18n();
const docFilter = ref<'all' | 'checklist' | 'handoff' | 'report' | 'artifact'>('all');

const proj = computed(() => store.currentProject);

const stageCards = computed(() => {
  const sessions = proj.value?.sessions ?? [];
  const pickLatest = (role: SessionTimelineEntry['role']): SessionTimelineEntry | undefined => {
    const matching = sessions.filter((s) => s.role === role);
    if (matching.length === 0) return undefined;
    const running = matching.find((s) => s.state === 'RUNNING');
    return running ?? matching[matching.length - 1];
  };
  const stages: Array<{
    step: number;
    role: SessionTimelineEntry['role'];
    title: string;
    subtitle: string;
    session?: SessionTimelineEntry;
  }> = [
    { step: 1, role: 'conversation', title: t('pipeline.stage1Title'), subtitle: t('pipeline.stage1Sub') },
    { step: 2, role: 'coordinator', title: t('pipeline.stage2Title'), subtitle: t('pipeline.stage2Sub') },
    { step: 3, role: 'executor', title: t('pipeline.stage3Title'), subtitle: t('pipeline.stage3Sub') },
    { step: 4, role: 'reviewer', title: t('pipeline.stage4Title'), subtitle: t('pipeline.stage4Sub') },
    { step: 5, role: 'reporter', title: t('pipeline.stage5Title'), subtitle: t('pipeline.stage5Sub') },
  ];
  return stages.map((st) => ({
    ...st,
    session: pickLatest(st.role),
  }));
});

const filteredDocs = computed(() => {
  const list = store.projectDocuments;
  if (docFilter.value === 'all') return list;
  return list.filter((d) => d.category === docFilter.value);
});

function stateRank(state?: string): number {
  if (!state) return 4;
  if (state === 'RUNNING' || state === 'EXEC' || state === 'VERIFY' || state === 'VERIFYING') return 0;
  if (state === 'FAILED' || state === 'FAIL' || state === 'BLOCKED') return 1;
  if (state === 'NEW' || state === 'DOC' || state === 'PLANNED' || state === 'READY' || state === 'REFORM') return 2;
  if (state === 'DONE' || state === 'SUCCEEDED' || state === 'PASS') return 3;
  return 4;
}

const activeChecklists = computed(() =>
  (proj.value?.checklists ?? []).filter((c) => c.state !== 'CANCELLED' && c.state !== 'ARCHIVED'),
);
const sortedChecklists = computed(() =>
  [...(proj.value?.checklists ?? [])].sort((a, b) => stateRank(a.state) - stateRank(b.state)),
);
const activeMilestones = computed(() =>
  (proj.value?.milestones ?? []).filter((m) => m.state !== 'SUPERSEDED' && m.state !== 'CANCELLED'),
);
const sortedMilestones = computed(() =>
  [...(proj.value?.milestones ?? [])].sort((a, b) => stateRank(a.state) - stateRank(b.state)),
);

function stateTone(state?: string): string {
  if (!state) return 'pill-muted';
  if (state === 'RUNNING' || state === 'EXEC' || state === 'VERIFY' || state === 'VERIFYING') return 'pill-warn';
  if (state === 'DONE' || state === 'SUCCEEDED' || state === 'PASS') return 'pill-live';
  if (state === 'FAILED' || state === 'FAIL' || state === 'BLOCKED') return 'pill-danger';
  if (state === 'SUPERSEDED' || state === 'CANCELLED' || state === 'ARCHIVED') return 'pill-muted';
  return 'pill-info';
}

function refreshAll() {
  if (!proj.value) return;
  void store.refreshProjectInspector(proj.value.projectId);
  void store.refreshProjectDocuments(proj.value.projectId);
}

function inspectSession(sessionId?: string) {
  if (!sessionId) return;
  store.openObserverForSession(sessionId);
}

onMounted(() => {
  refreshAll();
});

watch(
  () => proj.value?.projectId,
  () => {
    refreshAll();
  },
);
</script>

<template>
  <div v-if="proj" class="pipeline-pane">
    <div class="pipeline-header">
      <div>
        <h3 style="margin: 0; font-size: 16px;">{{ t('pipeline.title') }}</h3>
        <span class="muted-text" style="font-size: 12px;">
          {{ t('pipeline.subtitle') }}
        </span>
      </div>
      <div class="pipeline-actions">
        <span v-if="store.pipelineRunning" class="pill pill-warn">{{ t('pipeline.running') }}</span>
        <span v-else class="pill pill-muted">{{ t('pipeline.idle') }}</span>
        <button class="btn-secondary btn-sm" @click="refreshAll">{{ t('pipeline.refreshBtn') }}</button>
      </div>
    </div>

    <!-- Keep the five roles in reading order as the available pane width changes. -->
    <section class="stage-flow">
      <div v-for="st in stageCards" :key="st.role" class="stage-card">
        <div class="stage-card-top">
          <div class="stage-heading">
            <span class="stage-num">{{ st.step }}</span>
            <strong class="stage-title">{{ st.title }}</strong>
          </div>
          <span :class="['pill', stateTone(st.session?.state)]">
            {{ st.session ? (st.session.archived ? 'ARCHIVED' : st.session.state) : 'PENDING' }}
          </span>
        </div>
        <div class="muted-text stage-subtitle">{{ st.subtitle }}</div>
        <div v-if="st.session" class="stage-card-meta">
          <div>model: <code>{{ st.session.modelId }}</code></div>
          <div>epoch: <code>#{{ st.session.contextEpoch ?? 1 }}</code> · compact: <code>{{ st.session.compactionCount ?? 0 }}</code></div>
          <div>events: <code>{{ st.session.events.length }}</code></div>
          <div v-if="st.session.events.length > 0" class="stage-last-ev">
            {{ st.session.events[st.session.events.length - 1]?.title }}
          </div>
          <button class="btn-xs" :title="st.session.sessionId" @click="inspectSession(st.session.sessionId)">
            {{ t('pipeline.observeBtn', { id: st.session.sessionId.slice(0, 14) }) }}
          </button>
        </div>
        <div v-else class="muted-text" style="font-size: 11px; margin-top: 6px;">
          {{ t('pipeline.notSpawned') }}
        </div>
      </div>
    </section>

    <!-- Checklists & Milestones Split Grid -->
    <section class="dag-grid">
      <div class="dag-panel">
        <div class="panel-title">
          {{ t('pipeline.checklistsTitle', { done: activeChecklists.filter((c) => c.state === 'DONE').length, total: activeChecklists.length }) }}
        </div>
        <div
          v-for="c in sortedChecklists"
          :key="c.id"
          class="dag-card"
          style="cursor: pointer;"
          :title="t('detail.openDetailTooltip')"
          @click="store.openChecklistDetail(c.id)"
        >
          <div class="dag-card-head">
            <span class="dag-title">{{ c.subject }}</span>
            <span :class="['pill', stateTone(c.state)]">{{ c.state }}</span>
          </div>
          <DecisionLinks :item="c" />
          <div class="dag-card-meta">
            <code>{{ c.id }}</code> · gen {{ c.generation }}
            <button
              v-if="c.activeDocumentRef"
              class="btn-link"
              @click.stop="store.openDocumentInPipeline(c.activeDocumentRef)"
            >
              📄 {{ c.activeDocumentRef }}
            </button>
          </div>
        </div>
        <div v-if="proj.checklists.length === 0" class="muted-text">{{ t('pipeline.noChecklists') }}</div>
      </div>

      <div class="dag-panel">
        <div class="panel-title">{{ t('pipeline.milestonesTitle', { count: activeMilestones.length }) }}</div>
        <div
          v-for="m in sortedMilestones"
          :key="m.id"
          class="dag-card"
          style="cursor: pointer;"
          :title="t('detail.openDetailTooltip')"
          @click="store.openMilestoneDetail(m.id)"
        >
          <div class="dag-card-head">
            <span class="dag-title">{{ m.title || m.id }} (r{{ m.revision }})</span>
            <span :class="['pill', stateTone(m.state)]">{{ m.state }}</span>
          </div>
          <DecisionLinks :item="m" />
          <div v-if="m.description" class="muted-text" style="font-size: 12px; margin-top: 4px;">
            {{ m.description }}
          </div>
          <div class="dag-card-meta" style="margin-top: 6px;">
            <span>deps: <code>{{ m.dependencyIds.length ? m.dependencyIds.join(', ') : 'none' }}</code></span>
            <span v-if="m.assignedModel" class="pill pill-info" :title="m.modelSelectionRationale || ''">
              model: {{ m.assignedModel }}
            </span>
            <span
              v-if="m.sandboxProfile"
              class="pill pill-muted"
              :title="m.sandboxProfile.blastRadiusNote || 'Blast-radius containment sandbox'"
            >
              sandbox: {{ m.sandboxProfile.backend || 'default' }} · net:{{ m.sandboxProfile.allowNetwork ? 'on' : 'off' }}
            </span>
            <button v-if="m.assignedSessionId" class="btn-link" @click.stop="inspectSession(m.assignedSessionId)">
              exec: {{ m.assignedSessionId }}
            </button>
            <button v-if="m.handoffRef" class="btn-link" @click.stop="store.openDocumentInPipeline(m.handoffRef)">
              📋 {{ m.handoffRef }}
            </button>
          </div>
          <div v-if="m.acceptanceCriteria && m.acceptanceCriteria.length > 0" class="criteria-list">
            <div v-for="(ac, idx) in m.acceptanceCriteria" :key="idx">• {{ ac }}</div>
          </div>
          <div v-if="m.reviewVerdict" class="verdict-box">
            <span :class="['pill', stateTone(m.reviewVerdict)]">{{ t('pipeline.verdictPrefix', { verdict: m.reviewVerdict }) }}</span>
            <span v-if="m.reviewSummary" style="font-size: 11px; margin-left: 6px;">{{ m.reviewSummary }}</span>
          </div>
        </div>
        <div v-if="proj.milestones.length === 0" class="muted-text">
          {{ t('pipeline.noMilestones') }}
        </div>
      </div>
    </section>

    <!-- Documents & Artifacts Browser -->
    <section class="docs-section">
      <div class="panel-title" style="display: flex; justify-content: space-between; align-items: center;">
        <span>{{ t('pipeline.docsTitle', { count: filteredDocs.length }) }}</span>
        <div style="display: flex; gap: 4px;">
          <button
            v-for="cat in (['all', 'checklist', 'handoff', 'report', 'artifact'] as const)"
            :key="cat"
            :class="['btn-xs', docFilter === cat ? 'btn-active' : '']"
            @click="docFilter = cat"
          >
            {{ cat }}
          </button>
        </div>
      </div>
      <div class="docs-split">
        <div class="docs-list">
          <div
            v-for="d in filteredDocs"
            :key="d.path"
            :class="['doc-row', store.selectedDocPath === d.path ? 'doc-row-active' : '']"
            @click="store.openDocumentInPipeline(d.path)"
          >
            <span class="pill pill-muted" style="font-size: 10px;">{{ d.category }}</span>
            <span class="doc-path">{{ d.path }}</span>
          </div>
          <div v-if="filteredDocs.length === 0" class="muted-text" style="padding: 8px;">
            {{ t('pipeline.noDocs') }}
          </div>
        </div>
        <div class="docs-preview">
          <div v-if="store.selectedDocPath" class="doc-preview-head">
            <code>{{ store.selectedDocPath }}</code>
          </div>
          <pre v-if="store.selectedDocPath" class="doc-preview-body">{{ store.selectedDocContent }}</pre>
          <div v-else class="muted-text" style="padding: 16px;">
            {{ t('pipeline.selectDocHint') }}
          </div>
        </div>
      </div>
    </section>

    <!-- Adaptive Memory & Cognitive Signals (ADAPTIVE_MEMORY.md) -->
    <section class="docs-section">
      <div class="panel-title" style="display: flex; justify-content: space-between; align-items: center;">
        <span>{{ t('pipeline.memoryTitle', { epoch: store.memorySummary.validityEpoch }) }}</span>
        <div style="display: flex; gap: 6px; align-items: center;">
          <span class="pill pill-info">{{ t('pipeline.memoryCounts', { lessons: store.memorySummary.totalCount ?? store.memorySummary.entries.length, signals: signals.length }) }}</span>
          <button class="btn-secondary btn-xs" @click="store.openMdiTab('memory', t('tabs.memory'))">
            {{ t('memory.openExplorerBtn') }}
          </button>
        </div>
      </div>
      <div v-if="store.memorySummary.countsByKind && Object.keys(store.memorySummary.countsByKind).length > 0" style="display: flex; flex-wrap: wrap; gap: 6px;">
        <span v-for="(cnt, kind) in store.memorySummary.countsByKind" :key="kind" class="pill pill-muted" style="font-size: 10px;">
          {{ kind }}: {{ cnt }}
        </span>
      </div>
      <div v-if="Object.keys(store.memorySummary.heads).length > 0" class="muted-text" style="font-size: 11px; display: flex; flex-wrap: wrap; gap: 8px;">
        <span v-for="(head, agentId) in store.memorySummary.heads" :key="agentId">
          {{ agentId.split('-')[0] }}: <code>{{ head }}</code>
        </span>
      </div>
      <div class="dag-grid">
        <div class="dag-panel">
          <div class="panel-title" style="font-size: 12px;">{{ t('pipeline.committedMemory') }}</div>
          <div v-for="me in store.memorySummary.entries" :key="me.id" class="dag-card">
            <div class="dag-card-head">
              <span class="pill pill-info">{{ me.kind }}</span>
              <span class="pill pill-muted">{{ me.validity }}</span>
            </div>
            <div style="margin-top: 4px;">{{ me.content }}</div>
            <div class="muted-text" style="font-size: 11px; margin-top: 3px;">
              refs: <code>{{ me.sourceRefs.join(', ') }}</code>
            </div>
          </div>
          <div v-if="store.memorySummary.entries.length === 0" class="muted-text">
            {{ t('pipeline.noMemory') }}
          </div>
        </div>
        <div class="dag-panel">
          <div class="panel-title" style="font-size: 12px;">{{ t('pipeline.cognitiveSignals') }}</div>
          <div v-for="sig in signals" :key="sig.id" class="dag-card">
            <div class="dag-card-head">
              <span class="pill pill-info">{{ sig.status ? t('memory.status.' + sig.status) : sig.type }}</span>
              <span v-if="sig.role">{{ t('settings.role.' + sig.role) }}</span>
            </div>
            <div style="margin-top: 4px;">{{ sig.content }}</div>
          </div>
          <div v-if="signals.length === 0" class="muted-text">
            {{ t('pipeline.noSignals') }}
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.pipeline-pane {
  flex: 1 1 auto;
  width: 100%;
  min-width: 0;
  min-height: 0;
  padding: 16px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
  height: 100%;
}
.pipeline-pane > * {
  flex-shrink: 0;
  min-width: 0;
}
.pipeline-header {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  justify-content: space-between;
  align-items: center;
  border-bottom: 1px solid var(--border);
  padding-bottom: 10px;
}
.pipeline-header > :first-child {
  flex: 1 1 320px;
  min-width: 0;
}
.pipeline-actions, .stage-heading {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.pipeline-actions > *, .stage-card-top .pill, .stage-title, .dag-card-head .pill,
.verdict-box .pill, .doc-row .pill, .panel-title button {
  flex: none;
  white-space: nowrap;
}
.stage-flow {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 206px), 1fr));
  gap: 10px;
}
.stage-card {
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 10px;
  background: var(--surface);
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.stage-card-top {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
}
.stage-title { font-size: 14px; }
.stage-subtitle { font-size: 12px; }
.stage-num {
  width: 22px;
  height: 22px;
  border-radius: 50%;
  background: var(--accent-soft, #eef2ff);
  color: var(--accent, #4f46e5);
  font-weight: 700;
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}
.stage-card-meta {
  font-size: 12px;
  color: var(--ink-muted);
  display: flex;
  flex-direction: column;
  flex: 1;
  gap: 2px;
}
.stage-card-meta button { margin-top: auto; }
.stage-last-ev {
  color: var(--ink);
  margin-bottom: 4px;
}
.dag-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 310px), 1fr));
  gap: 14px;
}
.dag-panel {
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px;
  background: var(--surface);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.panel-title {
  font-size: 13px;
  font-weight: 700;
  color: var(--ink);
}
.docs-section > .panel-title, .docs-section > .panel-title > div {
  flex-wrap: wrap;
  gap: 8px;
  min-width: 0;
}
.dag-card {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 10px;
  background: var(--surface-alt);
  font-size: 12px;
}
.dag-card-head {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
}
.dag-title {
  flex: 1 1 160px;
  min-width: 0;
  font-weight: 600;
  font-size: 13px;
}
.dag-card-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
  font-size: 12px;
  color: var(--ink-muted);
  margin-top: 4px;
}
.dag-card-meta > * {
  min-width: 0;
  max-width: 100%;
  overflow-wrap: anywhere;
}
.criteria-list {
  margin-top: 6px;
  padding-left: 8px;
  font-size: 12px;
  color: var(--ink-muted);
}
.verdict-box {
  margin-top: 6px;
  padding-top: 6px;
  border-top: 1px dashed var(--border);
}
.docs-section {
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px;
  background: var(--surface);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.docs-split {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 270px), 1fr));
  gap: 10px;
  min-height: 200px;
}
.docs-list {
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow-y: auto;
  max-height: 280px;
}
.doc-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  font-size: 12px;
  cursor: pointer;
  border-bottom: 1px solid var(--border);
}
.doc-row:hover,
.doc-row-active {
  background: var(--surface-alt);
}
.doc-path {
  flex: 1 1 135px;
  min-width: 0;
}
.docs-preview {
  min-width: 0;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--surface-alt);
  display: flex;
  flex-direction: column;
  max-height: 280px;
}
.doc-preview-head {
  padding: 6px 10px;
  border-bottom: 1px solid var(--border);
  font-size: 11px;
}
.doc-preview-body {
  margin: 0;
  padding: 10px;
  font-size: 12px;
  overflow: auto;
  white-space: pre-wrap;
  word-break: break-word;
}
.btn-link {
  background: none;
  border: none;
  color: var(--accent);
  cursor: pointer;
  padding: 0;
  font-size: 12px;
  text-align: start;
  text-decoration: underline;
}
.btn-active {
  background: var(--accent);
  color: var(--on-accent);
}
</style>
