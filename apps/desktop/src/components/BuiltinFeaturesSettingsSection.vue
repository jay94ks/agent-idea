<script setup lang="ts">
import { ref } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore, type BuiltinFeatureEntry } from '../stores/runtime';

const props = defineProps<{ scope: 'app' | 'project' }>();
const store = useRuntimeStore();
const { t } = useI18n();
const pending = ref('');
const feedback = ref<{ id: string; saved: boolean }>();

const mediaLabels: Record<string, string> = {
  'builtin:xai_image_generation': 'settings.xaiImage',
  'builtin:xai_voice_generation': 'settings.xaiVoice',
  'builtin:xai_video_generation': 'settings.xaiVideo',
};

function label(feature: BuiltinFeatureEntry) {
  const key = mediaLabels[feature.id];
  return key ? t(key) : feature.name;
}

function appAllowed(feature: BuiltinFeatureEntry) {
  return store.appEnabledFeatures[feature.id] ?? feature.defaultEnabled;
}

function selection(feature: BuiltinFeatureEntry) {
  const enabled = props.scope === 'app'
    ? appAllowed(feature)
    : store.currentProject?.settingsOverride.enabledFeatures?.[feature.id];
  return enabled === undefined ? '' : enabled ? 'allow' : 'disallow';
}

async function update(feature: BuiltinFeatureEntry, event: Event) {
  const select = event.target as HTMLSelectElement;
  const value = select.value;
  // Keep the confirmed policy visible until the backend acknowledges the change.
  select.value = selection(feature);
  if (pending.value) return;
  pending.value = feature.id;
  feedback.value = undefined;
  try {
    const saved = props.scope === 'app'
      ? await store.setAppFeatureEnabled(feature.id, value === 'allow')
      : await store.setProjectFeatureOverride(feature.id, value === '' ? null : value === 'allow');
    feedback.value = { id: feature.id, saved };
  } catch {
    feedback.value = { id: feature.id, saved: false };
  } finally {
    pending.value = '';
  }
}
</script>

<template>
  <section class="settings-card">
    <h4>{{ t(scope === 'app' ? 'settings.builtinFeaturesTitle' : 'settings.projFeaturesTitle') }}</h4>
    <p class="muted-text">{{ t(scope === 'app' ? 'settings.featureDefaults' : 'settings.featureOverrides') }}</p>
    <div v-for="feature in store.builtinFeatures" :key="feature.id" :data-feature="feature.id" class="feature-row">
      <div class="feature-info">
        <div class="feature-title">
          <label :for="'policy-' + feature.id">{{ label(feature) }}</label>
          <span v-if="feature.featureKey === 'image_generation'" class="pill pill-info">{{ t('settings.openAiOnly') }}</span>
          <template v-if="mediaLabels[feature.id]">
            <span class="pill pill-warn">{{ t('settings.paidFeature') }}</span>
            <span v-if="!store.providers.xai" class="pill pill-muted">{{ t('settings.xaiKeyNeeded') }}</span>
          </template>
          <template v-else-if="scope === 'app'">
            <span v-if="feature.category" class="pill pill-info">{{ feature.category }}</span>
            <span class="pill pill-muted">{{ feature.effects }}</span>
            <span v-if="feature.companionSkillId" class="pill pill-muted">→ {{ feature.companionSkillId }}</span>
          </template>
        </div>
        <p :id="'description-' + feature.id" class="muted-text">
          {{ mediaLabels[feature.id] ? t('settings.xaiMediaNotice') : feature.description }}
        </p>
        <span v-if="feedback?.id === feature.id" role="status">
          {{ t(feedback.saved ? 'settings.featureSaved' : 'settings.featureError') }}
        </span>
      </div>
      <select :id="'policy-' + feature.id" :aria-describedby="'description-' + feature.id"
        :value="selection(feature)" :disabled="!!pending" class="select-light" @change="update(feature, $event)">
        <option v-if="scope === 'project'" value="">
          {{ t('settings.inheritFeature', { policy: t(appAllowed(feature) ? 'settings.allow' : 'settings.disallow') }) }}
        </option>
        <option value="allow">{{ t('settings.allow') }}</option>
        <option value="disallow">{{ t('settings.disallow') }}</option>
      </select>
    </div>
  </section>
</template>

<style scoped>
.feature-row, .feature-title { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.feature-row { justify-content: space-between; padding: 12px 0; border-bottom: 1px solid var(--border); }
.feature-row:last-child { border-bottom: none; }
.feature-info { min-width: 0; flex: 1 1 290px; overflow-wrap: anywhere; }
.feature-title label { font-weight: 650; }
.pill { white-space: normal; max-width: 100%; }
.feature-info p { font-size: 13px; margin: 6px 0; }
select { max-width: 100%; min-width: min(126px, 100%); }
[role=status] { font-size: 13px; }
</style>
