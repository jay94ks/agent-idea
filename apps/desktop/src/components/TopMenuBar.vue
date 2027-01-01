<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';

defineProps<{ sidebarOpen: boolean }>();
defineEmits<{ toggleSidebar: [] }>();
const store = useRuntimeStore();
const { t } = useI18n();
const viewModes = ['simple', 'advanced', 'deep'] as const;
const tabs = ['chat', 'watch', 'pipeline', 'memory', 'observer', 'inspector', 'capabilities', 'explorer'] as const;
const picker = ref<HTMLElement>();

function openTab(kind: typeof tabs[number]) {
  picker.value?.hidePopover();
  store.openMdiTab(kind, t(`tabs.${kind}`));
  if (kind === 'capabilities') void store.refreshCapabilities();
}
</script>

<template>
  <header class="orch-menubar">
    <div class="project-heading">
      <button class="sidebar-switch" :aria-expanded="sidebarOpen" aria-controls="projects"
        :title="t('menubar.toggleProjects')" :aria-label="t('menubar.toggleProjects')" @click="$emit('toggleSidebar')">
        <svg width="19" height="19" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
          <rect x="2" y="3" width="16" height="14" rx="2"/><path d="M8 3v14"/>
        </svg>
      </button>
      <template v-if="store.currentProject">
        <h2 class="header-title" :title="store.currentProject.folderPath">{{ store.currentProject.name }}</h2>
        <span :class="['pill', store.currentProject.executionMode === 'TRUSTED_HOST_EXECUTION' ? 'pill-danger' : 'pill-muted']">
          {{ store.currentProject.executionMode }}
        </span>
        <span v-if="store.workspaceViewMode === 'simple'" class="pill" :class="store.currentProject.stopped ? 'pill-danger' : 'pill-ok'">
          {{ store.currentProject.stopped ? t('sidebar.stopped') : store.pipelineRunning ? t('simple.working') : t('simple.ready') }}
        </span>
      </template>
      <h2 v-else class="header-title">Agent Idea</h2>
    </div>
    <div class="menu-group">
      <span class="provider" :class="{ configured: store.apiKeyConfigured }" :title="store.providerMode">{{ store.providerMode }}</span>
      <div class="view-mode-switcher" role="group" :aria-label="t('viewMode.ariaLabel')">
        <button v-for="mode in viewModes" :key="mode" :data-view-mode="mode"
          :title="t(`viewMode.${mode}Desc`)" :aria-pressed="store.workspaceViewMode === mode"
          :class="['view-mode-btn', { active: store.workspaceViewMode === mode }]"
          @click="store.setWorkspaceViewMode(mode)">
          {{ t(`viewMode.${mode}`) }}
        </button>
      </div>
      <template v-if="store.currentProject">
        <button v-if="store.currentProject.stopped" @click="store.triggerResume()" class="btn-primary btn-sm"
          :title="t('menubar.stoppedEpoch', { epoch: store.currentProject.safetyEpoch })">
          {{ t('menubar.resume') }}
        </button>
        <button v-else @click="store.triggerDirectStop()" class="btn-stop">{{ t('menubar.stop') }}</button>
      </template>
    </div>
  </header>
  <div v-if="store.currentProject" class="orch-header">
    <template v-if="store.workspaceViewMode === 'deep'">
      <button class="tab-btn add-tab" popovertarget="tab-picker">＋ {{ t('menubar.addTab') }} ▾</button>
      <div id="tab-picker" ref="picker" popover="auto">
        <button v-for="kind in tabs" :key="kind" :data-tab-kind="kind" class="tab-btn" @click="openTab(kind)">{{ t(`tabs.${kind}`) }}</button>
      </div>
    </template>
    <button v-if="store.workspaceViewMode !== 'simple'" class="tab-btn" @click="store.openDeliverablePreview()">
      {{ t('tabs.preview') }}
    </button>
    <button class="tab-btn" @click="store.syncWorkspaceToSource()">{{ t('menubar.syncWorkspace') }}</button>
    <span v-if="store.syncNotice" class="sync-notice" role="status" :title="store.syncNotice">
      {{ t('menubar.syncedFiles', { count: store.syncNotice }) }}
    </span>
    <span class="policy">{{ t('menubar.langPolicyBadge', { think: store.effectiveThinkInEnglish ? t('menubar.thinkEn') : t('menubar.thinkLocal'), lang: store.effectiveReportLanguage.toUpperCase() }) }}</span>
    <button class="tab-btn" @click="store.globalSettingsVisible = false; store.projectSettingsVisible = true">
      {{ t('menubar.projectSettings') }}
    </button>
    <button v-if="store.workspaceViewMode === 'deep'" class="tab-btn" :aria-pressed="store.inspectorOpen"
      @click="store.setInspectorOpen(!store.inspectorOpen)">
      {{ store.inspectorOpen ? t('menubar.hideInspector') : t('menubar.inspector') }}
    </button>
  </div>
</template>

<style scoped>
.orch-menubar, .orch-header, .project-heading, .menu-group, .view-mode-switcher {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.orch-menubar, .orch-header { background: var(--surface); border-bottom: 1px solid var(--border); }
.orch-menubar { justify-content: space-between; padding: 10px 16px; flex-wrap: wrap; }
.header-title { font-size: 18px; margin: 0; max-width: min(28vw, 400px); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sidebar-switch, .view-mode-btn, .tab-btn {
  border: none;
  background: transparent;
  color: var(--ink-muted);
  padding: 7px 10px;
  border-radius: 6px;
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  cursor: pointer;
}
.sidebar-switch { display: grid; place-items: center; padding: 6px; }
.menu-group { margin-left: auto; }
.provider { display: flex; align-items: center; gap: 6px; font-size: 12px; color: var(--ink-muted); }
.provider::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--ink-subtle); }
.provider.configured::before { background: var(--ok); }
.view-mode-switcher { padding: 3px; gap: 2px; background: var(--surface-alt); border-radius: 9px; border: 1px solid var(--border); }
.view-mode-btn { padding-block: 5px; }
.sidebar-switch:hover, .tab-btn:hover, .view-mode-btn:hover { color: var(--accent); background: var(--accent-soft); }
.view-mode-btn.active { background: var(--accent); color: var(--on-accent); }
.btn-stop::before { content: ''; display: inline-block; width: 9px; height: 9px; background: currentColor; border-radius: 1px; margin-right: 7px; }
.orch-header { padding: 6px 16px; flex-wrap: wrap; gap: 4px; }
.tab-btn[aria-pressed=true], .add-tab { background: var(--accent-soft); color: var(--accent); }
.add-tab { anchor-name: --tab-picker; }
#tab-picker {
  position-anchor: --tab-picker;
  margin: 4px 0 0;
  inset: anchor(bottom) auto auto anchor(left);
  width: 216px;
  padding: 6px;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--surface);
  box-shadow: 0 10px 30px #081a2433;
}
#tab-picker button { text-align: left; width: 100%; padding: 10px 12px; font-size: 14px; }
.sync-notice, .policy { font-size: 12px; color: var(--ink-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.sync-notice { max-width: 13em; color: var(--ok); }
.policy { margin-inline: auto 8px; }
@media (max-width: 1150px) {
  .orch-menubar, .orch-header { padding-inline: 10px; }
  .provider { display: none; }
  .policy { width: 0; margin-right: 0; }
  .tab-btn, .view-mode-btn { padding-inline: 7px; }
}
</style>
