<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';
import { isTokenCount, summarizeSessionUsage } from '../utils/session-usage';

const store = useRuntimeStore();
const { t } = useI18n();
const expandedChecklists = ref<Record<string, boolean>>({});
const showRawInspectorJson = ref(false);
const showHistoricalChecklists = ref(false);
const showHistoricalMilestones = ref(false);

const activeSessions = computed(() =>
  (store.currentProject?.sessions ?? []).filter((s) => !s.archived),
);
const usage = computed(() => summarizeSessionUsage(store.currentProject?.sessions ?? []));
const usageRows = computed(() => [
  { key: 'inspector.sessionInput', ...usage.value.input },
  { key: 'inspector.cachedInput', ...usage.value.cached },
  { key: 'inspector.sessionOutput', ...usage.value.output },
]);
function tokenLabel(tokens?: number) {
  return isTokenCount(tokens) ? tokens.toLocaleString(store.locale) : t('inspector.noTokenData');
}

function stateTone(state?: string): 'live' | 'warn' | 'danger' | 'info' | 'muted' {
  if (!state) return 'muted';
  if (state === 'DONE' || state === 'SUCCEEDED' || state === 'PASS' || state === 'MERGED') return 'live';
  if (state === 'RUNNING' || state === 'EXEC' || state === 'VERIFY' || state === 'VERIFYING') return 'warn';
  if (state === 'FAILED' || state === 'FAIL' || state === 'BLOCKED') return 'danger';
  if (state === 'NEW' || state === 'DOC' || state === 'PLANNED' || state === 'READY' || state === 'REFORM') return 'info';
  return 'muted';
}

function pillClass(state?: string): string {
  const tone = stateTone(state);
  if (tone === 'live') return 'pill-live';
  if (tone === 'warn') return 'pill-warn';
  if (tone === 'danger') return 'pill-danger';
  if (tone === 'info') return 'pill-info';
  return 'pill-muted';
}

function statePriority(state?: string): number {
  const tone = stateTone(state);
  if (tone === 'warn') return 0;
  if (tone === 'danger') return 1;
  if (tone === 'info') return 2;
  if (tone === 'live') return 3;
  return 4;
}

const activeChecklists = computed(() =>
  (store.currentProject?.checklists ?? []).filter(
    (c) => c.state !== 'CANCELLED' && c.state !== 'ARCHIVED',
  ),
);
const doneChecklistsCount = computed(
  () => activeChecklists.value.filter((c) => c.state === 'DONE').length,
);
const checklistPct = computed(() =>
  activeChecklists.value.length > 0
    ? Math.round((doneChecklistsCount.value / activeChecklists.value.length) * 100)
    : 0,
);
const historicalChecklistsCount = computed(
  () => (store.currentProject?.checklists ?? []).length - activeChecklists.value.filter((c) => c.state !== 'DONE').length,
);
const visibleChecklists = computed(() => {
  const all = store.currentProject?.checklists ?? [];
  const filtered = showHistoricalChecklists.value
    ? all
    : all.filter((c) => c.state !== 'DONE' && c.state !== 'CANCELLED' && c.state !== 'ARCHIVED');
  const list = filtered.length > 0 ? filtered : all;
  return [...list].sort((a, b) => statePriority(a.state) - statePriority(b.state));
});

const activeMilestones = computed(() =>
  (store.currentProject?.milestones ?? []).filter(
    (m) => m.state !== 'SUPERSEDED' && m.state !== 'CANCELLED',
  ),
);
const doneMilestonesCount = computed(
  () => activeMilestones.value.filter((m) => m.state === 'SUCCEEDED' || m.state === 'DONE' || m.state === 'MERGED').length,
);
const milestonePct = computed(() =>
  activeMilestones.value.length > 0
    ? Math.round((doneMilestonesCount.value / activeMilestones.value.length) * 100)
    : 0,
);
const historicalMilestonesCount = computed(
  () => (store.currentProject?.milestones ?? []).length - activeMilestones.value.filter((m) => m.state !== 'SUCCEEDED' && m.state !== 'DONE' && m.state !== 'MERGED').length,
);
const visibleMilestones = computed(() => {
  const all = store.currentProject?.milestones ?? [];
  const filtered = showHistoricalMilestones.value
    ? all
    : all.filter((m) => m.state !== 'SUPERSEDED' && m.state !== 'CANCELLED');
  return [...filtered].sort((a, b) => statePriority(a.state) - statePriority(b.state));
});
</script>

