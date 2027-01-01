<script setup lang="ts">
import { ref } from 'vue';
import { useRuntimeStore } from '../stores/runtime';

const store = useRuntimeStore();
const expandedChecklists = ref<Record<string, boolean>>({});
const showRawInspectorJson = ref(false);
</script>

<template>
  <aside v-if="store.currentProject" class="orch-inspector">
    <div class="inspector-head">
      <strong>Read-Only Inspector</strong>
      <button class="btn-xs" @click="store.refreshProjectInspector()">Refresh</button>
    </div>

    <div class="inspector-section">
      <div class="inspector-label">Checklists ({{ store.currentProject.checklists.length }})</div>
      <div v-for="c in store.currentProject.checklists" :key="c.id" class="inspect-card">
        <div class="inspect-card-head" @click="expandedChecklists[c.id] = !expandedChecklists[c.id]">
          <span>{{ c.subject }}</span>
          <span class="pill pill-info">{{ c.state }}</span>
        </div>
        <div v-if="expandedChecklists[c.id]" class="inspect-detail">
          <div>id: <code>{{ c.id }}</code> · gen: <code>{{ c.generation }}</code></div>
          <div v-if="c.reasonId">reason: <code>{{ c.reasonId }}</code></div>
          <div v-if="c.activeDocumentRef">doc: <code>{{ c.activeDocumentRef }}</code></div>
        </div>
      </div>
      <div v-if="store.currentProject.checklists.length === 0" class="muted-text">No checklists</div>
    </div>

    <div class="inspector-section">
      <div class="inspector-label">Milestones ({{ store.currentProject.milestones.length }})</div>
      <div v-for="m in store.currentProject.milestones" :key="m.id" class="inspect-card">
        <div class="inspect-card-head">
          <span>{{ m.id }} (r{{ m.revision }})</span>
          <span class="pill pill-muted">{{ m.state }}</span>
        </div>
        <div class="inspect-detail">
          deps: {{ m.dependencyIds.length > 0 ? m.dependencyIds.join(', ') : 'none' }}
        </div>
      </div>
      <div v-if="store.currentProject.milestones.length === 0" class="muted-text">No milestones</div>
    </div>

    <div class="inspector-section">
      <div class="inspector-label" style="display: flex; justify-content: space-between;">
        <span>Runtime State (Read-Only)</span>
        <button class="btn-xs" @click="showRawInspectorJson = !showRawInspectorJson">
          {{ showRawInspectorJson ? 'Summary' : 'JSON' }}
        </button>
      </div>
      <div v-if="!showRawInspectorJson" class="kv-grid">
        <span>Journal Seq:</span><code>{{ store.currentProject.internalSnapshot.asOfSeq }}</code>
        <span>Safety Epoch:</span><code>{{ store.currentProject.internalSnapshot.safetyEpoch }}</code>
        <span>Pending Mut:</span><code>{{ store.currentProject.internalSnapshot.pendingMutationsCount }}</code>
        <span>Budget Used:</span><code>{{ store.currentProject.internalSnapshot.budgetUsedTokens }} tok</code>
      </div>
      <pre v-else class="json-pre">{{ JSON.stringify(store.currentProject.internalSnapshot, null, 2) }}</pre>
    </div>
  </aside>
</template>

<style scoped>
.orch-inspector { width: 295px; background: var(--surface); border-left: 1px solid var(--border); padding: 14px; overflow-y: auto; display: flex; flex-direction: column; gap: 14px; }
.inspector-head { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--border); padding-bottom: 8px; }
.inspector-section { display: flex; flex-direction: column; gap: 6px; }
.inspector-label { font-size: 12px; font-weight: 700; color: var(--ink-muted); }
.inspect-card { border: 1px solid var(--border); border-radius: 8px; padding: 7px 9px; font-size: 12px; background: var(--surface-alt); }
.inspect-card-head { display: flex; justify-content: space-between; align-items: center; cursor: pointer; font-weight: 600; }
.inspect-detail { margin-top: 6px; font-size: 11px; color: var(--ink-muted); }
.kv-grid { display: grid; grid-template-columns: 1fr auto; gap: 4px 8px; font-size: 12px; }
</style>
