<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';
import type { SessionEventKind, SessionTimelineEntry } from '../types/runtime';

const ActiveWatch3DScene = defineAsyncComponent(() => import('./ActiveWatch3DScene.vue'));
const ActiveWatchGraphs = defineAsyncComponent(() => import('./ActiveWatchGraphs.vue'));

const store = useRuntimeStore();
const { t } = useI18n();
const visualMode = ref<'both' | '3d' | 'graphs' | 'compact'>('both');
const feedFilter = ref<'ALL' | SessionEventKind>('ALL');
const followLive = ref(true);
const nowTick = ref(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;

const proj = computed(() => store.currentProject);

const isActiveWork = computed(() => {
  if (store.pipelineRunning) return true;
  return (proj.value?.sessions ?? []).some((s) => !s.archived && s.state === 'RUNNING');
});

const elapsedLabel = computed(() => {
  if (!store.lastLiveUpdateAt) return t('watch.syncWaiting');
  const sec = Math.max(0, Math.floor((nowTick.value - store.lastLiveUpdateAt) / 1000));
  if (sec < 2) return t('watch.justUpdated');
  if (sec < 60) return t('watch.secondsAgo', { sec });
  return t('watch.minutesAgo', { min: Math.floor(sec / 60), sec: sec % 60 });
});

const checklistStats = computed(() => {
  const list = (proj.value?.checklists ?? []).filter((c) => c.state !== 'CANCELLED' && c.state !== 'ARCHIVED');
  const done = list.filter((c) => c.state === 'DONE').length;
  const pct = list.length > 0 ? Math.round((done / list.length) * 100) : 0;
  return { done, total: list.length, pct };
});

const milestoneStats = computed(() => {
  const list = (proj.value?.milestones ?? []).filter((m) => m.state !== 'SUPERSEDED' && m.state !== 'CANCELLED');
  const done = list.filter((m) => m.state === 'SUCCEEDED').length;
  const pct = list.length > 0 ? Math.round((done / list.length) * 100) : 0;
  return { done, total: list.length, pct };
});

const activeSessionsCount = computed(
  () => (proj.value?.sessions ?? []).filter((s) => !s.archived).length,
);

const stageColumns = computed(() => {
  const sessions = proj.value?.sessions ?? [];
  const byRole = (role: SessionTimelineEntry['role']) => sessions.filter((s) => s.role === role);
  const pickOne = (role: SessionTimelineEntry['role']) => {
    const arr = byRole(role);
    return arr.find((s) => s.state === 'RUNNING') ?? arr[arr.length - 1];
  };
  const executors = byRole('executor');
  const activeExecutors = executors.filter((s) => !s.archived);
  const shownExecutors =
    activeExecutors.length > 0 ? activeExecutors : executors.slice(-2);

  return [
    { step: 1, title: t('watch.stageFrontDesk'), role: 'conversation', sessions: [pickOne('conversation')].filter(Boolean) as SessionTimelineEntry[] },
    { step: 2, title: t('watch.stageCoordinator'), role: 'coordinator', sessions: [pickOne('coordinator')].filter(Boolean) as SessionTimelineEntry[] },
    { step: 3, title: t('watch.stageExecutors'), role: 'executor', sessions: shownExecutors },
    { step: 4, title: t('watch.stageReviewer'), role: 'reviewer', sessions: [pickOne('reviewer')].filter(Boolean) as SessionTimelineEntry[] },
    { step: 5, title: t('watch.stageReporter'), role: 'reporter', sessions: [pickOne('reporter')].filter(Boolean) as SessionTimelineEntry[] },
  ];
});

const mergedFeed = computed(() => {
  const sessions = proj.value?.sessions ?? [];
  const items: Array<{
    key: string;
    sessionId: string;
    role: string;
    seq: number;
    kind: SessionEventKind;
    title: string;
    summary: string;
    timestamp: number;
  }> = [];
  for (const s of sessions) {
    for (const ev of s.events) {
      if (feedFilter.value !== 'ALL' && ev.kind !== feedFilter.value) continue;
      items.push({
        key: `${s.sessionId}:${ev.seq}`,
        sessionId: s.sessionId,
        role: s.role,
        seq: ev.seq,
        kind: ev.kind,
        title: ev.title,
        summary: ev.summary,
        timestamp: ev.timestamp,
      });
    }
  }
  items.sort((a, b) => b.timestamp - a.timestamp || b.seq - a.seq);
  return items.slice(0, 60);
});

const CHECKLIST_STAGES = ['NEW', 'DOC', 'EXEC', 'VERIFY', 'DONE'];

function stageIndex(state: string): number {
  const idx = CHECKLIST_STAGES.indexOf(state);
  return idx >= 0 ? idx : state === 'ARCHIVED' ? 4 : 0;
}

function fmtTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function statePillClass(state?: string): string {
  if (!state) return 'pill-muted';
  if (state === 'RUNNING' || state === 'EXEC' || state === 'VERIFY' || state === 'VERIFYING') return 'pill-warn';
  if (state === 'DONE' || state === 'SUCCEEDED' || state === 'PASS') return 'pill-live';
  if (state === 'FAILED' || state === 'FAIL' || state === 'BLOCKED') return 'pill-danger';
  return 'pill-info';
}

function ctxPct(s: SessionTimelineEntry): number {
  const budget = s.workingBudgetTokens || store.appSessionCompactThresholdTokens || 64_000;
  return Math.min(100, Math.round(((s.lastInputTokens || 0) / budget) * 100));
}

function seedWatchState() {
  if (!proj.value) return;
  void store.refreshProjectInspector(proj.value.projectId);
  void store.refreshProjectDocuments(proj.value.projectId);
}

onMounted(() => {
  seedWatchState();
  timer = setInterval(() => {
    nowTick.value = Date.now();
  }, 1000);
});

onUnmounted(() => {
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
});

watch(
  () => proj.value?.projectId,
  () => {
    seedWatchState();
  },
);
</script>

<template>
  <div v-if="proj" class="watch-pane">
    <!-- Live Header & Heartbeat -->
    <header class="watch-header">
      <div>
        <div style="display: flex; align-items: center; gap: 10px; flex-wrap: wrap;">
          <h3 style="margin: 0; font-size: 17px;">{{ t('watch.title') }}</h3>
          <span :class="['live-dot-badge', { active: isActiveWork }]">
            <span class="pulse-dot"></span>
            {{ isActiveWork ? t('watch.liveWorking') : t('watch.liveIdle') }}
          </span>
          <span class="pill pill-muted">push #{{ store.lastPushSeq }}</span>
          <span class="muted-text" style="font-size: 12px;">{{ elapsedLabel }}</span>
        </div>
        <div class="muted-text" style="font-size: 12px; margin-top: 3px;">
          {{ t('watch.subtitle') }}
        </div>
      </div>
      <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
        <button :class="['btn-xs', visualMode === 'both' ? 'btn-active' : '']" @click="visualMode = 'both'">{{ t('watch.modeBoth') }}</button>
        <button :class="['btn-xs', visualMode === '3d' ? 'btn-active' : '']" @click="visualMode = '3d'">{{ t('watch.mode3d') }}</button>
        <button :class="['btn-xs', visualMode === 'graphs' ? 'btn-active' : '']" @click="visualMode = 'graphs'">{{ t('watch.modeGraphs') }}</button>
        <button :class="['btn-xs', visualMode === 'compact' ? 'btn-active' : '']" @click="visualMode = 'compact'">{{ t('watch.modeCompact') }}</button>
        <label class="follow-toggle">
          <input v-model="followLive" type="checkbox" />
          {{ t('watch.followLive') }}
        </label>
        <button class="btn-secondary btn-xs" @click="store.openMdiTab('memory', t('tabs.memory'))">
          {{ t('watch.openMemoryBtn') }}
        </button>
        <button class="btn-secondary btn-xs" @click="store.openMdiTab('pipeline', t('tabs.pipeline'))">
          {{ t('watch.pipelineDetails') }}
        </button>
      </div>
    </header>

    <!-- Overall Progress Strip -->
    <section class="watch-progress-strip">
      <div class="kpi-card">
        <div class="kpi-head">
          <span>{{ t('watch.checklists') }}</span>
          <strong>{{ checklistStats.done }}/{{ checklistStats.total }} ({{ checklistStats.pct }}%)</strong>
        </div>
        <div class="progress-track">
          <div class="progress-fill" :style="{ width: `${checklistStats.pct}%` }"></div>
        </div>
      </div>
      <div class="kpi-card">
        <div class="kpi-head">
          <span>{{ t('watch.milestones') }}</span>
          <strong>{{ milestoneStats.done }}/{{ milestoneStats.total }} ({{ milestoneStats.pct }}%)</strong>
        </div>
        <div class="progress-track">
          <div class="progress-fill accent-alt" :style="{ width: `${milestoneStats.pct}%` }"></div>
        </div>
      </div>
      <div class="kpi-mini-grid">
        <div class="mini-stat"><span>{{ t('watch.active') }}</span><strong>{{ activeSessionsCount }}</strong></div>
        <div class="mini-stat"><span>{{ t('watch.journal') }}</span><strong>#{{ proj.internalSnapshot.asOfSeq }}</strong></div>
        <div class="mini-stat"><span>{{ t('watch.safety') }}</span><strong>e{{ proj.internalSnapshot.safetyEpoch }}</strong></div>
        <div class="mini-stat"><span>{{ t('watch.memory') }}</span><strong>{{ store.memorySummary.totalCount ?? store.memorySummary.entries.length }}</strong></div>
        <div class="mini-stat"><span>{{ t('watch.files') }}</span><strong>{{ store.projectDocuments.length }}</strong></div>
      </div>
    </section>

    <!-- 3D Live Orchestration Topology (Three.js) -->
    <ActiveWatch3DScene v-if="visualMode === 'both' || visualMode === '3d'" />

    <!-- Interactive Graphs (ECharts DAG + Prompt Cache Telemetry) -->
    <ActiveWatchGraphs v-if="visualMode === 'both' || visualMode === 'graphs'" />

    <!-- Live 5-Stage Team & Parallel Workers -->
    <section class="watch-stages">
      <div v-for="col in stageColumns" :key="col.role" class="watch-stage-card">
        <div class="watch-stage-head">
          <span class="stage-badge-num">{{ col.step }}</span>
          <strong>{{ col.title }}</strong>
        </div>
        <div v-if="col.sessions.length > 0" class="stage-workers">
          <div
            v-for="s in col.sessions"
            :key="s.sessionId"
            :class="['worker-card', { running: s.state === 'RUNNING' && !s.archived }]"
            @click="store.openObserverForSession(s.sessionId)"
          >
            <div class="worker-top">
              <code style="font-size: 12px;">{{ s.sessionId.slice(0, 16) }}</code>
              <span :class="['pill', statePillClass(s.archived ? 'ARCHIVED' : s.state)]">
                {{ s.archived ? 'ARCHIVED' : s.state }}
              </span>
            </div>
            <div class="worker-meta">
              <span>{{ s.modelId }}</span>
              <span>e#{{ s.contextEpoch ?? 1 }}</span>
            </div>
            <div class="worker-meta">
              <span>{{ t('watch.reusesLabel') }}: #{{ s.reuseCount ?? 1 }}</span>
              <span>{{ t('watch.cacheLabel') }}: {{ s.cacheHitRatePct ?? 0 }}%</span>
            </div>
            <div class="mini-ctx-track">
              <div class="mini-ctx-fill" :style="{ width: `${ctxPct(s)}%` }"></div>
            </div>
            <div v-if="s.sandboxProfile" class="worker-sandbox">
              sandbox: {{ s.sandboxProfile.backend }} · net:{{ s.sandboxProfile.allowNetwork ? 'on' : 'off' }}
            </div>
            <div v-if="s.events.length > 0" class="worker-last">
              {{ s.events[s.events.length - 1]?.title }}
            </div>
          </div>
        </div>
        <div v-else class="muted-text" style="font-size: 12px; padding: 6px 2px;">
          {{ t('watch.idle') }}
        </div>
      </div>
    </section>

    <!-- Live Merged Activity Feed -->
    <section class="watch-panel">
      <div class="watch-panel-head">
        <strong>{{ t('watch.liveFeed', { count: mergedFeed.length }) }}</strong>
        <div style="display: flex; gap: 4px; flex-wrap: wrap;">
          <button
            v-for="k in (['ALL', 'TOOL', 'MESSAGE', 'COMPACT', 'REVIEW', 'STATE'] as const)"
            :key="k"
            :class="['btn-xs', feedFilter === k ? 'btn-active' : '']"
            @click="feedFilter = k"
          >
            {{ k }}
          </button>
        </div>
      </div>
      <div class="watch-feed">
        <div
          v-for="ev in mergedFeed"
          :key="ev.key"
          class="watch-feed-row clickable-item"
          :title="t('detail.openDetailTooltip')"
          @click="store.openActivityDetail(ev.sessionId, ev.seq, ev.title)"
        >
          <code class="feed-time">{{ fmtTime(ev.timestamp) }}</code>
          <span class="pill pill-info feed-role">{{ ev.role }}</span>
          <span :class="['pill', ev.kind === 'COMPACT' ? 'pill-warn' : ev.kind === 'REVIEW' ? 'pill-live' : 'pill-muted']">
            {{ ev.kind }}
          </span>
          <button class="feed-session-link" @click.stop="store.openObserverForSession(ev.sessionId)">
            {{ ev.sessionId.slice(0, 14) }}
          </button>
          <div class="feed-text">
            <strong>{{ ev.title }}</strong>
            <span class="muted-text"> — {{ ev.summary }}</span>
          </div>
        </div>
        <div v-if="mergedFeed.length === 0" class="muted-text" style="padding: 12px;">
          {{ t('watch.noEvents') }}
        </div>
      </div>
    </section>

    <!-- Bottom Split: Checklists/Milestones Tracker & Recent Artifacts/Memory -->
    <section class="watch-bottom-grid">
      <div class="watch-panel">
        <div class="watch-panel-head">
          <strong>{{ t('watch.checklistMilestoneProgress') }}</strong>
        </div>
        <div class="tracker-list">
          <div
            v-for="c in proj.checklists"
            :key="c.id"
            class="tracker-card clickable-item"
            :title="t('detail.openDetailTooltip')"
            @click="store.openChecklistDetail(c.id)"
          >
            <div class="tracker-top">
              <span style="font-weight: 600;">{{ c.subject }}</span>
              <span :class="['pill', statePillClass(c.state)]">{{ c.state }}</span>
            </div>
            <div class="stage-dots">
              <span
                v-for="(st, idx) in CHECKLIST_STAGES"
                :key="st"
                :class="['stage-dot', { reached: idx <= stageIndex(c.state) }]"
              >
                {{ st }}
              </span>
            </div>
            <div v-if="c.activeDocumentRef" style="margin-top: 4px;">
              <button class="btn-link" @click.stop="store.openDocumentInPipeline(c.activeDocumentRef)">
                📄 {{ c.activeDocumentRef }}
              </button>
            </div>
          </div>
          <div
            v-for="m in proj.milestones"
            :key="m.id"
            class="tracker-card milestone clickable-item"
            :title="t('detail.openDetailTooltip')"
            @click="store.openMilestoneDetail(m.id)"
          >
            <div class="tracker-top">
              <span style="font-weight: 600;">{{ m.title || m.id }} (r{{ m.revision }})</span>
              <span :class="['pill', statePillClass(m.state)]">{{ m.state }}</span>
            </div>
            <div class="muted-text" style="font-size: 12px; display: flex; flex-wrap: wrap; gap: 8px; margin-top: 3px;">
              <span v-if="m.assignedModel">model: <code>{{ m.assignedModel }}</code></span>
              <span v-if="m.reviewVerdict">verdict: <strong>{{ m.reviewVerdict }}</strong></span>
              <span v-if="m.dependencyIds.length">deps: <code>{{ m.dependencyIds.join(', ') }}</code></span>
            </div>
          </div>
          <div v-if="proj.checklists.length === 0 && proj.milestones.length === 0" class="muted-text">
            {{ t('watch.noChecklistsMilestones') }}
          </div>
        </div>
      </div>

      <div class="watch-panel">
        <div class="watch-panel-head">
          <strong>{{ t('watch.recentArtifactsMemory') }}</strong>
        </div>
        <div class="artifact-quick-list">
          <div
            v-for="d in store.projectDocuments.slice(0, 8)"
            :key="d.path"
            class="artifact-quick-row"
            @click="store.openDocumentInPipeline(d.path)"
          >
            <span class="pill pill-muted" style="font-size: 12px;">{{ d.category }}</span>
            <span class="artifact-path">{{ d.path }}</span>
          </div>
          <div v-if="store.projectDocuments.length === 0" class="muted-text" style="font-size: 12px;">
            {{ t('watch.noArtifacts') }}
          </div>
        </div>
        <div class="memory-mini">
          <div class="muted-text" style="font-size: 12px; font-weight: 700; margin-bottom: 4px;">
            {{ t('watch.adaptiveMemoryEpoch', { epoch: store.memorySummary.validityEpoch }) }}
          </div>
          <div v-for="me in store.memorySummary.entries.slice(-3).reverse()" :key="me.id" class="memory-mini-row">
            <span class="pill pill-info" style="font-size: 12px;">{{ me.kind }}</span>
            <span>{{ me.content }}</span>
          </div>
          <div v-if="store.memorySummary.entries.length === 0" class="muted-text" style="font-size: 12px;">
            {{ t('watch.noMemoryLessons') }}
          </div>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.watch-pane {
  container-type: inline-size;
  min-width: 0;
  overflow-wrap: anywhere;
  padding: 16px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 14px;
  height: 100%;
  width: 100%;
}
.watch-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-bottom: 1px solid var(--border);
  padding-bottom: 10px;
  gap: 12px;
  flex-wrap: wrap;
}
.live-dot-badge {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 700;
  padding: 3px 9px;
  border-radius: 999px;
  background: var(--surface-alt);
  border: 1px solid var(--border);
  color: var(--ink-muted);
}
.live-dot-badge.active {
  background: #ecfdf5;
  border-color: #10b981;
  color: #047857;
}
.pulse-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #10b981;
  animation: watchPulse 1.6s ease-in-out infinite;
}
@keyframes watchPulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: 0.45; transform: scale(0.82); }
}
.follow-toggle {
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--ink-muted);
  cursor: pointer;
}
.watch-progress-strip {
  display: grid;
  grid-template-columns: 1fr 1fr auto;
  gap: 10px;
  align-items: stretch;
}
.kpi-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.kpi-head {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  justify-content: space-between;
  font-size: 13px;
}
.progress-track {
  height: 8px;
  border-radius: 6px;
  background: var(--surface-alt);
  overflow: hidden;
}
.progress-fill {
  height: 100%;
  background: var(--accent, #4f46e5);
  transition: width 0.25s ease;
}
.progress-fill.accent-alt {
  background: #10b981;
}
.kpi-mini-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(58px, 1fr));
  gap: 6px;
}
.mini-stat {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 6px 8px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  font-size: 12px;
}
.mini-stat span { color: var(--ink-muted); font-size: 12px; }
.mini-stat strong { font-size: 15px; font-variant-numeric: tabular-nums; }
.watch-stages {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 155px), 1fr));
  gap: 10px;
}
.watch-stage-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 9px;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.watch-stage-head {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
}
.stage-badge-num {
  width: 20px;
  height: 20px;
  border-radius: 50%;
  background: var(--accent-soft, #eef2ff);
  color: var(--accent, #4f46e5);
  font-weight: 700;
  font-size: 12px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}
.stage-workers {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.worker-card {
  background: var(--surface-alt);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 7px;
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
}
.worker-card.running {
  border-color: #f59e0b;
  box-shadow: 0 0 0 1px rgba(245, 158, 11, 0.25);
}
.worker-top, .worker-meta {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 4px;
}
.worker-meta { color: var(--ink-muted); font-size: 12px; }
.mini-ctx-track { height: 4px; background: var(--border); border-radius: 3px; overflow: hidden; }
.mini-ctx-fill { height: 100%; background: var(--accent, #4f46e5); }
.worker-sandbox { font-size: 12px; color: var(--ink-muted); }
.worker-last { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--ink); font-weight: 500; }
.watch-panel {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.watch-panel-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 13px;
  gap: 8px;
  flex-wrap: wrap;
}
.watch-feed {
  max-height: 240px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.watch-feed-row {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  padding: 5px 8px;
  border-radius: 6px;
  background: var(--surface-alt);
  border: 1px solid var(--border);
}
.feed-time { color: var(--ink-muted); font-size: 12px; flex-shrink: 0; }
.feed-role { flex-shrink: 0; }
.feed-session-link {
  background: none;
  border: none;
  padding: 0;
  color: var(--accent, #4f46e5);
  cursor: pointer;
  font-family: monospace;
  font-size: 12px;
  flex-shrink: 0;
  text-decoration: underline;
}
.feed-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
}
.watch-bottom-grid {
  display: grid;
  grid-template-columns: 1.2fr 1fr;
  gap: 12px;
}
@container (max-width: 760px) {
  .watch-progress-strip { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .kpi-mini-grid { grid-column: 1 / -1; grid-template-columns: repeat(5, minmax(0, 1fr)); }
  .mini-stat { padding-inline: 3px; }
  .watch-bottom-grid { grid-template-columns: minmax(0, 1fr); }
}
@container (max-width: 350px) {
  .watch-progress-strip { grid-template-columns: 1fr; }
  .kpi-mini-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
.tracker-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 240px;
  overflow-y: auto;
}
.tracker-card {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 7px 9px;
  background: var(--surface-alt);
  font-size: 12px;
}
.tracker-card.milestone {
  border-left: 3px solid var(--accent, #4f46e5);
}
.tracker-top {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
}
.stage-dots {
  display: flex;
  gap: 4px;
  margin-top: 5px;
  flex-wrap: wrap;
}
.stage-dot {
  font-size: 12px;
  padding: 1px 5px;
  border-radius: 4px;
  border: 1px solid var(--border);
  color: var(--ink-muted);
}
.stage-dot.reached {
  background: var(--accent-soft, #eef2ff);
  border-color: var(--accent, #4f46e5);
  color: var(--accent, #4f46e5);
  font-weight: 700;
}
.artifact-quick-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  max-height: 120px;
  overflow-y: auto;
}
.artifact-quick-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 6px;
  font-size: 12px;
  border-radius: 6px;
  cursor: pointer;
  background: var(--surface-alt);
  border: 1px solid var(--border);
}
.artifact-path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.memory-mini {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px dashed var(--border);
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.memory-mini-row {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  font-size: 12px;
}
.btn-active { background: var(--accent); color: var(--on-accent); }
.clickable-item { cursor: pointer; }
.clickable-item:hover { border-color: var(--accent, #4f46e5); }
.btn-link { background: none; border: none; color: var(--accent, #4f46e5); cursor: pointer; padding: 0; font-size: 12px; text-decoration: underline; }
.pill-warn { background: #fef3c7; color: #92400e; }
.pill-danger { background: #fee2e2; color: #991b1b; }
</style>
