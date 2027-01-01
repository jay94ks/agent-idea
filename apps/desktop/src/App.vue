<script setup lang="ts">
import { onMounted, ref } from 'vue';
import ActiveWatchPane from './components/ActiveWatchPane.vue';
import AdvancedWorkspaceView from './components/AdvancedWorkspaceView.vue';
import CapabilitiesPane from './components/CapabilitiesPane.vue';
import ChatPane from './components/ChatPane.vue';
import DeliverablePreviewPane from './components/DeliverablePreviewPane.vue';
import ExplorerPane from './components/ExplorerPane.vue';
import InspectorDrawer from './components/InspectorDrawer.vue';
import InspectorSessionPane from './components/InspectorSessionPane.vue';
import ItemDetailPane from './components/ItemDetailPane.vue';
import MemoryPane from './components/MemoryPane.vue';
import ModalsOverlay from './components/ModalsOverlay.vue';
import PipelinePane from './components/PipelinePane.vue';
import SessionObserverPane from './components/SessionObserverPane.vue';
import SettingsPane from './components/SettingsPane.vue';
import SidebarProjects from './components/SidebarProjects.vue';
import SimpleWorkspaceView from './components/SimpleWorkspaceView.vue';
import TopMenuBar from './components/TopMenuBar.vue';
import { useI18n } from './i18n';
import { type MdiTab, type MdiTabGroup, useRuntimeStore } from './stores/runtime';
import { attachUiControlBridge } from './utils/ui-control';

const store = useRuntimeStore();
const sidebarOpen = ref(true);
const { t } = useI18n();
const draggedTab = ref<{ fromGroupId: string; tabId: string } | null>(null);

function formatTabTitle(tab: MdiTab): string {
  if (tab.kind === 'observer' && tab.sessionId) {
    return `${t('tabs.observerShort')}: ${tab.sessionId.slice(0, 12)}`;
  }
  if (tab.kind === 'detail') {
    if (tab.detailKind === 'activity') {
      return `${t('tabs.detailActivity')} #${tab.eventSeq ?? ''}`;
    }
    if (tab.detailKind === 'checklist') {
      const chk = store.currentProject?.checklists.find((c) => c.id === tab.entityId);
      return `${t('tabs.detailChecklist')}: ${(chk?.subject ?? tab.entityId ?? '').slice(0, 16)}`;
    }
    if (tab.detailKind === 'milestone') {
      const ms = store.currentProject?.milestones.find((m) => m.id === tab.entityId);
      return `${t('tabs.detailMilestone')}: ${(ms?.title ?? tab.entityId ?? '').slice(0, 16)}`;
    }
  }
  switch (tab.kind) {
    case 'chat':
      return t('tabs.chat');
    case 'watch':
      return t('tabs.watch');
    case 'pipeline':
      return t('tabs.pipeline');
    case 'memory':
      return t('tabs.memory');
    case 'observer':
      return t('tabs.observer');
    case 'capabilities':
      return t('tabs.capabilities');
    case 'preview':
      return t('tabs.preview');
    case 'settings':
      return t('tabs.settings');
    case 'inspector':
      return t('tabs.inspector');
    case 'explorer':
      return t('tabs.explorer');
    default:
      return tab.title;
  }
}

onMounted(() => {
  attachUiControlBridge(store);
  void store.hydrateFromBackend();
});

function getActiveTab(group: MdiTabGroup): MdiTab | undefined {
  return group.tabs.find((t) => t.id === group.activeTabId) ?? group.tabs[0];
}

function onTabDragStart(fromGroupId: string, tabId: string) {
  draggedTab.value = { fromGroupId, tabId };
}

function onTabDropOnGroup(toGroupId: string) {
  if (!draggedTab.value) return;
  store.moveMdiTab(draggedTab.value.fromGroupId, draggedTab.value.tabId, toGroupId);
  draggedTab.value = null;
}
</script>

