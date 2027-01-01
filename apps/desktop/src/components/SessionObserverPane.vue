<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from '../i18n';
import { type SessionEventKind, useRuntimeStore } from '../stores/runtime';

const props = defineProps<{ sessionId?: string }>();
const store = useRuntimeStore();
const { t } = useI18n();

const observerKindFilter = ref<'ALL' | SessionEventKind>('ALL');
const observerArchiveFilter = ref<'ALL' | 'ACTIVE' | 'ARCHIVED'>('ALL');
const observerSearch = ref('');
const expandedEventSeqs = ref<Record<number, boolean>>({});
const compacting = ref(false);
const showCompactionCard = ref(true);

function contextUsagePct(s: { lastInputTokens?: number; workingBudgetTokens?: number }): number {
  const budget = s.workingBudgetTokens || 64_000;
  const used = s.lastInputTokens || 0;
  return Math.min(100, Math.round((used / budget) * 100));
}

async function runCompact(sessionId: string) {
  compacting.value = true;
  try {
    await store.compactSession(sessionId);
  } finally {
    compacting.value = false;
  }
}

function getFilteredSessions() {
  const proj = store.currentProject;
  if (!proj) return [];
  return proj.sessions.filter((s) => {
    if (observerArchiveFilter.value === 'ACTIVE') return !s.archived;
    if (observerArchiveFilter.value === 'ARCHIVED') return s.archived;
    return true;
  });
}

function getSessionById() {
  const proj = store.currentProject;
  if (!proj) return null;
  const targetId = props.sessionId ?? store.selectedObserverSessionId;
  return proj.sessions.find((s) => s.sessionId === targetId) ?? null;
}

function getObserverEvents() {
  const sess = getSessionById();
  if (!sess) return [];
  const q = observerSearch.value.trim().toLowerCase();
  return sess.events.filter((ev) => {
    if (observerKindFilter.value !== 'ALL' && ev.kind !== observerKindFilter.value) return false;
    if (q) {
      return (
        ev.title.toLowerCase().includes(q) ||
        ev.summary.toLowerCase().includes(q) ||
        JSON.stringify(ev.detail ?? '').toLowerCase().includes(q)
      );
    }
    return true;
  });
}
</script>

