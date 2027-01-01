<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';

const store = useRuntimeStore();
const { t } = useI18n();
const expandedChecklists = ref<Record<string, boolean>>({});
const showRawInspectorJson = ref(false);

const activeSessions = computed(() =>
  (store.currentProject?.sessions ?? []).filter((s) => !s.archived),
);
</script>

<template>
  <aside v-if="store.currentProject" class="orch-inspector">
    <div class="inspector-head">
      <div style="display: flex; align-items: center; gap: 6px;">
        <strong>{{ t('inspector.title') }}</strong>
        <span :class="['live-badge', { running: store.pipelineRunning }]">
          <span class="live-dot"></span>
          {{ store.pipelineRunning ? 'LIVE · RUN' : `LIVE #${store.lastPushSeq}` }}
        </span>
      </div>
      <div style="display: flex; gap: 4px;">
        <button class="btn-xs" :title="t('inspector.openWatchTooltip')" @click="store.openMdiTab('watch', t('tabs.watch'))">
          {{ t('inspector.activeWatchBtn') }}
        </button>
        <button class="btn-xs" :title="t('inspectorChat.title')" @click="store.openMdiTab('inspector', t('tabs.inspector'))">
          {{ t('inspectorChat.diagnoseBtn') }}
        </button>
        <button class="btn-xs" :title="t('inspector.refreshTooltip')" @click="store.refreshProjectInspector()">↻</button>
      </div>
    </div>

    <div v-if="activeSessions.length > 0" class="inspector-section">
      <div class="inspector-label">{{ t('inspector.liveActivity', { count: activeSessions.length }) }}</div>
      <div
        v-for="s in activeSessions"
        :key="s.sessionId"
        class="inspect-card live-session-card"
        @click="store.openObserverForSession(s.sessionId)"
      >
        <div class="inspect-card-head">
          <span>{{ s.role }} · <code>{{ s.modelId }}</code></span>
          <span :class="['pill', s.state === 'RUNNING' ? 'pill-warn' : 'pill-muted']">{{ s.state }}</span>
        </div>
        <div class="inspect-detail">
          <div>epoch: <code>#{{ s.contextEpoch ?? 1 }}</code> · compact: <code>{{ s.compactionCount ?? 0 }}</code></div>
          <div
            v-if="s.events.length > 0"
            class="last-ev-line"
            style="cursor: pointer; text-decoration: underline;"
            :title="t('detail.openDetailTooltip')"
            @click.stop="store.openActivityDetail(s.sessionId, s.events[s.events.length - 1]!.seq, s.events[s.events.length - 1]!.title)"
          >
            {{ s.events[s.events.length - 1]?.title }}
          </div>
        </div>
      </div>
    </div>

    <div class="inspector-section">
      <div class="inspector-label">
        {{ t('inspector.checklists', { done: store.currentProject.checklists.filter((c) => c.state === 'DONE').length, total: store.currentProject.checklists.length }) }}
      </div>
      <div v-for="c in store.currentProject.checklists" :key="c.id" class="inspect-card">
        <div class="inspect-card-head" @click="expandedChecklists[c.id] = !expandedChecklists[c.id]">
          <span style="overflow: hidden; text-overflow: ellipsis;">{{ c.subject }}</span>
          <div style="display: flex; gap: 4px; align-items: center;">
            <span :class="['pill', c.state === 'DONE' ? 'pill-live' : 'pill-info']">{{ c.state }}</span>
            <button class="btn-xs" :title="t('detail.openDetailTooltip')" @click.stop="store.openChecklistDetail(c.id)">↗</button>
          </div>
        </div>
        <div v-if="expandedChecklists[c.id]" class="inspect-detail">
          <div>id: <code>{{ c.id }}</code> · gen: <code>{{ c.generation }}</code></div>
          <div v-if="c.reasonId">reason: <code>{{ c.reasonId }}</code></div>
          <div v-if="c.activeDocumentRef">
            doc:
            <button class="btn-xs" @click="store.openDocumentInPipeline(c.activeDocumentRef)">
              {{ c.activeDocumentRef }}
            </button>
          </div>
        </div>
      </div>
      <div v-if="store.currentProject.checklists.length === 0" class="muted-text">{{ t('inspector.noChecklists') }}</div>
    </div>

    <div class="inspector-section">
      <div class="inspector-label">{{ t('inspector.milestones', { count: store.currentProject.milestones.length }) }}</div>
      <div
        v-for="m in store.currentProject.milestones"
        :key="m.id"
        class="inspect-card"
        style="cursor: pointer;"
        :title="t('detail.openDetailTooltip')"
        @click="store.openMilestoneDetail(m.id)"
      >
        <div class="inspect-card-head">
          <span>{{ m.title || m.id }} (r{{ m.revision }})</span>
          <span class="pill pill-muted">{{ m.state }}</span>
        </div>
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

    <div class="inspector-section">
      <div class="inspector-label" style="display: flex; justify-content: space-between;">
        <span>{{ t('inspector.runtimeState') }}</span>
        <button class="btn-xs" @click="showRawInspectorJson = !showRawInspectorJson">
          {{ showRawInspectorJson ? t('inspector.summaryBtn') : t('inspector.jsonBtn') }}
        </button>
      </div>
      <div v-if="!showRawInspectorJson" class="kv-grid">
        <span>{{ t('inspector.journalSeq') }}</span><code>{{ store.currentProject.internalSnapshot.asOfSeq }}</code>
        <span>{{ t('inspector.safetyEpoch') }}</span><code>{{ store.currentProject.internalSnapshot.safetyEpoch }}</code>
        <span>{{ t('inspector.pendingMut') }}</span><code>{{ store.currentProject.internalSnapshot.pendingMutationsCount }}</code>
        <span>{{ t('inspector.budgetUsed') }}</span><code>{{ store.currentProject.internalSnapshot.budgetUsedTokens }} tok</code>
        <span>{{ t('inspector.memoryLessons') }}</span><code>{{ store.memorySummary.entries.length }}</code>
        <span>{{ t('inspector.validityEpoch') }}</span><code>{{ store.memorySummary.validityEpoch }}</code>
      </div>
      <pre v-else class="json-pre">{{ JSON.stringify(store.currentProject.internalSnapshot, null, 2) }}</pre>
    </div>
  </aside>
