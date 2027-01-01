<script setup lang="ts">
import { useI18n } from '../i18n';
import { type WorkspaceViewMode, useRuntimeStore } from '../stores/runtime';

const store = useRuntimeStore();
const { t } = useI18n();

const viewModes: Array<{ id: WorkspaceViewMode; labelKey: string; descKey: string }> = [
  { id: 'simple', labelKey: 'viewMode.simple', descKey: 'viewMode.simpleDesc' },
  { id: 'advanced', labelKey: 'viewMode.advanced', descKey: 'viewMode.advancedDesc' },
  { id: 'deep', labelKey: 'viewMode.deep', descKey: 'viewMode.deepDesc' },
];
</script>

<template>
  <header class="orch-menubar">
    <div class="menu-group">
      <button class="menu-btn" @click="store.openProjectDialogVisible = true">{{ t('menubar.openProject') }}</button>
      <button class="menu-btn" @click="store.projectSettingsVisible = false; store.globalSettingsVisible = true">
        {{ t('menubar.appSettings') }}
      </button>
      <button
        v-if="store.currentProject"
        class="menu-btn"
        @click="store.globalSettingsVisible = false; store.projectSettingsVisible = true"
      >
        {{ t('menubar.projectSettings') }}
      </button>
      <button
        v-if="store.currentProject && store.workspaceViewMode !== 'simple'"
        class="menu-btn"
        @click="store.openMdiTab('capabilities', t('tabs.capabilities')); store.refreshCapabilities()"
      >
        {{ t('menubar.capabilities') }}
      </button>
      <button class="menu-btn" @click="store.setDarkMode(!store.darkMode)">
        {{ store.darkMode ? t('menubar.lightMode') : t('menubar.darkMode') }}
      </button>
      <button
        class="menu-btn"
        :title="t('menubar.languageToggleTitle')"
        @click="store.setLocale(store.locale === 'en' ? 'ko' : 'en')"
      >
        {{ t('menubar.languageToggle') }}
      </button>
    </div>
    <div class="menu-group menu-group-right">
      <span :class="['pill', store.apiKeyConfigured ? 'pill-live' : 'pill-muted']">
        {{ store.providerMode }}
      </span>
      <div
        class="view-mode-switcher"
        role="group"
        :aria-label="t('viewMode.ariaLabel')"
      >
        <button
          v-for="mode in viewModes"
          :key="mode.id"
          type="button"
          :data-view-mode="mode.id"
          :title="t(mode.descKey)"
          :aria-pressed="store.workspaceViewMode === mode.id"
          :class="['view-mode-btn', { active: store.workspaceViewMode === mode.id }]"
          @click="store.setWorkspaceViewMode(mode.id)"
        >
          {{ t(mode.labelKey) }}
        </button>
      </div>
    </div>
  </header>

  <header v-if="store.currentProject" :class="['orch-header', `mode-${store.workspaceViewMode}`]">
    <div class="header-left">
      <h2 class="header-title">{{ store.currentProject.name }}</h2>
      <template v-if="store.workspaceViewMode === 'simple'">
        <span
          :class="[
            'pill',
            store.currentProject.stopped
              ? 'pill-danger'
              : store.pipelineRunning
                ? 'pill-info'
                : 'pill-ok',
          ]"
        >
          {{
            store.currentProject.stopped
              ? t('sidebar.stopped')
              : store.pipelineRunning
                ? t('simple.working')
                : t('simple.ready')
          }}
        </span>
      </template>
      <template v-else>
        <span class="pill pill-muted" :title="store.currentProject.folderPath">
          📁 {{ store.currentProject.folderPath }}
        </span>
        <span :class="['pill', store.currentProject.executionMode === 'TRUSTED_HOST_EXECUTION' ? 'pill-danger' : 'pill-muted']">
          {{ store.currentProject.executionMode }}
        </span>
        <span class="pill pill-info">
          {{ t('menubar.langPolicyBadge', { think: store.effectiveThinkInEnglish ? t('menubar.thinkEn') : t('menubar.thinkLocal'), lang: store.effectiveReportLanguage.toUpperCase() }) }}
        </span>
      </template>
    </div>
    <div class="header-actions">
      <template v-if="store.workspaceViewMode === 'deep'">
        <button class="tab-btn" @click="store.openMdiTab('chat', t('tabs.chat'))">{{ t('menubar.addChat') }}</button>
        <button class="tab-btn" @click="store.openMdiTab('watch', t('tabs.watch'))">{{ t('menubar.addWatch') }}</button>
        <button class="tab-btn" @click="store.openMdiTab('pipeline', t('tabs.pipeline'))">{{ t('menubar.addPipeline') }}</button>
        <button class="tab-btn" @click="store.openMdiTab('memory', t('tabs.memory'))">{{ t('menubar.addMemory') }}</button>
        <button class="tab-btn" @click="store.openMdiTab('observer', t('tabs.observer'))">{{ t('menubar.addObserver') }}</button>
        <button class="tab-btn" @click="store.openMdiTab('inspector', t('tabs.inspector'))">{{ t('menubar.addInspectorChat') }}</button>
        <button class="tab-btn" @click="store.openMdiTab('capabilities', t('tabs.capabilities')); store.refreshCapabilities()">{{ t('menubar.addCapabilities') }}</button>
        <button class="tab-btn" @click="store.openDeliverablePreview()">{{ t('menubar.addPreview') }}</button>
      </template>
      <button class="tab-btn" @click="store.syncWorkspaceToSource()">{{ t('menubar.syncWorkspace') }}</button>
      <span v-if="store.syncNotice !== ''" class="pill pill-live">
        {{ t('menubar.syncedFiles', { count: store.syncNotice }) }}
      </span>
      <button class="tab-btn" @click="store.globalSettingsVisible = false; store.projectSettingsVisible = true">{{ t('menubar.settings') }}</button>
      <button
        v-if="store.workspaceViewMode === 'deep'"
        class="tab-btn"
        @click="store.setInspectorOpen(!store.inspectorOpen)"
      >
        {{ store.inspectorOpen ? t('menubar.hideInspector') : t('menubar.inspector') }}
      </button>
      <button v-if="store.currentProject.stopped" @click="store.triggerResume()" class="btn-primary btn-sm">
        {{ t('menubar.resume') }}
      </button>
      <button @click="store.triggerDirectStop()" class="btn-stop">
        {{ store.currentProject.stopped ? t('menubar.stoppedEpoch', { epoch: store.currentProject.safetyEpoch }) : t('menubar.stop') }}
      </button>
    </div>
  </header>
