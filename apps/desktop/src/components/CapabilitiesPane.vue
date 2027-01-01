<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';

const store = useRuntimeStore();
const { t } = useI18n();
const kindFilter = ref<'all' | 'builtin' | 'skill' | 'mcp-tool'>('all');

const filteredCaps = computed(() => {
  if (kindFilter.value === 'all') return store.capabilitiesList;
  return store.capabilitiesList.filter((c) => c.kind === kindFilter.value);
});

const ROLE_MATRIX = [
  { role: 'Conversation', catalog: 'Yes', skills: 'Metadata', impl: 'No', docs: 'checklists/', verify: 'No' },
  { role: 'Coordinator', catalog: 'Yes', skills: 'Read', impl: 'No', docs: 'checklists/, plans/', verify: 'Plan only' },
  { role: 'Executor', catalog: 'Yes', skills: 'Read (RO mount)', impl: 'Scoped R/W', docs: 'handoffs/, notes/', verify: 'Sandboxed' },
  { role: 'Reviewer', catalog: 'Yes', skills: 'Read', impl: 'Read-only', docs: 'reviews/', verify: 'RO Sandbox' },
  { role: 'Reporter', catalog: 'Yes', skills: 'Read', impl: 'Read-only', docs: 'reports/', verify: 'RO Sandbox' },
];

onMounted(() => {
  void store.refreshCapabilities();
});
</script>

<template>
  <div class="workspace-pane" style="overflow-y: auto;">
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; gap: 8px; flex-wrap: wrap;">
      <h3 style="margin: 0;">{{ t('capabilities.title') }}</h3>
      <div style="display: flex; gap: 6px; align-items: center;">
        <button
          v-for="k in (['all', 'builtin', 'skill', 'mcp-tool'] as const)"
          :key="k"
          :class="['btn-xs', kindFilter === k ? 'btn-active' : '']"
          @click="kindFilter = k"
        >
          {{ k }}
        </button>
        <button class="btn-secondary btn-xs" @click="store.refreshCapabilities()">{{ t('capabilities.refreshBtn') }}</button>
      </div>
    </div>
    <p class="muted-text">
      {{ t('capabilities.disclaimer') }}
    </p>
    <div v-if="store.sandboxCapabilities" class="inspect-card" style="padding: 10px; margin-top: 8px; border-color: var(--accent);">
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <strong>{{ t('capabilities.sandboxBackend') }} <code>{{ store.sandboxCapabilities.backend }}</code></strong>
        <span class="pill pill-live">{{ store.sandboxCapabilities.platform }}</span>
      </div>
      <div class="muted-text" style="margin-top: 4px;">
        {{ t('capabilities.networkIsolation') }} <code>{{ store.sandboxCapabilities.networkIsolationSupported ? 'active' : 'off' }}</code> ·
        {{ t('capabilities.fsIsolation') }} <code>{{ store.sandboxCapabilities.filesystemIsolationSupported ? 'active' : 'env+cwd' }}</code> ·
        {{ t('capabilities.resourceLimits') }} <code>{{ store.sandboxCapabilities.resourceLimitsSupported ? 'active' : 'timeout/buffer' }}</code>
      </div>
    </div>

    <div class="inspect-card" style="padding: 10px; margin-top: 10px;">
      <strong style="display: block; margin-bottom: 6px;">{{ t('capabilities.matrixTitle') }}</strong>
      <table class="matrix-table">
        <thead>
          <tr>
            <th>{{ t('capabilities.colRole') }}</th>
            <th>{{ t('capabilities.colCatalog') }}</th>
            <th>{{ t('capabilities.colSkills') }}</th>
            <th>{{ t('capabilities.colWorkspace') }}</th>
            <th>{{ t('capabilities.colDocs') }}</th>
            <th>{{ t('capabilities.colExec') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="row in ROLE_MATRIX" :key="row.role">
            <td><strong>{{ row.role }}</strong></td>
            <td>{{ row.catalog }}</td>
            <td>{{ row.skills }}</td>
            <td>{{ row.impl }}</td>
            <td><code>{{ row.docs }}</code></td>
            <td>{{ row.verify }}</td>
          </tr>
        </tbody>
      </table>
    </div>

    <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 10px;">
      <div v-for="cap in filteredCaps" :key="cap.id" class="inspect-card" style="padding: 10px;">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <strong>{{ cap.name }} <code>({{ cap.id }})</code></strong>
          <div style="display: flex; gap: 6px;">
            <span class="pill pill-info">{{ cap.kind }}</span>
            <span :class="['pill', cap.availability === 'available' ? 'pill-live' : 'pill-danger']">
              {{ cap.availability }}
            </span>
          </div>
        </div>
        <div class="muted-text" style="margin-top: 4px;">{{ cap.description }}</div>
        <div class="muted-text" style="margin-top: 4px;">effects: <code>{{ cap.effects }}</code> · rev: <code>{{ cap.revision }}</code></div>
      </div>
      <div v-if="filteredCaps.length === 0" class="empty-hint">{{ t('capabilities.empty') }}</div>
    </div>
  </div>
</template>

<style scoped>
.workspace-pane { flex: 1; display: flex; flex-direction: column; padding: 16px; min-width: 0; }
.inspect-card { border: 1px solid var(--border); border-radius: 8px; font-size: 12px; background: var(--surface); }
.matrix-table { width: 100%; border-collapse: collapse; font-size: 11px; }
.matrix-table th, .matrix-table td { text-align: left; padding: 5px 6px; border-bottom: 1px solid var(--border); }
.matrix-table th { color: var(--ink-muted); font-weight: 600; }
.btn-active { background: var(--accent); color: var(--on-accent); }
</style>
