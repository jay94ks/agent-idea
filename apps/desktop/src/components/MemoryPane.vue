<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';
import { useMemorySignals } from '../utils/memory-signals';

const store = useRuntimeStore();
const { t, locale } = useI18n();

type MemoryTab = 'all' | 'project-domain' | 'procedures' | 'norms-prefs' | 'signals';
const activeTab = ref<MemoryTab>('all');
const kindFilter = ref<string>('ALL');
const validityFilter = ref<string>('ALL');
const roleFilter = ref<string>('ALL');
const searchQuery = ref('');
const guidanceKind = ref<'norm' | 'preference'>('norm');
const content = ref('');
const guidanceHint = useId();
const pendingRemoval = ref('');
const feedback = ref('');
const failure = ref('');
const pending = computed(() => !!store.currentProject?.memoryGuidancePending);
const valid = computed(() => !!content.value.trim() && content.value.length <= 280 && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]/u.test(content.value));

const TAB_KINDS: Record<Exclude<MemoryTab, 'all' | 'signals'>, string[]> = {
  'project-domain': ['project', 'domain', 'semantic'],
  procedures: ['procedural', 'episodic', 'self_observation'],
  'norms-prefs': ['norm', 'preference', 'social', 'prospective'],
};

const entries = computed(() => store.memorySummary.entries ?? []);
const guidance = computed(() => {
  const recent = entries.value.filter(e => TAB_KINDS['norms-prefs'].includes(e.kind)).reverse();
  const extra = store.memorySummary.guidanceEntries ?? [];
  const seen = new Set(extra.map(e => e.id));
  return [...extra, ...recent.filter(e => !seen.has(e.id))];
});
const visibleEntries = computed(() => activeTab.value === 'norms-prefs' ? guidance.value : entries.value.slice().reverse());

const signals = useMemorySignals();
const activity = computed(() => store.memorySummary.recallActivity ?? []);
const recallCounts = computed(() => ({
  selected: activity.value.length,
  delivered: activity.value.filter(s => s.status === 'delivered' || s.status === 'cited').length,
  cited: activity.value.filter(s => s.status === 'cited').length,
}));
const timeFormat = computed(() => new Intl.DateTimeFormat(locale.value, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
}));

const tabCounts = computed(() => ({
  all: entries.value.length,
  'project-domain': entries.value.filter((e) => TAB_KINDS['project-domain'].includes(e.kind)).length,
  procedures: entries.value.filter((e) => TAB_KINDS.procedures.includes(e.kind)).length,
  'norms-prefs': guidance.value.length,
  signals: activity.value.length || signals.value.length,
}));

const availableKinds = computed(() => {
  const counts = new Map<string, number>();
  for (const e of visibleEntries.value) {
    if (activeTab.value !== 'all' && activeTab.value !== 'signals') {
      if (!TAB_KINDS[activeTab.value].includes(e.kind)) continue;
    }
    counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
  }
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
});

const availableRoles = computed(() => {
  const set = new Set<string>();
  for (const e of visibleEntries.value) {
    if (e.agentId) set.add(e.agentId.split('-')[0] ?? e.agentId);
  }
  return Array.from(set).sort();
});