<template>
  <aside v-if="store.currentProject" class="orch-inspector">
    <div class="inspector-head">
      <div class="head-left">
        <strong class="head-title">{{ t('inspector.title') }}</strong>
        <span :class="['live-badge', { running: store.pipelineRunning }]">
          <span class="live-dot"></span>
          {{ store.pipelineRunning ? 'LIVE · RUN' : `LIVE #${store.lastPushSeq}` }}
        </span>
      </div>
      <div class="head-actions">
        <button class="btn-xs" :title="t('inspector.openWatchTooltip')" @click="store.openMdiTab('watch', t('tabs.watch'))">
          {{ t('inspector.activeWatchBtn') }}
        </button>
        <button class="btn-xs" :title="t('inspectorChat.title')" @click="store.openMdiTab('inspector', t('tabs.inspector'))">
          {{ t('inspectorChat.diagnoseBtn') }}
        </button>
        <button class="btn-xs" :title="t('inspector.refreshTooltip')" @click="store.refreshProjectInspector()">↻</button>
      </div>
    </div>

    <!-- Live Progress Summary Card -->
    <section class="progress-overview-card" data-testid="inspector-progress-bar">
      <div class="progress-card-title">{{ t('inspector.progressTitle') }}</div>
      <div class="progress-row">
        <div class="progress-meta">
          <span>{{ t('inspector.checklists', { done: doneChecklistsCount, total: activeChecklists.length }) }}</span>
          <strong>{{ checklistPct }}%</strong>
        </div>
        <div class="progress-track">
          <div class="progress-fill fill-ok" :style="{ width: `${checklistPct}%` }"></div>
        </div>
      </div>
      <div class="progress-row">
        <div class="progress-meta">
          <span>{{ t('inspector.milestones', { count: activeMilestones.length }) }} · {{ doneMilestonesCount }}/{{ activeMilestones.length }}</span>
          <strong>{{ milestonePct }}%</strong>
        </div>
        <div class="progress-track">
          <div class="progress-fill fill-info" :style="{ width: `${milestonePct}%` }"></div>
        </div>
      </div>
    </section>

    <div v-if="activeSessions.length > 0" class="inspector-section">
      <div class="inspector-label">{{ t('inspector.liveActivity', { count: activeSessions.length }) }}</div>
      <div
        v-for="s in activeSessions"
        :key="s.sessionId"
        :class="['inspect-card', 'live-session-card', `tone-${stateTone(s.state)}`]"
        @click="store.openObserverForSession(s.sessionId)"
      >
        <div class="inspect-card-head">
          <span class="card-title-inline">
            <strong>{{ s.role }}</strong>
            <code class="model-chip">{{ s.modelId }}</code>
          </span>
          <span :class="['pill', pillClass(s.state)]">{{ s.state }}</span>
        </div>
        <div class="inspect-detail">
          <div>epoch <code>#{{ s.contextEpoch ?? 1 }}</code> · compact <code>{{ s.compactionCount ?? 0 }}</code></div>
          <div v-if="s.toolInputAt && !store.currentProject?.stopped" class="tool-input-activity">
            {{ t('inspector.toolInput', { time: new Date(s.toolInputAt).toLocaleTimeString(store.locale) }) }}
          </div>
          <div
            v-if="s.events.length > 0"
            class="last-ev-line"
            :title="t('detail.openDetailTooltip')"
            @click.stop="store.openActivityDetail(s.sessionId, s.events[s.events.length - 1]!.seq, s.events[s.events.length - 1]!.title)"
          >
            {{ s.events[s.events.length - 1]?.title }}
          </div>
        </div>
      </div>
    </div>

    <div class="inspector-section">
      <div class="inspector-label label-row">
        <span>{{ t('inspector.checklists', { done: doneChecklistsCount, total: activeChecklists.length }) }}</span>
        <button
          v-if="historicalChecklistsCount > 0"
          class="btn-xs"
          @click="showHistoricalChecklists = !showHistoricalChecklists"
        >
          {{ showHistoricalChecklists ? t('inspector.hideHistorical') : t('inspector.showHistorical', { count: historicalChecklistsCount }) }}
        </button>
      </div>
      <div
        v-for="c in visibleChecklists"
        :key="c.id"
        :class="['inspect-card', `tone-${stateTone(c.state)}`]"
      >
        <div class="inspect-card-head" @click="expandedChecklists[c.id] = !expandedChecklists[c.id]">
          <span class="card-title-clamp">{{ c.subject }}</span>
          <div class="card-head-right">
            <span :class="['pill', pillClass(c.state)]">{{ c.state }}</span>
            <button class="btn-xs" :title="t('detail.openDetailTooltip')" @click.stop="store.openChecklistDetail(c.id)">↗</button>
          </div>
        </div>
        <span v-if="c.pendingDecisionIds?.length" class="pill pill-warn">{{ t('decision.pending') }} · {{ c.pendingDecisionIds.length }}</span>
        <span v-if="c.rejectedDecisionIds?.length" class="pill pill-danger">{{ t('decision.onHold') }} · {{ c.rejectedDecisionIds.length }}</span>
        <div v-if="expandedChecklists[c.id]" class="inspect-detail">
          <div>id: <code>{{ c.id }}</code> · gen: <code>{{ c.generation }}</code></div>
          <div v-if="c.reasonId">reason: <code>{{ c.reasonId }}</code></div>
          <div v-if="c.activeDocumentRef" class="doc-row-btn">
            <button class="btn-xs" @click="store.openDocumentInPipeline(c.activeDocumentRef)">
              📄 {{ c.activeDocumentRef }}
            </button>
            <div v-if="c.specification" :title="c.specification.sha256">
              {{ t(c.specification.generation === c.generation ? 'inspector.specAuthored' : 'inspector.specOlder',
                { generation: c.specification.generation }) }} · <code>{{ c.specification.sha256.slice(0, 12) }}</code>
            </div>
            <div v-else class="muted-text">{{ t('inspector.specMissing') }}</div>
          </div>
        </div>
      </div>
      <div v-if="store.currentProject.checklists.length === 0" class="muted-text">{{ t('inspector.noChecklists') }}</div>
    </div>

    <div class="inspector-section">
      <div class="inspector-label label-row">
        <span>{{ t('inspector.milestones', { count: activeMilestones.length }) }}</span>
        <button
          v-if="historicalMilestonesCount > 0"
          class="btn-xs"
          @click="showHistoricalMilestones = !showHistoricalMilestones"
        >
          {{ showHistoricalMilestones ? t('inspector.hideHistorical') : t('inspector.showHistorical', { count: historicalMilestonesCount }) }}
        </button>
      </div>
      <div
        v-for="m in visibleMilestones"
        :key="m.id"
        :class="['inspect-card', 'clickable-card', `tone-${stateTone(m.state)}`]"
        :title="t('detail.openDetailTooltip')"
        @click="store.openMilestoneDetail(m.id)"
      >
        <div class="inspect-card-head">
          <span class="card-title-clamp">{{ m.title || m.id }} <span class="rev-tag">(r{{ m.revision }})</span></span>
          <span :class="['pill', pillClass(m.state)]">{{ m.state }}</span>
        </div>
        <span v-if="m.pendingDecisionIds?.length" class="pill pill-warn">{{ t('decision.pending') }} · {{ m.pendingDecisionIds.length }}</span>
        <span v-if="m.rejectedDecisionIds?.length" class="pill pill-danger">{{ t('decision.onHold') }} · {{ m.rejectedDecisionIds.length }}</span>
        <div class="inspect-detail">
          <div>deps: {{ m.dependencyIds.length > 0 ? m.dependencyIds.join(', ') : 'none' }}</div>
          <div v-if="m.assignedModel">model: <code>{{ m.assignedModel }}</code></div>
          <div v-if="m.assignedSessionId">
            exec:
            <button class="btn-xs" @click.stop="store.openObserverForSession(m.assignedSessionId)">
              {{ m.assignedSessionId }}
            </button>
          </div>
          <div v-if="m.reviewVerdict">verdict: <strong>{{ m.reviewVerdict }}</strong></div>
        </div>
      </div>
      <div v-if="store.currentProject.milestones.length === 0" class="muted-text">{{ t('inspector.noMilestones') }}</div>
    </div>

    <section class="inspector-section" data-testid="inspector-token-usage">
      <div class="inspector-label">{{ t('inspector.tokens') }}</div>
      <div class="inspect-card token-card">
        <div class="token-row">
          <span>{{ t('inspector.workLedger') }}</span>
          <strong>{{ tokenLabel(store.currentProject.internalSnapshot.budgetUsedTokens) }}</strong>
        </div>
        <div class="token-heading">{{ t('inspector.sessionTotals', { count: usage.count }) }}</div>
        <div v-for="row in usageRows" :key="row.key" class="token-row">
          <span>
            {{ t(row.key) }}
            <small v-if="row.observed > 0 && row.observed < usage.count">
              {{ t('inspector.tokenCoverage', { observed: row.observed, count: usage.count }) }}
            </small>
          </span>
          <strong>{{ tokenLabel(row.tokens) }}</strong>
        </div>
        <div class="token-scope">{{ t('inspector.tokenScope') }}</div>
      </div>
    </section>

    <div class="inspector-section">
      <div class="inspector-label label-row">
        <span>{{ t('inspector.runtimeState') }}</span>
        <button class="btn-xs" @click="showRawInspectorJson = !showRawInspectorJson">
          {{ showRawInspectorJson ? t('inspector.summaryBtn') : t('inspector.jsonBtn') }}
        </button>
      </div>
      <div v-if="!showRawInspectorJson" class="kv-grid">
        <span>{{ t('inspector.journalSeq') }}</span><code>{{ store.currentProject.internalSnapshot.asOfSeq }}</code>
        <span>{{ t('inspector.safetyEpoch') }}</span><code>{{ store.currentProject.internalSnapshot.safetyEpoch }}</code>
        <span>{{ t('inspector.pendingMut') }}</span><code>{{ store.currentProject.internalSnapshot.pendingMutationsCount }}</code>
        <span>{{ t('inspector.memoryLessons') }}</span><code>{{ store.memorySummary.totalCount ?? store.memorySummary.entries.length }}</code>
        <span>{{ t('inspector.validityEpoch') }}</span><code>{{ store.memorySummary.validityEpoch }}</code>
      </div>
      <pre v-else class="json-pre">{{ JSON.stringify(store.currentProject.internalSnapshot, null, 2) }}</pre>
    </div>
  </aside>
