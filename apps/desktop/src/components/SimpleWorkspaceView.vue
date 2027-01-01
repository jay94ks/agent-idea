<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';
import ChatPane from './ChatPane.vue';
import ItemDetailPane from './ItemDetailPane.vue';

const store = useRuntimeStore();
const { t } = useI18n();
const tasksExpanded = ref(false);

const proj = computed(() => store.currentProject);

const activeChecklists = computed(() =>
  (proj.value?.checklists ?? []).filter((c) => c.state !== 'CANCELLED' && c.state !== 'ARCHIVED'),
);
const checklistTotal = computed(() => activeChecklists.value.length);
const checklistDone = computed(() => activeChecklists.value.filter((c) => c.state === 'DONE').length);
const activeMilestones = computed(() =>
  (proj.value?.milestones ?? []).filter((m) => m.state !== 'SUPERSEDED' && m.state !== 'CANCELLED'),
);
const milestoneTotal = computed(() => activeMilestones.value.length);
const milestoneDone = computed(
  () => activeMilestones.value.filter((m) => m.state === 'SUCCEEDED' || m.state === 'DONE' || m.state === 'MERGED').length,
);
const activeWorkers = computed(
  () => proj.value?.sessions.filter((s) => !s.archived && s.state === 'RUNNING').length ?? 0,
);

const progressPct = computed(() => {
  const total = checklistTotal.value + milestoneTotal.value;
  if (total === 0) return 0;
  return Math.round(((checklistDone.value + milestoneDone.value) / total) * 100);
});

async function openInDeep() {
  const target = store.activeDetailTarget;
  await store.setWorkspaceViewMode('deep');
  if (!target) return;
  if (target.detailKind === 'checklist' && target.entityId) {
    store.openChecklistDetail(target.entityId);
  } else if (target.detailKind === 'milestone' && target.entityId) {
    store.openMilestoneDetail(target.entityId);
  } else if (target.detailKind === 'activity' && target.sessionId && typeof target.eventSeq === 'number') {
    store.openActivityDetail(target.sessionId, target.eventSeq, target.title);
  }
}
</script>

<template>
  <div v-if="proj" class="simple-workspace">
    <div class="simple-main-col">
      <section class="simple-status-strip">
        <div class="simple-status-row">
          <div class="simple-status-left">
            <span
              :class="[
                'status-dot',
                {
                  stopped: proj.stopped,
                  working: !proj.stopped && store.pipelineRunning,
                  ready: !proj.stopped && !store.pipelineRunning,
                },
              ]"
            ></span>
            <strong class="simple-status-label">
              {{ proj.stopped ? t('sidebar.stopped') : store.pipelineRunning ? t('simple.working') : t('simple.ready') }}
            </strong>
            <span v-if="checklistTotal > 0" class="pill pill-info">
              {{ t('simple.tasksDone', { done: checklistDone, total: checklistTotal }) }}
            </span>
            <span v-if="milestoneTotal > 0" class="pill pill-muted">
              {{ t('simple.milestonesDone', { done: milestoneDone, total: milestoneTotal }) }}
            </span>
            <span v-if="activeWorkers > 0" class="pill pill-ok">
              {{ t('simple.activeWorkers', { count: activeWorkers }) }}
            </span>
            <span v-if="checklistTotal === 0 && milestoneTotal === 0" class="simple-empty-hint">
              {{ t('simple.emptyHint') }}
            </span>
          </div>

          <div class="simple-status-actions">
            <button
              v-if="checklistTotal > 0 || milestoneTotal > 0"
              type="button"
              class="btn-xs"
              @click="tasksExpanded = !tasksExpanded"
            >
              {{ tasksExpanded ? t('simple.hideTasks') : t('simple.showTasks') }}
            </button>
            <button
              type="button"
              class="btn-xs"
              @click="store.setWorkspaceViewMode('advanced')"
            >
              {{ t('simple.openAdvanced') }}
            </button>
            <button
              type="button"
              class="btn-xs"
              @click="store.setWorkspaceViewMode('deep')"
            >
              {{ t('simple.openDeep') }}
            </button>
          </div>
        </div>

        <div v-if="checklistTotal > 0 || milestoneTotal > 0" class="simple-progress-track">
          <div class="simple-progress-fill" :style="{ width: `${progressPct}%` }"></div>
        </div>

        <div v-if="tasksExpanded && (checklistTotal > 0 || milestoneTotal > 0)" class="simple-chips">
          <button
            v-for="c in proj.checklists"
            :key="c.id"
            type="button"
            class="chip-btn chip-checklist"
            :title="t('detail.openDetailTooltip')"
            @click="store.openChecklistDetail(c.id)"
          >
            {{ c.subject }} · {{ c.state }}
            <span v-if="c.pendingDecisionIds?.length"> · {{ t('decision.pending') }}</span>
            <span v-if="c.rejectedDecisionIds?.length"> · {{ t('decision.onHold') }}</span>
          </button>
          <button
            v-for="m in proj.milestones"
            :key="m.id"
            type="button"
            class="chip-btn chip-milestone"
            :title="t('detail.openDetailTooltip')"
            @click="store.openMilestoneDetail(m.id)"
          >
            {{ m.title || m.id }} · {{ m.state }}
            <span v-if="m.pendingDecisionIds?.length"> · {{ t('decision.pending') }}</span>
            <span v-if="m.rejectedDecisionIds?.length"> · {{ t('decision.onHold') }}</span>
          </button>
        </div>
      </section>

      <div class="simple-chat-wrap">
        <div class="simple-chat-inner">
          <ChatPane :compact="true" />
        </div>
      </div>
    </div>

    <aside
      v-if="store.simpleDetailOpen && store.activeDetailTarget"
      class="simple-detail-sheet"
    >
      <div class="simple-detail-header">
        <strong class="simple-detail-title">{{ store.activeDetailTarget.title || t('simple.detailTitle') }}</strong>
        <div class="simple-detail-actions">
          <button type="button" class="btn-xs" @click="openInDeep">
            {{ t('simple.openInDeep') }}
          </button>
          <button
            type="button"
            class="btn-xs"
            @click="store.closeSimpleDetail()"
          >
            × {{ t('simple.closeDetail') }}
          </button>
        </div>
      </div>
      <div class="simple-detail-body">
        <ItemDetailPane
          :detail-kind="store.activeDetailTarget.detailKind"
          :entity-id="store.activeDetailTarget.entityId"
          :session-id="store.activeDetailTarget.sessionId"
          :event-seq="store.activeDetailTarget.eventSeq"
        />
      </div>
    </aside>
  </div>