<template>
  <div :class="['orch-shell', { dark: store.darkMode }]">
    <SidebarProjects v-show="sidebarOpen" />

    <div class="orch-main">
      <TopMenuBar :sidebar-open="sidebarOpen" @toggle-sidebar="sidebarOpen = !sidebarOpen" />

      <div class="orch-body">
        <!-- Empty Project Gate -->
        <main v-if="!store.currentProject" class="empty-workspace">
          <div class="empty-card">
            <h3>{{ t('empty.title') }}</h3>
            <p class="muted-text">
              {{ t('empty.subtitle') }}
            </p>
            <div style="display: flex; gap: 8px; justify-content: center; margin-top: 16px;">
              <button class="btn-primary" @click="store.openProjectDialogVisible = true">{{ t('empty.openProjectBtn') }}</button>
              <button class="btn-secondary" @click="store.globalSettingsVisible = true">{{ t('empty.configureKeyBtn') }}</button>
            </div>
          </div>
        </main>

        <!-- Simple Workspace View -->
        <SimpleWorkspaceView v-else-if="store.workspaceViewMode === 'simple'" />

        <!-- Advanced Split Workspace View -->
        <AdvancedWorkspaceView v-else-if="store.workspaceViewMode === 'advanced'" />

        <!-- Deep Analysis: VS Code-style Per-Project MDI Split Groups + Inspector -->
        <template v-else>
          <div class="mdi-container">
            <div
              v-for="group in store.currentProject.mdiGroups"
              :key="group.groupId"
              :class="['mdi-group', { focused: group.groupId === store.currentProject.activeGroupId }]"
              @dragover.prevent
              @drop="onTabDropOnGroup(group.groupId)"
            >
              <div class="mdi-tab-bar">
                <div class="mdi-tabs">
                  <div
                    v-for="tab in group.tabs"
                    :key="tab.id"
                    draggable="true"
                    @dragstart="onTabDragStart(group.groupId, tab.id)"
                    @click="store.activateMdiTab(group.groupId, tab.id)"
                    :class="['mdi-tab', { active: tab.id === group.activeTabId }]"
                  >
                    <button type="button" class="tab-label" :aria-pressed="tab.id === group.activeTabId"
                      :title="formatTabTitle(tab)">{{ formatTabTitle(tab) }}</button>
                    <button
                      v-if="tab.closable"
                      type="button"
                      class="mdi-tab-close"
                      :aria-label="t('tabs.close', { name: formatTabTitle(tab) })"
                      @click.stop="store.closeMdiTab(group.groupId, tab.id)"
                    >
                      ×
                    </button>
                  </div>
                </div>
                <button
                  v-if="getActiveTab(group)"
                  type="button"
                  class="btn-xs"
                  :title="t('tabs.splitRight')"
                  @click="store.splitMdiTabRight(group.groupId, getActiveTab(group)!.id)"
                >
                  {{ t('tabs.splitBtn') }}
                </button>
              </div>

              <div class="mdi-pane-content">
                <ChatPane v-if="getActiveTab(group)?.kind === 'chat'" />
                <SessionObserverPane
                  v-else-if="getActiveTab(group)?.kind === 'observer'"
                  :session-id="getActiveTab(group)?.sessionId"
                />
                <PipelinePane v-else-if="getActiveTab(group)?.kind === 'pipeline'" />
                <MemoryPane v-else-if="getActiveTab(group)?.kind === 'memory'" />
                <ItemDetailPane
                  v-else-if="getActiveTab(group)?.kind === 'detail'"
                  :detail-kind="getActiveTab(group)?.detailKind"
                  :entity-id="getActiveTab(group)?.entityId"
                  :session-id="getActiveTab(group)?.sessionId"
                  :event-seq="getActiveTab(group)?.eventSeq"
                />
                <ActiveWatchPane v-else-if="getActiveTab(group)?.kind === 'watch'" />
                <CapabilitiesPane v-else-if="getActiveTab(group)?.kind === 'capabilities'" />
                <DeliverablePreviewPane v-else-if="getActiveTab(group)?.kind === 'preview'" />
                <InspectorSessionPane v-else-if="getActiveTab(group)?.kind === 'inspector'" />
                <ExplorerPane v-else-if="getActiveTab(group)?.kind === 'explorer'"
                  :key="store.currentProject.projectId" :project="store.currentProject" />
                <SettingsPane v-else-if="getActiveTab(group)?.kind === 'settings'" scope="project" />
              </div>
            </div>
          </div>

          <InspectorDrawer v-if="store.inspectorOpen && store.currentProject" />
        </template>
      </div>
    </div>

    <ModalsOverlay />
  </div>
</template>

<style scoped>
.orch-main { flex: 1; display: flex; flex-direction: column; min-width: 0; }
.orch-body { flex: 1; display: flex; min-height: 0; }
.empty-workspace { flex: 1; display: flex; align-items: center; justify-content: center; padding: 24px; overflow-y: auto; }
.empty-card { background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 32px; max-width: 480px; text-align: center; box-shadow: 0 4px 20px -6px rgba(26, 26, 22, 0.06); }
.mdi-container { flex: 1; display: flex; min-width: 0; min-height: 0; gap: 1px; background: var(--border); overflow-x: auto; }
.mdi-group { flex: 1; display: flex; flex-direction: column; min-width: 280px; background: var(--paper); }
.mdi-group.focused { box-shadow: inset 0 2px 0 var(--accent); }
.mdi-tab-bar { display: flex; justify-content: space-between; align-items: center; background: var(--surface-alt); padding: 0 8px 0 0; border-bottom: 1px solid var(--border); }
.mdi-tabs { display: flex; min-width: 0; overflow-x: auto; scrollbar-width: thin; }
.mdi-tab-bar > button { flex-shrink: 0; white-space: nowrap; }
.mdi-tab { display: flex; align-items: center; flex: none; padding: 0 8px; font-size: 13px; color: var(--ink-muted); cursor: pointer; border-right: 1px solid var(--border); user-select: none; }
.mdi-tab:hover { background: var(--surface); }
.mdi-tab.active { background: var(--surface); color: var(--accent); font-weight: 700; box-shadow: inset 0 -3px var(--accent); }
.tab-label { font: inherit; color: inherit; background: none; border: 0; padding: 12px 6px; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 200px; }
.mdi-tab button:focus-visible { outline-offset: -2px; }
.mdi-tab-close { border: none; background: none; cursor: pointer; font-size: 16px; color: var(--ink-subtle); width: 22px; height: 24px; border-radius: 5px; }
.mdi-tab-close:hover { background: var(--accent-soft); color: var(--ink); }
.mdi-pane-content { flex: 1; display: flex; min-height: 0; min-width: 0; }
</style>
