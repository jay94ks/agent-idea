<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';
import type { DetailTabKind, SessionTimelineEvent } from '../types/runtime';
import MarkdownContent from './MarkdownContent.vue';
import DecisionLinks from './DecisionLinks.vue';

const props = defineProps<{
  detailKind?: DetailTabKind;
  entityId?: string;
  sessionId?: string;
  eventSeq?: number;
}>();

const store = useRuntimeStore();
const { t } = useI18n();
const docContent = ref('');
const docLoading = ref(false);

const proj = computed(() => store.currentProject);

const checklist = computed(() => {
  if (props.detailKind !== 'checklist' || !props.entityId) return null;
  return proj.value?.checklists.find((c) => c.id === props.entityId) ?? null;
});

const milestone = computed(() => {
  if (props.detailKind !== 'milestone' || !props.entityId) return null;
  return proj.value?.milestones.find((m) => m.id === props.entityId) ?? null;
});

const activitySession = computed(() => {
  if (props.detailKind !== 'activity' || !props.sessionId) return null;
  return proj.value?.sessions.find((s) => s.sessionId === props.sessionId) ?? null;
});

const activityEvent = computed<SessionTimelineEvent | null>(() => {
  if (!activitySession.value || props.eventSeq === undefined) return null;
  return activitySession.value.events.find((e) => e.seq === props.eventSeq) ?? null;
});

const CHECKLIST_STAGES = ['NEW', 'DOC', 'EXEC', 'VERIFY', 'DONE'];
const MILESTONE_STAGES = ['PLANNED', 'RUNNING', 'HANDOFF', 'VERIFYING', 'SUCCEEDED'];

function stageIdx(stages: string[], state?: string): number {
  if (!state) return 0;
  const idx = stages.indexOf(state);
  if (idx >= 0) return idx;
  if (state === 'ARCHIVED') return stages.length - 1;
  return 0;
}

function pillClass(state?: string): string {
  if (!state) return 'pill-muted';
  if (state === 'RUNNING' || state === 'EXEC' || state === 'VERIFY' || state === 'VERIFYING') return 'pill-warn';
  if (state === 'DONE' || state === 'SUCCEEDED' || state === 'PASS') return 'pill-live';
  if (state === 'FAILED' || state === 'FAIL' || state === 'BLOCKED') return 'pill-danger';
  return 'pill-info';
}

function fmtTime(ts?: number): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleString();
}

// Checklist relationships
const linkedMilestones = computed(() => {
  if (!checklist.value || !proj.value) return [];
  const cid = checklist.value.id;
  const direct = proj.value.milestones.filter(
    (m) => m.targetChecklistGenerations && Object.prototype.hasOwnProperty.call(m.targetChecklistGenerations, cid),
  );
  return direct.length > 0 ? direct : proj.value.milestones;
});

const checklistEvents = computed(() => {
  if (!checklist.value || !proj.value) return [];
  const cid = checklist.value.id;
  const msIds = linkedMilestones.value.map((m) => m.id);
  const terms = [cid, ...msIds];
  const rows: Array<{ sessionId: string; role: string; ev: SessionTimelineEvent }> = [];
  for (const s of proj.value.sessions) {
    for (const ev of s.events) {
      const hay = `${ev.title} ${ev.summary} ${JSON.stringify(ev.detail ?? '')}`;
      if (terms.some((term) => term && hay.includes(term))) {
        rows.push({ sessionId: s.sessionId, role: s.role, ev });
      }
    }
  }
  rows.sort((a, b) => b.ev.timestamp - a.ev.timestamp || b.ev.seq - a.ev.seq);
  return rows.slice(0, 40);
});

const checklistMemories = computed(() => {
  if (!checklist.value) return [];
  const cid = checklist.value.id;
  return store.memorySummary.entries
    .filter((me) => me.sourceRefs.includes(cid) || me.content.includes(cid))
    .slice(-12)
    .reverse();
});

