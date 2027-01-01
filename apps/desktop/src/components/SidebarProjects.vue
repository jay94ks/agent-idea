<script setup lang="ts">
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';

const store = useRuntimeStore();
const { t } = useI18n();
</script>

<template>
  <aside class="orch-sidebar">
    <div class="sidebar-header">
      <div class="brand">
        <span class="brand-dot"></span>
        <span>AgentIdea</span>
      </div>
      <button class="btn-primary btn-xs" @click="store.openProjectDialogVisible = true">
        {{ t('sidebar.openProject') }}
      </button>
    </div>

    <div class="section-label">{{ t('sidebar.workspaces', { count: store.projectList.length }) }}</div>
    <nav class="project-list">
      <button
        v-for="proj in store.projectList"
        :key="proj.projectId"
        @click="store.selectProject(proj.projectId); store.globalSettingsVisible = false"
        :class="['project-item', { active: proj.projectId === store.activeProjectId }]"
      >
        <div class="project-title">{{ proj.name }}</div>
        <div class="project-meta">{{ proj.folderPath }}</div>
        <div class="project-badges">
          <span class="pill pill-muted">{{ proj.sourceKind }}</span>
          <span :class="['pill', proj.stopped ? 'pill-danger' : 'pill-ok']">
            {{ proj.stopped ? t('sidebar.stopped') : t('sidebar.active') }}
          </span>
        </div>
      </button>
      <div v-if="store.projectList.length === 0" class="empty-hint">
        {{ t('sidebar.noProjects') }}
      </div>
    </nav>

    <div class="sidebar-footer">
      <button class="btn-ghost btn-sm" style="width: 100%;" @click="store.globalSettingsVisible = !store.globalSettingsVisible">
        {{ t('sidebar.globalSettings') }}
      </button>
    </div>
  </aside>
</template>

<style scoped>
.orch-sidebar {
  width: 260px;
  background: var(--surface);
  color: var(--ink);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  border-right: 1px solid var(--border);
}
.sidebar-header { display: flex; justify-content: space-between; align-items: center; }
.sidebar-footer { border-top: 1px solid var(--border); padding-top: 10px; }
.brand { display: flex; align-items: center; gap: 8px; font-weight: 700; font-size: 15px; }
.section-label { font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--ink-subtle); margin-top: 4px; }
.project-list { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
.project-item { text-align: left; background: var(--surface); color: var(--ink); border: 1px solid var(--border); border-radius: 10px; padding: 10px 11px; cursor: pointer; }
.project-item:hover { border-color: var(--border-strong); background: var(--surface-alt); }
.project-item.active { border-color: var(--accent); background: var(--accent-soft); }
.project-title { font-weight: 600; font-size: 13px; }
.project-meta { font-size: 11px; color: var(--ink-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px; }
.project-badges { display: flex; gap: 6px; margin-top: 7px; }
</style>