const filteredEntries = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return visibleEntries.value
    .filter((e) => {
      if (activeTab.value !== 'all' && activeTab.value !== 'signals') {
        if (!TAB_KINDS[activeTab.value].includes(e.kind)) return false;
      }
      if (kindFilter.value !== 'ALL' && e.kind !== kindFilter.value) return false;
      if (validityFilter.value !== 'ALL' && e.validity !== validityFilter.value) return false;
      if (roleFilter.value !== 'ALL') {
        const ownerRole = e.agentId ? e.agentId.split('-')[0] : '';
        if (ownerRole !== roleFilter.value) return false;
      }
      if (q) {
        const hay = `${e.content} ${e.kind} ${(e.sourceRefs ?? []).join(' ')} ${(e.applicableWhen ?? []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
});

const filteredSignals = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return signals.value.filter((s) => {
    if (!q) return true;
    return `${s.type} ${s.content} ${(s.sourceRefs ?? []).join(' ')}`.toLowerCase().includes(q);
  });
});

function selectTab(tab: MemoryTab) {
  activeTab.value = tab;
  kindFilter.value = 'ALL';
  pendingRemoval.value = '';
}

function resetFilters() {
  kindFilter.value = validityFilter.value = roleFilter.value = 'ALL';
  searchQuery.value = '';
}

watch(() => store.currentProject, () => {
  resetFilters();
  guidanceKind.value = 'norm';
  content.value = pendingRemoval.value = feedback.value = failure.value = '';
}, { flush: 'sync' });

async function save(memoryId?: string) {
  const project = store.currentProject;
  if (!project || pending.value || activeTab.value !== 'norms-prefs') return;
  if (memoryId ? memoryId !== pendingRemoval.value : !valid.value || project.stopped) return;
  pendingRemoval.value = feedback.value = failure.value = '';
  const error = await store.changeMemoryGuidance(project.projectId, memoryId
    ? { type: 'MEMORY_REMOVE_GUIDANCE', memoryId }
    : { type: 'MEMORY_ADD_GUIDANCE', kind: guidanceKind.value, content: content.value.trim() });
  if (store.currentProject !== project) return;
  if (error) { failure.value = error; return; }
  if (!memoryId) {
    content.value = '';
    resetFilters();
  }
  feedback.value = memoryId ? 'memory.removed' : 'memory.saved';
}

function kindLabel(kind: string) {
  return kind === 'norm' || kind === 'preference' ? t('memory.' + kind) : kind;
}

function validityClass(v: string): string {
  if (v === 'active') return 'pill-live';
  if (v === 'superseded' || v === 'invalidated') return 'pill-danger';
  return 'pill-muted';
}

function pct(n?: number): string {
  if (typeof n !== 'number') return '—';
  return `${Math.round(n * 100)}%`;
}
</script>

<template>
  <div v-if="store.currentProject" class="memory-pane">
    <header class="memory-header">
      <div>
        <h3 style="margin: 0; font-size: 16px;">{{ t('memory.title') }}</h3>
        <div class="muted-text" style="font-size: 12px; margin-top: 2px;">
          {{ t('memory.subtitle', { epoch: store.memorySummary.validityEpoch }) }}
        </div>
      </div>
      <div class="memory-actions">
        <span class="pill pill-info">{{ t('memory.entriesCount', { count: store.memorySummary.totalCount ?? entries.length }) }}</span>
        <span class="pill pill-warn">{{ t('memory.signalsCount', { count: signals.length }) }}</span>
        <button class="btn-secondary btn-xs" :aria-label="t('memory.refresh')" @click="store.refreshProjectInspector()">↻</button>
      </div>
    </header>

    <!-- Category Tabs -->
    <nav class="memory-tabs">
      <button :class="['mem-tab', { active: activeTab === 'all' }]" @click="selectTab('all')">
        {{ t('memory.tabAll') }} <span class="tab-count">{{ tabCounts.all }}</span>
      </button>
      <button :class="['mem-tab', { active: activeTab === 'project-domain' }]" @click="selectTab('project-domain')">
        {{ t('memory.tabProjectDomain') }} <span class="tab-count">{{ tabCounts['project-domain'] }}</span>
      </button>
      <button :class="['mem-tab', { active: activeTab === 'procedures' }]" @click="selectTab('procedures')">
        {{ t('memory.tabProcedures') }} <span class="tab-count">{{ tabCounts.procedures }}</span>
      </button>
      <button data-memory="guidance" :aria-pressed="activeTab === 'norms-prefs'"
        :class="['mem-tab', { active: activeTab === 'norms-prefs' }]" @click="selectTab('norms-prefs')">
        {{ t('memory.tabNormsPrefs') }} <span class="tab-count">{{ tabCounts['norms-prefs'] }}</span>
      </button>
      <button data-memory="signals" :aria-pressed="activeTab === 'signals'"
        :class="['mem-tab', { active: activeTab === 'signals' }]" @click="selectTab('signals')">
        {{ t('memory.tabSignals') }} <span class="tab-count">{{ tabCounts.signals }}</span>
      </button>
    </nav>

    <form v-if="activeTab === 'norms-prefs'" class="guidance-form" @submit.prevent="save()">
      <div class="memory-actions">
        <strong>{{ t('memory.addTo', { project: store.currentProject.name }) }}</strong>
        <select v-model="guidanceKind" class="select-light" name="guidanceKind"
          :aria-label="t('memory.kind')" :disabled="pending || store.currentProject.stopped">
          <option value="norm">{{ t('memory.norm') }}</option>
          <option value="preference">{{ t('memory.preference') }}</option>
        </select>
      </div>
      <p :id="guidanceHint">{{ t('memory.disclosure') }}</p>
      <textarea v-model="content" name="guidanceContent" class="input-light" rows="2" maxlength="280"
        :aria-label="t('memory.' + guidanceKind)" :aria-describedby="guidanceHint"
        :placeholder="t('memory.' + guidanceKind + 'Hint')" :disabled="pending || store.currentProject.stopped" />
      <div class="memory-actions">
        <small>{{ content.length }} / 280</small>
        <span v-if="store.currentProject.stopped">{{ t('memory.stopped') }}</span>
        <span v-else-if="content.trim() && !valid">{{ t('memory.invalid') }}</span>
        <button class="btn-primary" type="submit" data-memory="add" :disabled="pending || !valid || store.currentProject.stopped">
          {{ t('memory.add') }}
        </button>
      </div>
      <p v-if="failure" role="alert">{{ t(failure) }}</p>
      <p v-else-if="feedback" role="status">{{ t(feedback) }}</p>
    </form>
    <section v-if="activeTab === 'signals'" class="recall-summary" :aria-label="t('memory.recallHistory')">
      <h4>{{ t('memory.recallHistory') }}</h4>
      <dl class="recall-counts">
        <div v-for="(count, stage) in recallCounts" :key="stage">
          <dt>{{ t('memory.stage.' + stage) }}</dt>
          <dd :data-memory-count="stage">{{ count }}</dd>
        </div>
      </dl>
      <p>{{ t('memory.recallExplanation') }}</p>
      <details v-if="activity.length" :key="store.currentProject.projectId" data-memory="activity">
        <summary>{{ t('memory.recallDetails') }}</summary>
        <ol>
          <li v-for="(row, index) in activity" :key="index">
            <strong>{{ t('settings.role.' + row.role) }}</strong>
            <span class="pill" :class="row.status === 'selected' ? 'pill-muted' : 'pill-info'">
              {{ t('memory.status.' + row.status) }}
            </span>
            <code v-if="row.status === 'cited' && row.citedVia">{{ row.citedVia }}</code>
            <time>{{ timeFormat.format(row.citedAt ?? row.deliveredAt ?? row.issuedAt) }}</time>
          </li>
        </ol>
      </details>
      <div class="memory-note">{{ t('memory.signalWindow') }}</div>
    </section>
    <div v-else-if="activeTab === 'norms-prefs'" class="memory-note">{{ t('memory.guidanceWindow') }}</div>
    <div v-else-if="(store.memorySummary.totalCount ?? 0) > entries.length" class="memory-note">
      {{ t('memory.recent', { shown: entries.length, total: store.memorySummary.totalCount ?? 0 }) }}
    </div>

    <!-- Filters -->
    <div v-if="activeTab !== 'signals' || signals.length" class="memory-filters">
      <input
        v-model="searchQuery"
        type="text"
        :placeholder="t(activeTab === 'signals' ? 'memory.signalSearch' : 'memory.searchPlaceholder')"
        :aria-label="t(activeTab === 'signals' ? 'memory.signalSearch' : 'memory.searchPlaceholder')"
        class="input-light"
        style="flex: 1 1 180px; min-width: 0;"
      />
      <select v-if="activeTab !== 'signals'" v-model="validityFilter" :aria-label="t('memory.validityAll')" class="select-light">
        <option value="ALL">{{ t('memory.validityAll') }}</option>
        <option value="active">active</option>
        <option value="historical">historical</option>
        <option value="superseded">superseded</option>
        <option value="invalidated">invalidated</option>
      </select>
      <select v-if="activeTab !== 'signals'" v-model="roleFilter" :aria-label="t('memory.roleAll')" class="select-light">
        <option value="ALL">{{ t('memory.roleAll') }}</option>
        <option v-for="r in availableRoles" :key="r" :value="r">{{ r }}</option>
      </select>
    </div>

    <!-- Exact Kind Sub-Filter Chips -->
    <div v-if="activeTab !== 'signals' && availableKinds.length > 0" class="kind-chips">
      <button
        :class="['btn-xs', kindFilter === 'ALL' ? 'btn-active' : '']"
        @click="kindFilter = 'ALL'"
      >
        {{ t('memory.tabAll') }} ({{ tabCounts[activeTab] }})
      </button>
      <button
        v-for="[kind, cnt] in availableKinds"
        :key="kind"
        :class="['btn-xs', kindFilter === kind ? 'btn-active' : '']"
        @click="kindFilter = kind"
      >
        {{ kindLabel(kind) }} ({{ cnt }})
      </button>
    </div>

    <!-- Agent Memory Heads -->
    <div v-if="activeTab === 'all' && Object.keys(store.memorySummary.heads).length > 0" class="heads-strip">
      <strong style="font-size: 11px;">{{ t('memory.headsTitle') }}:</strong>
      <span v-for="(head, agentId) in store.memorySummary.heads" :key="agentId" class="head-chip">
        <span>{{ agentId.split('-')[0] }}</span>: <code>{{ head }}</code>
      </span>
    </div>

    <!-- Cognitive Signals List -->
    <div v-if="activeTab === 'signals' ? signals.length && !filteredSignals.length : tabCounts[activeTab] && !filteredEntries.length"
      class="memory-actions empty-hint" data-memory="filtered">
      {{ t('memory.filtered') }}
      <button type="button" class="btn-xs" data-memory="clear" @click="resetFilters">{{ t('memory.reset') }}</button>
    </div>
    <section v-else-if="activeTab === 'signals'" class="mem-grid">
      <div v-for="sig in filteredSignals" :key="sig.id" class="mem-card signal-card">
        <div class="mem-card-top">
          <strong v-if="sig.role">{{ t('settings.role.' + sig.role) }}</strong>
          <span class="pill pill-info">{{ sig.status ? t('memory.status.' + sig.status) : sig.type }}</span>
        </div>
        <div class="mem-content">{{ sig.content }}</div>
        <div class="mem-meta">
          <span v-if="typeof sig.relevance === 'number'">{{ t('memory.relevance') }} {{ pct(sig.relevance) }}</span>
          <span v-if="typeof sig.confidence === 'number'">{{ t('memory.confidence') }}: {{ pct(sig.confidence) }}</span>
          <span v-if="typeof sig.expectedUtility === 'number'">{{ t('memory.utility') }} {{ pct(sig.expectedUtility) }}</span>
        </div>
        <div v-if="sig.sourceRefs.length > 0" class="mem-refs">
          <template v-for="refPath in sig.sourceRefs" :key="refPath">
            <span v-if="refPath.startsWith('user-guidance:')">{{ t('memory.fromUser') }}</span>
            <button v-else class="btn-link" @click="store.openDocumentInPipeline(refPath)">{{ refPath }}</button>
          </template>
        </div>
      </div>
      <div v-if="filteredSignals.length === 0" class="empty-hint" data-memory="empty-signals" style="grid-column: 1 / -1;">
        {{ t('memory.emptySignals') }}
      </div>
    </section>

    <!-- Categorized Memory Entries Grid -->
    <section v-else class="mem-grid">
      <article v-for="me in filteredEntries" :key="me.id" class="mem-card">
        <div class="mem-card-top">
          <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
            <span class="pill pill-info">{{ kindLabel(me.kind) }}</span>
            <span :class="['pill', validityClass(me.validity)]">{{ me.validity }}</span>
            <span v-if="me.evidenceKind" class="pill pill-muted">{{ t('memory.evidence') }}: {{ me.evidenceKind }}</span>
          </div>
          <span class="muted-text" style="font-size: 10px;">
            {{ t('memory.revision', { rev: me.memoryRevision ?? 1 }) }}
          </span>
        </div>
        <div class="mem-content">{{ me.content }}</div>
        <div v-if="activeTab === 'norms-prefs' && me.retentionClass === 'user-guidance' && (me.kind === 'norm' || me.kind === 'preference')"
          class="memory-actions">
          <template v-if="pendingRemoval === me.id">
            <strong>{{ t('memory.removePrompt') }}</strong>
            <button type="button" class="btn-secondary" data-memory="confirm" :disabled="pending" @click="save(me.id)">{{ t('memory.remove') }}</button>
            <button type="button" class="btn-xs" data-memory="cancel" @click="pendingRemoval = ''">{{ t('memory.cancel') }}</button>
          </template>
          <button v-else type="button" class="btn-xs" data-memory="remove" :disabled="pending"
            @click="pendingRemoval = me.id">{{ t('memory.remove') }}</button>
        </div>
        <div class="mem-meta">
          <span v-if="me.agentId">role: <code>{{ me.agentId.split('-')[0] }}</code></span>
          <span v-if="typeof me.confidence === 'number'">{{ t('memory.confidence') }}: <strong>{{ pct(me.confidence) }}</strong></span>
          <span v-if="typeof me.significance === 'number'">{{ t('memory.significance') }}: <strong>{{ pct(me.significance) }}</strong></span>
          <span v-if="me.retentionClass">class: <code>{{ me.retentionClass }}</code></span>
        </div>
        <div v-if="me.applicableWhen && me.applicableWhen.length > 0" class="tag-row">
          <span v-for="tag in me.applicableWhen" :key="tag" class="tag-chip">#{{ tag }}</span>
        </div>
        <div v-if="me.sourceRefs.length > 0" class="mem-refs">
          <template v-for="refPath in me.sourceRefs" :key="refPath">
            <span v-if="refPath.startsWith('user-guidance:')">{{ t('memory.fromUser') }}</span>
            <button v-else class="btn-link" @click="store.openDocumentInPipeline(refPath)">📄 {{ refPath }}</button>
          </template>
        </div>
      </article>
      <div v-if="filteredEntries.length === 0" class="empty-hint" data-memory="empty" style="grid-column: 1 / -1;">
        {{ t(activeTab === 'norms-prefs' ? 'memory.emptyGuidance' : 'memory.emptyEntries') }}
      </div>
    </section>
  </div>
</template>

<style scoped>
.memory-pane {
  padding: 16px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: 100%;
  width: 100%;
  min-width: 0;
  min-height: 0;
  overflow-wrap: anywhere;
}
.memory-pane > * { flex: none; min-width: 0; }
.memory-pane button, .memory-pane select { max-width: 100%; white-space: normal; }
.memory-pane button:disabled { opacity: .6; cursor: default; }
.memory-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 7px; font-size: 13px; }
.guidance-form, .recall-summary {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
  padding: 12px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
}
.guidance-form .memory-actions { justify-content: space-between; }
.guidance-form p, .guidance-form small, .memory-note, .recall-summary p { color: var(--ink-muted); font-size: 13px; line-height: 1.5; margin: 0; }
.recall-summary { font-size: 13px; }
.recall-summary h4, .recall-counts, .recall-counts dd { margin: 0; }
.recall-summary h4 { font-size: 14px; }
.recall-summary code { overflow-wrap: anywhere; min-width: 0; font-size: 13px; }
.recall-counts { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(122px, 100%), 1fr)); gap: 6px; }
.recall-counts > div {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  padding: 8px 10px;
  background: var(--surface-alt);
  border-radius: 6px;
}
.recall-counts dd { font-size: 18px; font-weight: 700; }
.recall-summary summary { color: var(--accent); cursor: pointer; font-weight: 600; padding-block: 4px; }
.recall-summary ol { list-style: none; margin: 0; padding: 0; }
.recall-summary li { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; padding-block: 6px; border-top: 1px solid var(--border); }
.recall-summary time { margin-left: auto; font-variant-numeric: tabular-nums; color: var(--ink-muted); }
.guidance-form [role=alert] { color: var(--danger); }
.guidance-form textarea { width: 100%; min-width: 0; resize: vertical; line-height: 1.5; }
.memory-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  border-bottom: 1px solid var(--border);
  padding-bottom: 10px;
  gap: 8px;
  flex-wrap: wrap;
}
.memory-tabs {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.mem-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--ink-muted);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.mem-tab.active {
  background: var(--accent-soft);
  color: var(--accent);
  border-color: var(--accent);
}
.tab-count {
  background: var(--surface-alt);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 1px 6px;
  font-size: 10px;
}
.memory-filters {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.kind-chips {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
}
.heads-strip {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  align-items: center;
  font-size: 11px;
  padding: 7px 10px;
  border-radius: 8px;
  background: var(--surface-alt);
  border: 1px solid var(--border);
}
.head-chip {
  color: var(--ink-muted);
}
.mem-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(300px, 100%), 1fr));
  gap: 10px;
}
.mem-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px;
  display: flex;
  flex-direction: column;
  gap: 7px;
  font-size: 12px;
}
.signal-card {
  border-left: 3px solid #f59e0b;
}
.mem-card-top {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  align-items: center;
  gap: 6px;
}
.mem-content {
  line-height: 1.5;
  color: var(--ink);
}
.mem-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  font-size: 11px;
  color: var(--ink-muted);
}
.tag-row {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
}
.tag-chip {
  font-size: 10px;
  background: var(--surface-alt);
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 1px 7px;
  color: var(--ink-muted);
}
.mem-refs {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
  padding-top: 4px;
  border-top: 1px dashed var(--border);
}
.btn-active {
  background: var(--accent);
  color: var(--on-accent);
}
.btn-link {
  background: none;
  border: none;
  color: var(--accent, #4f46e5);
  cursor: pointer;
  padding: 0;
  font-size: 11px;
  text-decoration: underline;
}
</style>