</template>

<style scoped>
.orch-inspector { width: 300px; background: var(--surface); border-left: 1px solid var(--border); padding: 14px; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; }
.inspector-head { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--border); padding-bottom: 8px; gap: 6px; }
.live-badge { display: inline-flex; align-items: center; gap: 4px; font-size: 10px; font-weight: 700; padding: 2px 6px; border-radius: 999px; background: #ecfdf5; color: #047857; border: 1px solid #a7f3d0; }
.live-badge.running { background: #fef3c7; color: #92400e; border-color: #fcd34d; }
.live-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; animation: pulseLive 1.5s ease-in-out infinite; }
@keyframes pulseLive { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
.inspector-section { display: flex; flex-direction: column; gap: 6px; }
.inspector-label { font-size: 12px; font-weight: 700; color: var(--ink-muted); }
.inspect-card { border: 1px solid var(--border); border-radius: 8px; padding: 7px 9px; font-size: 12px; background: var(--surface-alt); }
.live-session-card { cursor: pointer; }
.live-session-card:hover { border-color: var(--accent, #4f46e5); }
.inspect-card-head { display: flex; justify-content: space-between; align-items: center; cursor: pointer; font-weight: 600; gap: 6px; }
.inspect-detail { margin-top: 6px; font-size: 11px; color: var(--ink-muted); }
.last-ev-line { color: var(--ink); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px; }
.kv-grid { display: grid; grid-template-columns: 1fr auto; gap: 4px 8px; font-size: 12px; }
.pill-warn { background: #fef3c7; color: #92400e; }
</style>