</template>

<style scoped>
.simple-workspace { flex: 1; display: flex; min-width: 0; min-height: 0; background: var(--paper); position: relative; }
.simple-main-col { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.simple-status-strip { background: var(--surface); border-bottom: 1px solid var(--border); padding: 10px 20px; display: flex; flex-direction: column; gap: 8px; }
.simple-status-row { max-width: 920px; width: 100%; margin: 0 auto; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.simple-status-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.simple-status-label { font-size: 12px; color: var(--ink); }
.simple-empty-hint { font-size: 12px; color: var(--ink-muted); }
.simple-status-actions { display: flex; align-items: center; gap: 6px; }
.status-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.status-dot.ready { background: #16a34a; }
.status-dot.working { background: var(--accent); box-shadow: 0 0 0 3px var(--accent-soft); }
.status-dot.stopped { background: #dc2626; }
.simple-progress-track { max-width: 920px; width: 100%; margin: 0 auto; height: 4px; border-radius: 999px; background: var(--surface-alt); overflow: hidden; }
.simple-progress-fill { height: 100%; background: var(--accent); transition: width 0.25s ease; }
.simple-chips { max-width: 920px; width: 100%; max-height: 16vh; overflow-y: auto; padding: 5px; margin: 0 auto; display: flex; flex-wrap: wrap; gap: 6px; }
.chip-btn { max-width: 100%; overflow-wrap: anywhere; font-size: 13px; padding: 5px 10px; border-radius: 999px; border: 1px solid var(--border-strong); background: var(--surface-alt); color: var(--ink); cursor: pointer; }
.chip-btn:hover { border-color: var(--accent); color: var(--accent); }
.chip-checklist { background: var(--accent-soft); border-color: transparent; }
.simple-chat-wrap { flex: 1; display: flex; justify-content: center; min-height: 0; min-width: 0; padding: 0 12px; }
.simple-chat-inner { flex: 1; max-width: 920px; width: 100%; display: flex; min-height: 0; min-width: 0; border-left: 1px solid var(--border); border-right: 1px solid var(--border); background: var(--surface); }
.simple-detail-sheet { width: 420px; max-width: 46%; display: flex; flex-direction: column; min-height: 0; border-left: 1px solid var(--border); background: var(--surface); box-shadow: -8px 0 24px rgba(0, 0, 0, 0.08); }
.simple-detail-header { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 10px 12px; border-bottom: 1px solid var(--border); background: var(--surface-alt); }
.simple-detail-title { font-size: 12px; color: var(--ink); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.simple-detail-actions { display: flex; gap: 6px; flex-shrink: 0; }
.simple-detail-body { flex: 1; display: flex; min-height: 0; min-width: 0; overflow: hidden; }
</style>
