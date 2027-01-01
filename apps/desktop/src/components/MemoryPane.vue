<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';

const store = useRuntimeStore();
const { t } = useI18n();

type MemoryTab = 'all' | 'project-domain' | 'procedures' | 'norms-prefs' | 'signals';
const activeTab = ref<MemoryTab>('all');
const kindFilter = ref<string>('ALL');
const validityFilter = ref<string>('ALL');
const roleFilter = ref<string>('ALL');
const searchQuery = ref('');

const TAB_KINDS: Record<Exclude<MemoryTab, 'all' | 'signals'>, string[]> = {
  'project-domain': ['project', 'domain', 'semantic'],
  procedures: ['procedural', 'episodic', 'self_observation'],
  'norms-prefs': ['norm', 'preference', 'social', 'prospective'],
};

const entries = computed(() => store.memorySummary.entries ?? []);
const signals = computed(() => store.memorySummary.recentSignals ?? []);

const tabCounts = computed(() => ({
  all: entries.value.length,
  'project-domain': entries.value.filter((e) => TAB_KINDS['project-domain'].includes(e.kind)).length,
  procedures: entries.value.filter((e) => TAB_KINDS.procedures.includes(e.kind)).length,
  'norms-prefs': entries.value.filter((e) => TAB_KINDS['norms-prefs'].includes(e.kind)).length,
  signals: signals.value.length,
}));

const availableKinds = computed(() => {
  const counts = new Map<string, number>();
  for (const e of entries.value) {
    if (activeTab.value !== 'all' && activeTab.value !== 'signals') {
      if (!TAB_KINDS[activeTab.value].includes(e.kind)) continue;
    }
    counts.set(e.kind, (counts.get(e.kind) ?? 0) + 1);
  }
  return Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
});

const availableRoles = computed(() => {
  const set = new Set<string>();
  for (const e of entries.value) {
    if (e.agentId) set.add(e.agentId.split('-')[0] ?? e.agentId);
  }
  return Array.from(set).sort();
});

const filteredEntries = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return entries.value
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
    })
    .slice()
    .reverse();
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
      <div style="display: flex; gap: 6px; align-items: center;">
        <span class="pill pill-info">{{ t('memory.entriesCount', { count: entries.length }) }}</span>
        <span class="pill pill-warn">{{ t('memory.signalsCount', { count: signals.length }) }}</span>
        <button class="btn-secondary btn-xs" @click="store.refreshProjectInspector()">↻</button>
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
      <button :class="['mem-tab', { active: activeTab === 'norms-prefs' }]" @click="selectTab('norms-prefs')">
        {{ t('memory.tabNormsPrefs') }} <span class="tab-count">{{ tabCounts['norms-prefs'] }}</span>
      </button>
      <button :class="['mem-tab', { active: activeTab === 'signals' }]" @click="selectTab('signals')">
        {{ t('memory.tabSignals') }} <span class="tab-count">{{ tabCounts.signals }}</span>
      </button>
    </nav>

    <!-- Filters -->
    <div class="memory-filters">
      <input
        v-model="searchQuery"
        type="text"
        :placeholder="t('memory.searchPlaceholder')"
        class="input-light"
        style="flex: 1; min-width: 180px;"
      />
      <select v-if="activeTab !== 'signals'" v-model="validityFilter" class="select-light">
        <option value="ALL">{{ t('memory.validityAll') }}</option>
        <option value="active">active</option>
        <option value="historical">historical</option>
        <option value="superseded">superseded</option>
        <option value="invalidated">invalidated</option>
      </select>
      <select v-if="activeTab !== 'signals'" v-model="roleFilter" class="select-light">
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
        ALL ({{ filteredEntries.length }})
      </button>
      <button
        v-for="[kind, cnt] in availableKinds"
        :key="kind"
        :class="['btn-xs', kindFilter === kind ? 'btn-active' : '']"
        @click="kindFilter = kind"
      >
        {{ kind }} ({{ cnt }})
      </button>
    </div>

    <!-- Agent Memory Heads -->
    <div v-if="Object.keys(store.memorySummary.heads).length > 0" class="heads-strip">
      <strong style="font-size: 11px;">{{ t('memory.headsTitle') }}:</strong>
      <span v-for="(head, agentId) in store.memorySummary.heads" :key="agentId" class="head-chip">
        <span>{{ agentId.split('-')[0] }}</span>: <code>{{ head }}</code>
      </span>
    </div>

    <!-- Cognitive Signals List -->
    <section v-if="activeTab === 'signals'" class="mem-grid">
      <div v-for="sig in filteredSignals" :key="sig.id" class="mem-card signal-card">
        <div class="mem-card-top">
          <span class="pill pill-warn">{{ sig.type }}</span>
          <code style="font-size: 10px;">{{ sig.id }}</code>
        </div>
        <div class="mem-content">{{ sig.content }}</div>
        <div class="mem-meta">
          <span v-if="typeof sig.relevance === 'number'">rel: {{ pct(sig.relevance) }}</span>
          <span v-if="typeof sig.confidence === 'number'">{{ t('memory.confidence') }}: {{ pct(sig.confidence) }}</span>
          <span v-if="typeof sig.expectedUtility === 'number'">util: {{ pct(sig.expectedUtility) }}</span>
        </div>
        <div v-if="sig.sourceRefs.length > 0" class="mem-refs">
          <button
            v-for="refPath in sig.sourceRefs"
            :key="refPath"
            class="btn-link"
            @click="store.openDocumentInPipeline(refPath)"
          >
            {{ refPath }}
          </button>
        </div>
      </div>
      <div v-if="filteredSignals.length === 0" class="empty-hint" style="grid-column: 1 / -1;">
        {{ t('memory.emptySignals') }}
      </div>
    </section>

    <!-- Categorized Memory Entries Grid -->
    <section v-else class="mem-grid">
      <article v-for="me in filteredEntries" :key="me.id" class="mem-card">
        <div class="mem-card-top">
          <div style="display: flex; gap: 6px; align-items: center; flex-wrap: wrap;">
            <span class="pill pill-info">{{ me.kind }}</span>
            <span :class="['pill', validityClass(me.validity)]">{{ me.validity }}</span>
            <span v-if="me.evidenceKind" class="pill pill-muted">{{ t('memory.evidence') }}: {{ me.evidenceKind }}</span>
          </div>
          <span class="muted-text" style="font-size: 10px;">
            {{ t('memory.revision', { rev: me.memoryRevision ?? 1 }) }}
          </span>
        </div>
        <div class="mem-content">{{ me.content }}</div>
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
          <button
            v-for="refPath in me.sourceRefs"
            :key="refPath"
            class="btn-link"
            @click="store.openDocumentInPipeline(refPath)"
          >
            📄 {{ refPath }}
          </button>
        </div>
      </article>
      <div v-if="filteredEntries.length === 0" class="empty-hint" style="grid-column: 1 / -1;">
        {{ t('memory.emptyEntries') }}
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
}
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
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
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