</template>

<style scoped>
.orch-inspector {
  flex: 0 0 clamp(290px, 25vw, 360px);
  min-width: 0;
  overflow-wrap: anywhere;
  background: var(--surface);
  border-left: 1px solid var(--border-strong);
  padding: 14px 16px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
  color: var(--ink);
}
.inspector-head {
  display: flex;
  flex-direction: column;
  gap: 8px;
  border-bottom: 1px solid var(--border);
  padding-bottom: 10px;
}
.head-left { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.head-title { font-size: 16px; color: var(--ink); }
.head-actions { display: flex; gap: 6px; flex-wrap: wrap; }
.live-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11px;
  font-weight: 700;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--ok-soft);
  color: var(--ok);
}
.live-badge.running { background: var(--warn-soft); color: var(--warn); }
.live-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; animation: pulseLive 1.5s ease-in-out infinite; }
@keyframes pulseLive { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }

.progress-overview-card {
  background: var(--surface-alt);
  border: 1px solid var(--border-strong);
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-shadow: var(--card-shadow);
}
.progress-card-title { font-size: 12px; font-weight: 700; color: var(--ink); }
.progress-row { display: flex; flex-direction: column; gap: 4px; }
.progress-meta { display: flex; justify-content: space-between; font-size: 13px; color: var(--ink-muted); }
.progress-meta strong { color: var(--ink); font-variant-numeric: tabular-nums; }
.progress-track { height: 7px; border-radius: 999px; background: var(--border); overflow: hidden; }
.progress-fill { height: 100%; border-radius: 999px; transition: width 0.25s ease; }
.fill-ok { background: var(--ok); }
.fill-info { background: var(--info); }

