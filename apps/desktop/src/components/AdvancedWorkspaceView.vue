<script setup lang="ts">
import { useI18n } from '../i18n';
import { type AdvancedDeckTab, useRuntimeStore } from '../stores/runtime';
import ActiveWatchPane from './ActiveWatchPane.vue';
import CapabilitiesPane from './CapabilitiesPane.vue';
import ChatPane from './ChatPane.vue';
import DeliverablePreviewPane from './DeliverablePreviewPane.vue';
import ExplorerPane from './ExplorerPane.vue';
import InspectorSessionPane from './InspectorSessionPane.vue';
import ItemDetailPane from './ItemDetailPane.vue';
import MemoryPane from './MemoryPane.vue';
import PipelinePane from './PipelinePane.vue';
import SessionObserverPane from './SessionObserverPane.vue';

const store = useRuntimeStore();
const { t } = useI18n();

const deckTabs: Array<{ id: AdvancedDeckTab; labelKey: string }> = [
  { id: 'watch', labelKey: 'advanced.tabWatch' },
  { id: 'pipeline', labelKey: 'advanced.tabPipeline' },
  { id: 'memory', labelKey: 'advanced.tabMemory' },
  { id: 'inspector', labelKey: 'advanced.tabInspector' },
  { id: 'explorer', labelKey: 'tabs.explorer' },
  { id: 'observer', labelKey: 'advanced.tabSessions' },
  { id: 'capabilities', labelKey: 'advanced.tabCapabilities' },
  { id: 'preview', labelKey: 'advanced.tabPreview' },
];
</script>

<template>
  <div v-if="store.currentProject" class="advanced-workspace">
    <section class="advanced-chat-pane">
      <ChatPane />
    </section>

    <section class="advanced-deck">
      <header class="advanced-deck-header">
        <div class="advanced-deck-tabs" role="tablist" :aria-label="t('advanced.deckTitle')">
          <button
            v-for="tab in deckTabs"
            :key="tab.id"
            type="button"
            role="tab"
            :data-advanced-tab="tab.id"
            :aria-selected="store.advancedDeckTab === tab.id"
            :class="['deck-tab', { active: store.advancedDeckTab === tab.id }]"
            @click="store.setAdvancedDeckTab(tab.id)"
          >
            {{ t(tab.labelKey) }}
          </button>
          <div
            v-if="store.activeDetailTarget"
            :class="['deck-tab', 'deck-tab-detail', { active: store.advancedDeckTab === 'detail' }]"
            role="tab"
            data-advanced-tab="detail"
            :aria-selected="store.advancedDeckTab === 'detail'"
            @click="store.setAdvancedDeckTab('detail')"
          >
            <span>{{ store.activeDetailTarget.title || t('advanced.tabDetail') }}</span>
            <button
              type="button"
              class="deck-tab-close"
              @click.stop="store.closeAdvancedDetail()"
            >
              ×
            </button>
          </div>
        </div>

        <div class="advanced-deck-actions">
          <span v-if="store.livePushConnected" class="pill pill-live">{{ t('advanced.liveBadge') }}</span>
          <button
            type="button"
            class="btn-xs"
            @click="store.setWorkspaceViewMode('deep')"
          >
            {{ t('advanced.openDeepBtn') }}
          </button>
        </div>
      </header>

      <div class="advanced-deck-body">
        <ActiveWatchPane v-if="store.advancedDeckTab === 'watch'" />
        <PipelinePane v-else-if="store.advancedDeckTab === 'pipeline'" />
        <MemoryPane v-else-if="store.advancedDeckTab === 'memory'" />
        <InspectorSessionPane v-else-if="store.advancedDeckTab === 'inspector'" />
        <ExplorerPane v-else-if="store.advancedDeckTab === 'explorer'"
          :key="store.currentProject.projectId" :project="store.currentProject" />
        <SessionObserverPane
          v-else-if="store.advancedDeckTab === 'observer'"
          :session-id="store.selectedObserverSessionId ?? undefined"
        />
        <CapabilitiesPane v-else-if="store.advancedDeckTab === 'capabilities'" />
        <DeliverablePreviewPane v-else-if="store.advancedDeckTab === 'preview'" />
        <ItemDetailPane
          v-else-if="store.advancedDeckTab === 'detail' && store.activeDetailTarget"
          :detail-kind="store.activeDetailTarget.detailKind"
          :entity-id="store.activeDetailTarget.entityId"
          :session-id="store.activeDetailTarget.sessionId"
          :event-seq="store.activeDetailTarget.eventSeq"
        />
        <ActiveWatchPane v-else />
      </div>
    </section>
  </div>
</template>

<style scoped>
.advanced-workspace { flex: 1; display: flex; min-width: 0; min-height: 0; background: var(--border); gap: 1px; overflow-x: auto; }
.advanced-chat-pane { flex: 0 0 46%; min-width: 340px; min-height: 0; display: flex; background: var(--surface); }
.advanced-deck { flex: 1; min-width: 380px; min-height: 0; display: flex; flex-direction: column; background: var(--paper); }
.advanced-deck-header { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 6px 10px; background: var(--surface-alt); border-bottom: 1px solid var(--border); }
.advanced-deck-tabs { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; }
.deck-tab { display: inline-flex; align-items: center; gap: 5px; padding: 5px 8px; font-size: 13px; font-weight: 500; border: 1px solid transparent; border-radius: 6px; background: transparent; color: var(--ink-muted); cursor: pointer; white-space: nowrap; }
.deck-tab:hover { color: var(--ink); background: var(--surface); }
.deck-tab.active { background: var(--accent-soft); color: var(--accent); font-weight: 700; border-color: var(--accent); }
.deck-tab-detail { max-width: 190px; }
.deck-tab-detail span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.deck-tab-close { border: none; background: transparent; color: var(--ink-subtle); cursor: pointer; font-size: 13px; padding: 0 2px; line-height: 1; }
.deck-tab-close:hover { color: var(--ink); }
.advanced-deck-actions { display: flex; align-items: flex-end; flex-direction: column; gap: 6px; flex-shrink: 0; }
.advanced-deck-body { flex: 1; display: flex; min-height: 0; min-width: 0; overflow: hidden; }
</style>