// Milestone relationships
const assignedSession = computed(() => {
  if (!milestone.value?.assignedSessionId || !proj.value) return null;
  return proj.value.sessions.find((s) => s.sessionId === milestone.value!.assignedSessionId) ?? null;
});

const upstreamMilestones = computed(() => {
  if (!milestone.value || !proj.value) return [];
  return milestone.value.dependencyIds.map(
    (id) => proj.value!.milestones.find((m) => m.id === id) ?? { id, title: id, state: 'UNKNOWN' },
  );
});

const downstreamMilestones = computed(() => {
  if (!milestone.value || !proj.value) return [];
  const id = milestone.value.id;
  return proj.value.milestones.filter((m) => m.dependencyIds.includes(id));
});

const targetChecklists = computed(() => {
  if (!milestone.value || !proj.value) return [];
  const keys = Object.keys(milestone.value.targetChecklistGenerations ?? {});
  return proj.value.checklists.filter((c) => keys.includes(c.id));
});

const milestoneEvents = computed(() => {
  if (!milestone.value || !proj.value) return [];
  const mid = milestone.value.id;
  const sid = milestone.value.assignedSessionId;
  const rows: Array<{ sessionId: string; role: string; ev: SessionTimelineEvent }> = [];
  for (const s of proj.value.sessions) {
    for (const ev of s.events) {
      const hay = `${ev.title} ${ev.summary} ${JSON.stringify(ev.detail ?? '')}`;
      if (s.sessionId === sid || hay.includes(mid)) {
        rows.push({ sessionId: s.sessionId, role: s.role, ev });
      }
    }
  }
  rows.sort((a, b) => b.ev.timestamp - a.ev.timestamp || b.ev.seq - a.ev.seq);
  return rows.slice(0, 40);
});

// Activity cross-references & surrounding context
const surroundingEvents = computed(() => {
  if (!activitySession.value || props.eventSeq === undefined) return [];
  return activitySession.value.events.filter(
    (e) => e.seq >= props.eventSeq! - 5 && e.seq <= props.eventSeq! + 5,
  );
});