.inspector-section { display: flex; flex-direction: column; gap: 8px; }
.inspector-label { font-size: 14px; font-weight: 700; color: var(--ink); letter-spacing: 0.01em; }
.label-row { display: flex; justify-content: space-between; align-items: center; gap: 6px; }

.inspect-card {
  border: 1px solid var(--border);
  border-left: 3px solid var(--border-strong);
  border-radius: 8px;
  padding: 9px 10px;
  font-size: 12px;
  background: var(--surface-alt);
  box-shadow: var(--card-shadow);
  transition: border-color 0.15s ease, background 0.15s ease;
}
.inspect-card.tone-live { border-left-color: var(--ok); }
.inspect-card.tone-warn { border-left-color: var(--warn); }
.inspect-card.tone-danger { border-left-color: var(--danger); }
.inspect-card.tone-info { border-left-color: var(--info); }
.inspect-card.tone-muted { border-left-color: var(--border-strong); }
.inspect-card-head > :first-child { min-width: 0; }
.inspect-detail button { max-width: 100%; overflow-wrap: anywhere; }
.live-session-card, .clickable-card { cursor: pointer; }
.live-session-card:hover, .clickable-card:hover { border-color: var(--accent); background: var(--surface); }

.inspect-card-head {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  cursor: pointer;
  font-weight: 600;
  gap: 8px;
}
.card-title-inline { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; font-size: 13px; color: var(--ink); }
.model-chip { font-size: 11px; }
.card-title-clamp {
  font-size: 13px;
  line-height: 1.4;
  color: var(--ink);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
}
.rev-tag { color: var(--ink-muted); font-weight: 500; font-size: 12px; }
.card-head-right { display: flex; gap: 4px; align-items: center; flex-shrink: 0; }
.inspect-detail {
  margin-top: 6px;
  font-size: 12px;
  line-height: 1.45;
  color: var(--ink-muted);
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.doc-row-btn { margin-top: 4px; }
.tool-input-activity { color: var(--ink); overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.last-ev-line {
  color: var(--ink);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  margin-top: 2px;
  cursor: pointer;
  text-decoration: underline;
  text-decoration-color: var(--border-strong);
}
.token-card { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; font-size: 13px; line-height: 1.45; }
.token-heading { border-top: 1px solid var(--border); padding-top: 7px; font-weight: 700; }
.token-row { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 10px; }
.token-row > * { min-width: 0; overflow-wrap: anywhere; }
.token-row strong { margin-inline-start: auto; font-variant-numeric: tabular-nums; }
.token-row small, .token-scope { display: block; font-size: 12px; color: var(--ink-muted); }
.token-scope { margin-top: 2px; word-break: keep-all; overflow-wrap: anywhere; }
.kv-grid {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 6px 10px;
  font-size: 12px;
  color: var(--ink-muted);
  background: var(--surface-alt);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px;
}
.kv-grid code { justify-self: end; font-weight: 600; }
</style>
