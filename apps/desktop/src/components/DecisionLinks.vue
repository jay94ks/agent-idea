<script setup lang="ts">
import { computed, nextTick } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore, type DecisionHolds } from '../stores/runtime';

const props = defineProps<{ item: DecisionHolds }>();
const store = useRuntimeStore();
const { t } = useI18n();
const links = computed(() => [
  ...(props.item.pendingDecisionIds ?? []).map(id => ({ id, held: false })),
  ...(props.item.rejectedDecisionIds ?? []).map(id => ({ id, held: true })),
].map(link => ({
  ...link,
  title: store.currentProject?.messages.flatMap(message => message.uiWidgets ?? []).find(w => w.id === link.id)?.title,
})));

async function showCard(id: string) {
  store.simpleDetailOpen = false;
  store.openMdiTab('chat', t('tabs.chat'));
  await nextTick();
  const card = document.querySelector<HTMLElement>('.chat-stream [data-decision-id="' + CSS.escape(id) + '"]');
  card?.scrollIntoView({ block: 'start' });
  card?.focus({ preventScroll: true });
}
</script>

<template>
  <div v-if="links.length" class="decision-links">
    <button type="button" v-for="link in links" :key="link.id" class="btn-xs" :class="{ held: link.held }"
      @click.stop="showCard(link.id)">
      {{ t(link.held ? 'decision.onHold' : 'decision.pending') }} · {{ link.title || t('decision.view') }} ↗
    </button>
  </div>
</template>

<style scoped>
.decision-links { display: flex; gap: 6px; margin-top: 8px; flex-wrap: wrap; min-width: 0; }
.decision-links button { max-width: 100%; text-align: start; white-space: normal; overflow-wrap: anywhere;
  background: var(--warn-soft); color: var(--warn); border-color: currentColor; font-weight: 600; }
.decision-links .held { background: var(--danger-soft); color: var(--danger); }
</style>