<template>
  <div v-if="store.currentProject" class="observer-layout">
    <div v-if="!props.sessionId" class="observer-list-pane">
      <div class="observer-toolbar">
        <strong>{{ t('observer.sessionsTitle', { count: store.currentProject.sessions.length }) }}</strong>
        <select v-model="observerArchiveFilter" class="select-light" style="font-size: 12px; padding: 4px 6px;">
          <option value="ALL">{{ t('observer.filterAll') }}</option>
          <option value="ACTIVE">{{ t('observer.filterActive') }}</option>
          <option value="ARCHIVED">{{ t('observer.filterArchived') }}</option>
        </select>
        <button type="button" class="btn-secondary btn-xs" @click="store.reassignSessionDefaultModels(false)">
          {{ t('observer.reassignBtn') }}
        </button>
      </div>
      <div class="session-cards">
        <div
          v-for="s in getFilteredSessions()"
          :key="s.sessionId"
          :class="['session-card', { active: store.selectedObserverSessionId === s.sessionId }]"
          @click="store.selectedObserverSessionId = s.sessionId"
        >
          <div class="session-card-top">
            <strong>{{ s.sessionId }}</strong>
            <span :class="['pill', s.archived ? 'pill-muted' : 'pill-info']">
              {{ s.role }}{{ s.archived ? ' · archived' : '' }}
            </span>
          </div>
          <div class="session-card-sub">
            {{ s.modelId }} · {{ s.events.length }} steps · {{ s.state }}
          </div>
          <button
            type="button"
            class="btn-xs"
            style="margin-top: 6px;"
            @click.stop="store.openMdiTab('observer', `${t('tabs.observerShort')}: ${s.sessionId}`, { sessionId: s.sessionId })"
          >
            {{ t('observer.openInTabBtn') }}
          </button>
        </div>
        <div v-if="getFilteredSessions().length === 0" class="empty-hint">
          {{ t('observer.emptyList') }}
        </div>
      </div>
    </div>

    <div class="observer-detail-pane">
      <template v-if="getSessionById()">
        <div class="observer-detail-header">
          <div>
            <h3 style="margin: 0;">
              {{ getSessionById()!.sessionId }}
              <span class="pill pill-info">{{ getSessionById()!.role }}</span>
              <span class="pill pill-muted">{{ getSessionById()!.modelSource }}</span>
              <span
                v-if="getSessionById()!.sandboxProfile"
                class="pill pill-muted"
                :title="getSessionById()!.sandboxProfile!.blastRadiusNote || 'Blast-radius containment sandbox'"
              >
                sandbox: {{ getSessionById()!.sandboxProfile!.backend }} · net:{{ getSessionById()!.sandboxProfile!.allowNetwork ? 'on' : 'off' }}
              </span>
            </h3>
            <div class="muted-text" style="margin-top: 4px;">
              {{ getSessionById()!.modelRationale }}
            </div>
          </div>
          <div class="observer-controls">
            <select
              :value="getSessionById()!.modelId"
              @change="store.setSessionModel(getSessionById()!.sessionId, ($event.target as HTMLSelectElement).value)"
              class="select-light"
            >
              <option v-for="m in store.modelCatalog" :key="m.id" :value="m.id">
                {{ m.id }} ({{ m.tierHint }}{{ m.contextWindowTokens ? ` · ${Math.round(m.contextWindowTokens / 1000)}k` : '' }})
              </option>
            </select>
            <button
              class="btn-secondary btn-xs"
              :disabled="compacting || getSessionById()!.archived"
              @click="runCompact(getSessionById()!.sessionId)"
            >
              {{ compacting ? t('observer.compacting') : t('observer.compactBtn') }}
            </button>
            <button class="btn-secondary btn-xs" @click="store.openInspectorWithPrompt(`Diagnose session ${getSessionById()!.sessionId} (role=${getSessionById()!.role}, state=${getSessionById()!.state}, cache=${getSessionById()!.cacheHitRatePct ?? 0}%) — inspect errors, tool usage, and efficiency.`, `session:${getSessionById()!.sessionId}`)">
              {{ t('inspectorChat.diagnoseBtn') }}
            </button>
            <button class="btn-secondary btn-xs" @click="store.discussInMainChat(getSessionById()!.sessionId)">
              {{ t('observer.discussBtn') }}
            </button>
          </div>
        </div>

        <div class="ctx-status-bar">
          <div class="ctx-status-meta">
            <span><strong>{{ t('observer.epochLabel', { epoch: getSessionById()!.contextEpoch ?? 1 }) }}</strong></span>
            <span>{{ t('observer.compactionsLabel') }} <strong>{{ getSessionById()!.compactionCount ?? 0 }}</strong></span>
            <span>{{ t('watch.reusedTurns') }}: <strong>#{{ getSessionById()!.reuseCount ?? 1 }}</strong></span>
            <span>{{ t('watch.cacheHitRate') }}: <strong>{{ getSessionById()!.cacheHitRatePct ?? 0 }}%</strong> (<code>{{ (getSessionById()!.totalCachedTokens ?? 0).toLocaleString() }}</code> / <code>{{ (getSessionById()!.totalInputTokens ?? 0).toLocaleString() }}</code>)</span>
            <span v-if="getSessionById()!.promptCacheKey">cacheKey: <code>{{ getSessionById()!.promptCacheKey }}</code></span>
            <span>
              {{ t('observer.contextLabel') }} <code>{{ (getSessionById()!.lastInputTokens ?? 0).toLocaleString() }}</code>
              / <code>{{ (getSessionById()!.workingBudgetTokens ?? store.appSessionCompactThresholdTokens).toLocaleString() }}</code> tok
              <template v-if="getSessionById()!.contextWindowTokens">
                (Model: {{ Math.round((getSessionById()!.contextWindowTokens ?? 0) / 1000) }}k)
              </template>
            </span>
          </div>
          <div class="ctx-bar-track">
            <div class="ctx-bar-fill" :style="{ width: `${contextUsagePct(getSessionById()!)}%` }"></div>
          </div>
        </div>

        <div v-if="getSessionById()!.lastCompactionSummary" class="compact-handoff-card">
          <div class="compact-handoff-head" @click="showCompactionCard = !showCompactionCard">
            <strong>
              {{ t('observer.latestCompaction', { from: getSessionById()!.lastCompactionSummary!.fromContextEpoch, to: getSessionById()!.lastCompactionSummary!.toContextEpoch }) }}
            </strong>
            <span class="muted-text">
              {{ getSessionById()!.lastCompactionSummary!.tokensBefore }} → {{ getSessionById()!.lastCompactionSummary!.tokensAfter }} tok
              · {{ getSessionById()!.lastCompactionSummary!.lessonsCommitted }} lesson(s)
              {{ showCompactionCard ? '▾' : '▸' }}
            </span>
          </div>
          <div v-if="showCompactionCard" class="compact-handoff-body">
            <div><strong>{{ t('observer.lastAction') }}</strong> {{ getSessionById()!.lastCompactionSummary!.lastCompletedAction }}</div>
            <div v-if="getSessionById()!.lastCompactionSummary!.completedWork.length > 0">
              <strong>{{ t('observer.completedWork') }}</strong>
              <ul>
                <li v-for="(w, i) in getSessionById()!.lastCompactionSummary!.completedWork" :key="i">{{ w }}</li>
              </ul>
            </div>
            <div v-if="getSessionById()!.lastCompactionSummary!.pendingNextSteps.length > 0">
              <strong>{{ t('observer.pendingNextSteps') }}</strong>
              <ul>
                <li v-for="(n, i) in getSessionById()!.lastCompactionSummary!.pendingNextSteps" :key="i">{{ n }}</li>
              </ul>
            </div>
            <div v-if="getSessionById()!.lastCompactionSummary!.recalledMemoryHighlights.length > 0">
              <strong>{{ t('observer.recalledMemories') }}</strong>
              <ul>
                <li v-for="(m, i) in getSessionById()!.lastCompactionSummary!.recalledMemoryHighlights" :key="i">
                  <code>{{ getSessionById()!.lastCompactionSummary!.recalledMemoryIds[i] ?? 'mem' }}</code> {{ m }}
                </li>
              </ul>
            </div>
          </div>
        </div>

        <div class="observer-filter-bar">
          <select v-model="observerKindFilter" class="select-light">
            <option value="ALL">{{ t('observer.kindAll') }}</option>
            <option value="PROCEDURE">{{ t('observer.kindProcedure') }}</option>
            <option value="MESSAGE">{{ t('observer.kindMessage') }}</option>
            <option value="TOOL">{{ t('observer.kindTool') }}</option>
            <option value="ARTIFACT">{{ t('observer.kindArtifact') }}</option>
            <option value="REVIEW">{{ t('observer.kindReview') }}</option>
            <option value="COMPACT">{{ t('observer.kindCompact') }}</option>
            <option value="STATE">{{ t('observer.kindState') }}</option>
          </select>
          <input v-model="observerSearch" type="text" :placeholder="t('observer.searchPlaceholder')" class="input-light" style="flex: 1;" />
        </div>

        <div class="timeline-feed">
          <div v-for="ev in getObserverEvents()" :key="ev.seq" class="timeline-item">
            <div class="timeline-item-head" @click="expandedEventSeqs[ev.seq] = !expandedEventSeqs[ev.seq]">
              <span class="pill pill-muted">#{{ ev.seq }} {{ ev.kind }}</span>
              <strong>{{ ev.title }}</strong>
              <span class="muted-text" style="margin-left: auto;">{{ expandedEventSeqs[ev.seq] ? '▾' : '▸' }}</span>
            </div>
            <div class="timeline-summary">{{ ev.summary }}</div>
            <pre v-if="expandedEventSeqs[ev.seq] && ev.detail" class="json-pre">{{ JSON.stringify(ev.detail, null, 2) }}</pre>
          </div>
        </div>
      </template>
      <div v-else class="empty-hint" style="padding: 24px;">
        {{ t('observer.emptyDetail') }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.observer-layout { flex: 1; display: flex; flex-wrap: wrap; min-width: 0; min-height: 0; container: observer / inline-size; overflow-wrap: anywhere; }
.observer-list-pane { width: min(255px, 34%); min-width: 0; min-height: 0; border-right: 1px solid var(--border); background: var(--surface); padding: 12px; display: flex; flex-direction: column; gap: 10px; }
.observer-toolbar { display: flex; flex-direction: column; gap: 6px; }
.session-cards { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
.session-card { text-align: left; background: var(--surface-alt); border: 1px solid var(--border); border-radius: 8px; padding: 9px 10px; cursor: pointer; }
.session-card.active { border-color: var(--accent); background: var(--accent-soft); }
.session-card-top { display: flex; justify-content: space-between; align-items: center; font-size: 12px; }
.session-card-sub { font-size: 11px; color: var(--ink-muted); margin-top: 4px; }
.observer-detail-pane { flex: 1; padding: 16px; display: flex; flex-direction: column; gap: 10px; min-width: 0; overflow-y: auto; }
.observer-detail-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; background: var(--surface); padding: 12px 14px; border-radius: 10px; border: 1px solid var(--border); }
.observer-controls { display: flex; gap: 8px; align-items: center; }
.ctx-status-bar { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 8px 12px; display: flex; flex-direction: column; gap: 6px; font-size: 12px; }
.ctx-status-meta { display: flex; flex-wrap: wrap; gap: 14px; align-items: center; }
.ctx-bar-track { height: 6px; background: var(--surface-alt); border-radius: 4px; overflow: hidden; }
.ctx-bar-fill { height: 100%; background: var(--accent, #4f46e5); transition: width 0.2s ease; }
.compact-handoff-card { background: var(--surface); border: 1px solid var(--accent, #4f46e5); border-radius: 8px; padding: 9px 12px; font-size: 12px; }
.compact-handoff-head { display: flex; justify-content: space-between; align-items: center; cursor: pointer; gap: 8px; }
.compact-handoff-body { margin-top: 8px; display: flex; flex-direction: column; gap: 4px; }
.compact-handoff-body ul { margin: 2px 0 0 18px; padding: 0; }
.observer-filter-bar { display: flex; gap: 8px; }
.timeline-feed { display: flex; flex-direction: column; gap: 8px; }
.timeline-item { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; }
.timeline-item-head { display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 13px; }
.timeline-summary { font-size: 13px; color: var(--ink-muted); margin-top: 6px; }
.observer-layout :is(button, input, select, .pill, .timeline-feed, .observer-controls) { min-width: 0; max-width: 100%; }
.observer-layout :is(.pill, button) { white-space: normal; overflow-wrap: anywhere; }
.session-card-top, .observer-detail-header, .observer-controls, .observer-filter-bar,
.timeline-item-head, .compact-handoff-head { flex-wrap: wrap; row-gap: 6px; }
.observer-detail-header > div { min-width: 0; max-width: 100%; }
.observer-controls select { flex: 1 1 150px; }
.observer-filter-bar input { flex-basis: 140px !important; }
.session-card { flex: none; }
.session-card-sub { font-size: 12px; }
@container observer (max-width: 650px) {
  .observer-list-pane { width: 36%; padding: 6px; }
  .observer-detail-pane { padding: 8px; }
  .observer-detail-header, .timeline-item { padding: 8px; }
  .observer-detail-header h3 { font-size: 14px; }
}
@container observer (max-width: 560px) {
  .observer-list-pane { width: 100%; height: 35%; border: 0; border-bottom: 1px solid var(--border); }
  .observer-toolbar { flex-flow: row wrap; align-items: center; }
  .observer-detail-pane { flex: none; width: 100%; height: 65%; }
}
</style>
