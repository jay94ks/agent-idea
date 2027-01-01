<script setup lang="ts">
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';

const store = useRuntimeStore();
const { t } = useI18n();
</script>

<template>
  <aside class="orch-sidebar" id="projects">
    <div class="sidebar-header">
      <div class="brand">
        <svg width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
          <rect width="32" height="32" rx="9" fill="var(--accent)"/>
          <path d="m7 22 9-15 9 15m-14-4h10" fill="none" stroke="var(--on-accent)" stroke-width="2.6" stroke-linejoin="round"/>
          <circle cx="16" cy="23" r="2" fill="var(--on-accent)"/>
        </svg>
        <span>Agent Idea</span>
      </div>
      <button class="btn-primary" @click="store.openProjectDialogVisible = true">
        {{ t('sidebar.openProject') }}
      </button>
    </div>

    <div class="section-label">{{ t('sidebar.workspaces', { count: store.projectList.length }) }}</div>
    <nav class="project-list">
      <button
        v-for="proj in store.projectList"
        :key="proj.projectId"
        :aria-current="proj.projectId === store.activeProjectId ? 'page' : undefined"
        :title="proj.folderPath"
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
      <div class="preferences">
        <button class="btn-ghost btn-sm" @click="store.setDarkMode(!store.darkMode)">
          {{ store.darkMode ? t('menubar.lightMode') : t('menubar.darkMode') }}
        </button>
        <button class="btn-ghost btn-sm" :title="t('menubar.languageToggleTitle')" @click="store.setLocale(store.locale === 'en' ? 'ko' : 'en')">
          {{ t('menubar.languageToggle') }}
        </button>
      </div>
      <button class="btn-ghost btn-sm" style="width: 100%;" @click="store.projectSettingsVisible = false; store.globalSettingsVisible = !store.globalSettingsVisible">
        {{ t('sidebar.globalSettings') }}
      </button>
    </div>
  </aside>
</template>

<style scoped>
.orch-sidebar {
  width: clamp(198px, 18vw, 256px);
  flex-shrink: 0;
  background: var(--surface);
  color: var(--ink);
  padding: 14px;
  display: flex;
  flex-direction: column;
  gap: 12px;
  border-right: 1px solid var(--border);
}
.sidebar-header { display: grid; gap: 18px; }
.sidebar-header button { min-height: 38px; font-size: 14px; }
.preferences { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: 8px; }
.sidebar-footer button { min-height: 34px; padding: 5px; }
.sidebar-footer { border-top: 1px solid var(--border); padding-top: 10px; }
.brand { display: flex; align-items: center; gap: 9px; font-weight: 750; font-size: 19px; letter-spacing: -0.035em; }
.section-label { font-size: 12px; font-weight: 700; letter-spacing: 0.04em; color: var(--ink-subtle); margin-top: 10px; }
.project-list { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 6px; }
.project-item { text-align: left; background: var(--surface); color: var(--ink); border: 1px solid var(--border); border-radius: 10px; padding: 10px 11px; cursor: pointer; }
.project-item:hover { border-color: var(--border-strong); background: var(--surface-alt); }
.project-item.active { border-color: var(--accent); background: var(--accent-soft); }
.project-title { font-weight: 700; font-size: 15px; overflow-wrap: anywhere; }
.project-meta { font-size: 12px; color: var(--ink-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 5px; }
.project-badges { display: flex; gap: 6px; margin-top: 10px; flex-wrap: wrap; }
.project-badges .pill { padding-inline: 5px; font-size: 11px; }
</style>