</template>

<style scoped>
.orch-menubar { background: var(--paper); backdrop-filter: blur(8px); border-bottom: 1px solid var(--border); padding: 6px 14px; display: flex; justify-content: space-between; align-items: center; gap: 10px; }
.menu-group { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.menu-group-right { flex-wrap: nowrap; }
.menu-btn { background: transparent; border: 1px solid transparent; border-radius: 6px; padding: 4px 9px; font-size: 12px; font-weight: 500; cursor: pointer; color: var(--ink-muted); }
.menu-btn:hover { background: var(--accent-soft); color: var(--accent); }
.view-mode-switcher { display: inline-flex; align-items: center; background: var(--surface-alt); border: 1px solid var(--border); border-radius: 8px; padding: 2px; gap: 2px; }
.view-mode-btn { background: transparent; border: 1px solid transparent; border-radius: 6px; padding: 3px 10px; font-size: 11px; font-weight: 600; color: var(--ink-muted); cursor: pointer; white-space: nowrap; transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease; }
.view-mode-btn:hover { color: var(--ink); background: var(--surface); }
.view-mode-btn.active { background: var(--accent); color: #fff; border-color: var(--accent); box-shadow: 0 1px 2px rgba(0, 0, 0, 0.12); }
.orch-header { background: var(--surface); border-bottom: 1px solid var(--border); padding: 10px 16px; display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.orch-header.mode-simple { padding: 8px 20px; }
.header-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.header-title { margin: 0; font-size: 16px; font-weight: 700; color: var(--ink); }
.header-actions { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.tab-btn { background: var(--surface-alt); color: var(--ink-muted); border: 1px solid var(--border); border-radius: 6px; padding: 5px 10px; font-size: 12px; font-weight: 500; cursor: pointer; }
.tab-btn:hover { border-color: var(--border-strong); color: var(--ink); }
</style>
