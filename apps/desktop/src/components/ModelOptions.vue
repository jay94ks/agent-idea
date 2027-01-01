<script setup lang="ts">
import { useI18n } from '../i18n';
import { modelProvider, providerLabels, useRuntimeStore } from '../stores/runtime';

defineProps<{ selected?: string | null }>();
const store = useRuntimeStore();
const { t } = useI18n();
</script>

<template>
  <option v-if="selected && !store.modelCatalog.some(m => m.id === selected)" :value="selected" disabled>
    {{ providerLabels[modelProvider(selected)] }} · {{ selected }} · {{ t('settings.unlistedModel') }}
  </option>
  <option v-for="m in store.modelCatalog" :key="m.id" :value="m.id"
    :disabled="store.apiKeyConfigured && !store.providers[modelProvider(m.id, m)]">
    {{ providerLabels[modelProvider(m.id, m)] }} · {{ m.id }}
    {{ store.apiKeyConfigured && !store.providers[modelProvider(m.id, m)]
      ? '· ' + t('settings.keyMissing')
      : `(${m.tierHint}${m.contextWindowTokens ? ' · ' + Math.round(m.contextWindowTokens / 1000) + 'k' : ''})` }}
  </option>
</template>