const detectedRefs = computed(() => {
  if (!activityEvent.value || !proj.value) return { checklists: [] as string[], milestones: [] as string[], docs: [] as string[] };
  const hay = `${activityEvent.value.title} ${activityEvent.value.summary} ${JSON.stringify(activityEvent.value.detail ?? '')}`;
  const checklists = proj.value.checklists.filter((c) => hay.includes(c.id)).map((c) => c.id);
  const milestones = proj.value.milestones.filter((m) => hay.includes(m.id)).map((m) => m.id);
  const docMatches = hay.match(/\.agent-idea\/docs\/[^\s"'`,)]+/g) ?? [];
  return {
    checklists: [...new Set(checklists)],
    milestones: [...new Set(milestones)],
    docs: [...new Set(docMatches)],
  };
});

const activeDocPath = computed(() => {
  if (props.detailKind === 'checklist') return checklist.value?.activeDocumentRef ?? '';
  if (props.detailKind === 'milestone') return milestone.value?.handoffRef ?? '';
  return '';
});

async function loadDoc(path: string) {
  if (!path) {
    docContent.value = '';
    return;
  }
  docLoading.value = true;
  try {
    docContent.value = await store.readDocumentContent(path);
  } finally {
    docLoading.value = false;
  }
}

watch(
  activeDocPath,
  (path) => {
    void loadDoc(path);
  },
  { immediate: true },
);
</script>

<template>
  <div v-if="proj" class="detail-pane">
    <!-- CHECKLIST DETAIL -->
    <template v-if="detailKind === 'checklist' && checklist">
      <header class="detail-header">
        <div style="min-width: 0; flex: 1;">
          <div class="detail-kicker">
            <span class="pill pill-info">{{ t('tabs.detailChecklist') }}</span>
            <code>{{ checklist.id }}</code>
            <span class="pill pill-muted">gen {{ checklist.generation }}</span>
            <span v-if="checklist.reasonId" class="pill pill-muted">{{ checklist.reasonId }}</span>
            <span :class="['pill', pillClass(checklist.state)]">{{ checklist.state }}</span>
          </div>
          <h3 class="detail-title">{{ checklist.subject }}</h3>
          <DecisionLinks :item="checklist" />
        </div>
        <div class="detail-actions">
          <button class="btn-secondary btn-xs" @click="store.openMdiTab('pipeline', t('tabs.pipeline'))">
            {{ t('detail.openPipelineBtn') }}
          </button>
          <button class="btn-secondary btn-xs" @click="store.openInspectorWithPrompt(`Diagnose checklist ${checklist.id} (${checklist.subject}) — inspect linked milestones, docs, and activity events.`, `checklist:${checklist.id}`)">
            {{ t('inspectorChat.diagnoseBtn') }}
          </button>
          <button class="btn-primary btn-xs" @click="store.discussInMainChat(checklist.id)">
            {{ t('detail.discussBtn') }}
          </button>
        </div>
      </header>

      <section class="detail-card">
        <div class="section-head">{{ t('detail.lifecycle') }}</div>
        <div class="stepper">
          <div
            v-for="(st, idx) in CHECKLIST_STAGES"
            :key="st"
            :class="['step-node', { reached: idx <= stageIdx(CHECKLIST_STAGES, checklist.state), current: st === checklist.state }]"
          >
            <span class="step-dot">{{ idx + 1 }}</span>
            <span>{{ st }}</span>
          </div>
        </div>
      </section>

      <section class="detail-grid-2">
        <div class="detail-card">
          <div class="section-head" style="display: flex; justify-content: space-between; align-items: center;">
            <span>{{ t('detail.specDocument') }}</span>
            <button
              v-if="checklist.activeDocumentRef"
              class="btn-link"
              @click="store.openDocumentInPipeline(checklist.activeDocumentRef)"
            >
              📄 {{ checklist.activeDocumentRef }}
            </button>
          </div>
          <div v-if="docLoading" class="muted-text">{{ t('detail.loadingDoc') }}</div>
          <div v-else-if="docContent" class="doc-md-box">
            <MarkdownContent :content="docContent" compact />
          </div>
          <div v-else class="muted-text">{{ t('detail.noDocument') }}</div>
        </div>

        <div class="detail-card">
          <div class="section-head">{{ t('detail.linkedMilestones', { count: linkedMilestones.length }) }}</div>
          <div class="item-list">
            <div
              v-for="m in linkedMilestones"
              :key="m.id"
              class="clickable-row"
              @click="store.openMilestoneDetail(m.id)"
            >
              <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                <strong>{{ m.title || m.id }}</strong>
                <span :class="['pill', pillClass(m.state)]">{{ m.state }}</span>
              </div>
              <div class="muted-text" style="font-size: 11px;">
                <code>{{ m.id }}</code> · r{{ m.revision }}
                <span v-if="m.assignedModel"> · {{ m.assignedModel }}</span>
              </div>
            </div>
            <div v-if="linkedMilestones.length === 0" class="muted-text">{{ t('detail.noLinkedMilestones') }}</div>
          </div>
        </div>
      </section>

      <section class="detail-grid-2">
        <div class="detail-card">
          <div class="section-head">{{ t('detail.relatedActivity', { count: checklistEvents.length }) }}</div>
          <div class="item-list tall">
            <div
              v-for="row in checklistEvents"
              :key="`${row.sessionId}:${row.ev.seq}`"
              class="clickable-row"
              @click="store.openActivityDetail(row.sessionId, row.ev.seq, row.ev.title)"
            >
              <div class="row-meta">
                <span class="pill pill-info">{{ row.role }}</span>
                <span class="pill pill-muted">#{{ row.ev.seq }} {{ row.ev.kind }}</span>
                <span class="muted-text" style="margin-left: auto; font-size: 10px;">{{ fmtTime(row.ev.timestamp) }}</span>
              </div>
              <div><strong>{{ row.ev.title }}</strong></div>
              <div class="muted-text" style="font-size: 11px;">{{ row.ev.summary }}</div>
            </div>
            <div v-if="checklistEvents.length === 0" class="muted-text">{{ t('detail.noRelatedActivity') }}</div>
          </div>
        </div>

        <div class="detail-card">
          <div class="section-head">{{ t('detail.relatedMemory', { count: checklistMemories.length }) }}</div>
          <div class="item-list">
            <div v-for="me in checklistMemories" :key="me.id" class="info-row">
              <div class="row-meta">
                <span class="pill pill-info">{{ me.kind }}</span>
                <span class="pill pill-muted">{{ me.validity }}</span>
              </div>
              <div>{{ me.content }}</div>
            </div>
            <div v-if="checklistMemories.length === 0" class="muted-text">{{ t('detail.noRelatedMemory') }}</div>
          </div>
        </div>
      </section>
    </template>

    <!-- MILESTONE DETAIL -->
    <template v-else-if="detailKind === 'milestone' && milestone">
      <header class="detail-header">
        <div style="min-width: 0; flex: 1;">
          <div class="detail-kicker">
            <span class="pill pill-info">{{ t('tabs.detailMilestone') }}</span>
            <code>{{ milestone.id }}</code>
            <span class="pill pill-muted">r{{ milestone.revision }}</span>
            <span class="pill pill-muted">{{ milestone.workGroupId }}</span>
            <span :class="['pill', pillClass(milestone.state)]">{{ milestone.state }}</span>
          </div>
          <h3 class="detail-title">{{ milestone.title || milestone.id }}</h3>
          <DecisionLinks :item="milestone" />
          <div v-if="milestone.description" class="muted-text" style="font-size: 12px; margin-top: 4px;">
            {{ milestone.description }}
          </div>
        </div>
        <div class="detail-actions">
          <button
            v-if="milestone.assignedSessionId"
            class="btn-secondary btn-xs"
            @click="store.openObserverForSession(milestone.assignedSessionId)"
          >
            {{ t('detail.openObserverBtn') }}
          </button>
          <button class="btn-secondary btn-xs" @click="store.openInspectorWithPrompt(`Diagnose milestone ${milestone.id} (${milestone.title || milestone.id}, state=${milestone.state}) — inspect dependencies, verdict, and execution events.`, `milestone:${milestone.id}`)">
            {{ t('inspectorChat.diagnoseBtn') }}
          </button>
          <button class="btn-primary btn-xs" @click="store.discussInMainChat(milestone.id)">
            {{ t('detail.discussBtn') }}
          </button>
        </div>
      </header>

      <section class="detail-card">
        <div class="section-head">{{ t('detail.lifecycle') }}</div>
        <div class="stepper">
          <div
            v-for="(st, idx) in MILESTONE_STAGES"
            :key="st"
            :class="['step-node', { reached: idx <= stageIdx(MILESTONE_STAGES, milestone.state), current: st === milestone.state }]"
          >
            <span class="step-dot">{{ idx + 1 }}</span>
            <span>{{ st }}</span>
          </div>
        </div>
      </section>

      <section class="detail-grid-2">
        <div class="detail-card">
          <div class="section-head">{{ t('detail.assignmentTitle') }}</div>
          <div class="kv-rows">
            <span>{{ t('detail.modelLabel') }}</span>
            <code>{{ milestone.assignedModel ?? '—' }}</code>
            <span>{{ t('detail.sessionLabel') }}</span>
            <button
              v-if="milestone.assignedSessionId"
              class="btn-link"
              @click="store.openObserverForSession(milestone.assignedSessionId)"
            >
              {{ milestone.assignedSessionId }}
              <template v-if="assignedSession">
                ({{ assignedSession.state }} · r#{{ assignedSession.reuseCount ?? 1 }} · cache {{ assignedSession.cacheHitRatePct ?? 0 }}%)
              </template>
            </button>
            <span v-else>—</span>
            <span>{{ t('detail.sandboxLabel') }}</span>
            <code>
              {{ milestone.sandboxProfile?.backend ?? 'default' }}
              · net:{{ milestone.sandboxProfile?.allowNetwork ? 'on' : 'off' }}
            </code>
          </div>
          <div v-if="milestone.modelSelectionRationale" class="muted-text" style="font-size: 11px; margin-top: 8px;">
            {{ milestone.modelSelectionRationale }}
          </div>
        </div>

        <div class="detail-card">
          <div class="section-head">{{ t('detail.reviewVerdict') }}</div>
          <div v-if="milestone.reviewVerdict" style="display: flex; flex-direction: column; gap: 6px;">
            <span :class="['pill', pillClass(milestone.reviewVerdict)]" style="width: fit-content;">
              {{ milestone.reviewVerdict }}
            </span>
            <div>{{ milestone.reviewSummary || '—' }}</div>
          </div>
          <div v-else class="muted-text">{{ t('detail.none') }}</div>

          <div v-if="milestone.acceptanceCriteria && milestone.acceptanceCriteria.length > 0" style="margin-top: 10px;">
            <div class="section-head">{{ t('detail.acceptanceCriteria') }}</div>
            <ul style="margin: 4px 0 0 18px; padding: 0; font-size: 12px;">
              <li v-for="(ac, idx) in milestone.acceptanceCriteria" :key="idx">{{ ac }}</li>
            </ul>
          </div>
        </div>
      </section>

      <section class="detail-grid-2">
        <div class="detail-card">
          <div class="section-head">{{ t('detail.upstreamDeps', { count: upstreamMilestones.length }) }}</div>
          <div class="chip-row">
            <button
              v-for="u in upstreamMilestones"
              :key="u.id"
              class="pill pill-info clickable-pill"
              @click="store.openMilestoneDetail(u.id)"
            >
              {{ u.title || u.id }} · {{ u.state }}
            </button>
            <span v-if="upstreamMilestones.length === 0" class="muted-text">{{ t('detail.none') }}</span>
          </div>

          <div class="section-head" style="margin-top: 10px;">{{ t('detail.downstreamDeps', { count: downstreamMilestones.length }) }}</div>
          <div class="chip-row">
            <button
              v-for="d in downstreamMilestones"
              :key="d.id"
              class="pill pill-info clickable-pill"
              @click="store.openMilestoneDetail(d.id)"
            >
              {{ d.title || d.id }} · {{ d.state }}
            </button>
            <span v-if="downstreamMilestones.length === 0" class="muted-text">{{ t('detail.none') }}</span>
          </div>

          <div class="section-head" style="margin-top: 10px;">{{ t('detail.targetChecklists', { count: targetChecklists.length }) }}</div>
          <div class="chip-row">
            <button
              v-for="c in targetChecklists"
              :key="c.id"
              class="pill pill-live clickable-pill"
              @click="store.openChecklistDetail(c.id)"
            >
              {{ c.subject.slice(0, 28) }} (g{{ c.generation }})
            </button>
            <span v-if="targetChecklists.length === 0" class="muted-text">{{ t('detail.noTargetChecklists') }}</span>
          </div>
        </div>

        <div class="detail-card">
          <div class="section-head" style="display: flex; justify-content: space-between; align-items: center;">
            <span>{{ t('detail.handoffDocument') }}</span>
            <button
              v-if="milestone.handoffRef"
              class="btn-link"
              @click="store.openDocumentInPipeline(milestone.handoffRef)"
            >
              📋 {{ milestone.handoffRef }}
            </button>
          </div>
          <div v-if="docLoading" class="muted-text">{{ t('detail.loadingDoc') }}</div>
          <div v-else-if="docContent" class="doc-md-box">
            <MarkdownContent :content="docContent" compact />
          </div>
          <div v-else class="muted-text">{{ t('detail.noDocument') }}</div>
        </div>
      </section>

      <section class="detail-card">
        <div class="section-head">{{ t('detail.relatedActivity', { count: milestoneEvents.length }) }}</div>
        <div class="item-list tall">
          <div
            v-for="row in milestoneEvents"
            :key="`${row.sessionId}:${row.ev.seq}`"
            class="clickable-row"
            @click="store.openActivityDetail(row.sessionId, row.ev.seq, row.ev.title)"
          >
            <div class="row-meta">
              <span class="pill pill-info">{{ row.role }}</span>
              <span class="pill pill-muted">#{{ row.ev.seq }} {{ row.ev.kind }}</span>
              <span class="muted-text" style="margin-left: auto; font-size: 10px;">{{ fmtTime(row.ev.timestamp) }}</span>
            </div>
            <div><strong>{{ row.ev.title }}</strong></div>
            <div class="muted-text" style="font-size: 11px;">{{ row.ev.summary }}</div>
          </div>
          <div v-if="milestoneEvents.length === 0" class="muted-text">{{ t('detail.noRelatedActivity') }}</div>
        </div>
      </section>
    </template>

    <!-- ACTIVITY DETAIL -->
    <template v-else-if="detailKind === 'activity' && activityEvent && activitySession">
      <header class="detail-header">
        <div style="min-width: 0; flex: 1;">
          <div class="detail-kicker">
            <span class="pill pill-info">{{ t('tabs.detailActivity') }} #{{ activityEvent.seq }}</span>
            <span class="pill pill-muted">{{ activityEvent.kind }}</span>
            <span class="pill pill-live">{{ activitySession.role }}</span>
            <code>{{ activitySession.sessionId }}</code>
            <span class="muted-text" style="font-size: 11px;">{{ fmtTime(activityEvent.timestamp) }}</span>
          </div>
          <h3 class="detail-title">{{ activityEvent.title }}</h3>
        </div>
        <div class="detail-actions">
          <button class="btn-secondary btn-xs" @click="store.openObserverForSession(activitySession.sessionId)">
            {{ t('detail.openObserverBtn') }}
          </button>
          <button class="btn-secondary btn-xs" @click="store.openInspectorWithPrompt(`Diagnose activity ${activitySession.sessionId}#${activityEvent.seq} (${activityEvent.title}) — trace root cause and surrounding events.`, `activity:${activitySession.sessionId}#${activityEvent.seq}`)">
            {{ t('inspectorChat.diagnoseBtn') }}
          </button>
          <button class="btn-primary btn-xs" @click="store.discussInMainChat(`${activitySession.sessionId}#${activityEvent.seq}`)">
            {{ t('detail.discussBtn') }}
          </button>
        </div>
      </header>

      <section class="detail-card">
        <div class="section-head">{{ t('detail.summaryLabel') }}</div>
        <div style="font-size: 13px; line-height: 1.55;">{{ activityEvent.summary }}</div>
        <div class="kv-rows" style="margin-top: 10px;">
          <span>{{ t('detail.modelLabel') }}</span><code>{{ activitySession.modelId }}</code>
          <span>{{ t('detail.sessionLabel') }}</span>
          <code>{{ activitySession.sessionId }} ({{ activitySession.state }} · r#{{ activitySession.reuseCount ?? 1 }} · cache {{ activitySession.cacheHitRatePct ?? 0 }}%)</code>
        </div>
      </section>

      <section v-if="detectedRefs.checklists.length || detectedRefs.milestones.length || detectedRefs.docs.length" class="detail-card">
        <div class="section-head">{{ t('detail.crossRefs') }}</div>
        <div class="chip-row">
          <button
            v-for="cid in detectedRefs.checklists"
            :key="cid"
            class="pill pill-live clickable-pill"
            @click="store.openChecklistDetail(cid)"
          >
            {{ t('tabs.detailChecklist') }}: {{ cid }}
          </button>
          <button
            v-for="mid in detectedRefs.milestones"
            :key="mid"
            class="pill pill-info clickable-pill"
            @click="store.openMilestoneDetail(mid)"
          >
            {{ t('tabs.detailMilestone') }}: {{ mid }}
          </button>
          <button
            v-for="doc in detectedRefs.docs"
            :key="doc"
            class="pill pill-muted clickable-pill"
            @click="store.openDocumentInPipeline(doc)"
          >
            📄 {{ doc }}
          </button>
        </div>
      </section>

      <section v-if="activityEvent.detail !== undefined" class="detail-card">
        <div class="section-head">{{ t('detail.rawDetailLabel') }}</div>
        <pre class="doc-pre">{{ JSON.stringify(activityEvent.detail, null, 2) }}</pre>
      </section>

      <section class="detail-card">
        <div class="section-head">{{ t('detail.surroundingEvents') }}</div>
        <div class="item-list tall">
          <div
            v-for="ev in surroundingEvents"
            :key="ev.seq"
            :class="['clickable-row', { 'active-row': ev.seq === activityEvent.seq }]"
            @click="store.openActivityDetail(activitySession.sessionId, ev.seq, ev.title)"
          >
            <div class="row-meta">
              <span class="pill pill-muted">#{{ ev.seq }} {{ ev.kind }}</span>
              <span v-if="ev.seq === activityEvent.seq" class="pill pill-live">{{ t('detail.currentBadge') }}</span>
              <span class="muted-text" style="margin-left: auto; font-size: 10px;">{{ fmtTime(ev.timestamp) }}</span>
            </div>
            <div><strong>{{ ev.title }}</strong></div>
            <div class="muted-text" style="font-size: 11px;">{{ ev.summary }}</div>
          </div>
        </div>
      </section>
    </template>

    <div v-else class="empty-hint" style="padding: 24px;">
      {{ t('detail.notFound') }}
    </div>
  </div>
</template>

<style scoped>
.detail-pane {
  padding: 16px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  width: 100%;
}
.detail-header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 12px;
  border-bottom: 1px solid var(--border);
  padding-bottom: 10px;
  flex-wrap: wrap;
}
.detail-kicker {
  display: flex;
  gap: 6px;
  align-items: center;
  flex-wrap: wrap;
  margin-bottom: 4px;
}
.detail-title {
  margin: 0;
  font-size: 17px;
  color: var(--ink);
}
.detail-actions {
  display: flex;
  gap: 6px;
  align-items: center;
}
.detail-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.detail-grid-2 {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}
.section-head {
  font-size: 12px;
  font-weight: 700;
  color: var(--ink-muted);
  text-transform: uppercase;
  letter-spacing: 0.03em;
}
.stepper {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.step-node {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  border-radius: 999px;
  font-size: 11px;
  border: 1px solid var(--border);
  background: var(--surface-alt);
  color: var(--ink-muted);
}
.step-node.reached {
  border-color: var(--accent);
  background: var(--accent-soft);
  color: var(--accent);
  font-weight: 600;
}
.step-node.current {
  box-shadow: 0 0 0 2px rgba(79, 70, 229, 0.25);
}
.step-dot {
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--surface);
  border: 1px solid currentColor;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 10px;
}
.kv-rows {
  display: grid;
  grid-template-columns: 110px 1fr;
  gap: 6px 10px;
  font-size: 12px;
  align-items: center;
}
.item-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 220px;
  overflow-y: auto;
}
.item-list.tall {
  max-height: 280px;
}
.clickable-row, .info-row {
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 8px 10px;
  background: var(--surface-alt);
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.clickable-row {
  cursor: pointer;
}
.clickable-row:hover {
  border-color: var(--accent);
}
.clickable-row.active-row {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.row-meta {
  display: flex;
  gap: 5px;
  align-items: center;
  flex-wrap: wrap;
}
.chip-row {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.clickable-pill {
  cursor: pointer;
  border: 1px solid transparent;
}
.clickable-pill:hover {
  border-color: var(--accent);
}
.doc-pre {
  background: var(--surface-alt);
  border: 1px solid var(--border);
  border-radius: 8px;
  padding: 10px;
  font-size: 11px;
  line-height: 1.45;
  white-space: pre-wrap;
  word-break: break-word;
  max-height: 260px;
  overflow-y: auto;
  margin: 0;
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
@media (max-width: 900px) {
  .detail-grid-2 {
    grid-template-columns: 1fr;
  }
}
</style>
