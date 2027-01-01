<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { useI18n } from '../i18n';
import {
  modelProvider, projectContextCommand, providerLabels, useRuntimeStore,
  type ProjectContext, type ProjectContextCommand,
} from '../stores/runtime';

const { projectId } = defineProps<{ projectId: string }>();
const store = useRuntimeStore();
const { t, locale } = useI18n();
const files = [
  ['AGENT.md', 'context.allRoles'],
  ['AGENT.CNV.md', 'settings.role.conversation'],
  ['AGENT.CRD.md', 'settings.role.coordinator'],
  ['AGENT.EXE.md', 'settings.role.executor'],
  ['AGENT.REV.md', 'settings.role.reviewer'],
  ['AGENT.RPT.md', 'settings.role.reporter'],
  ['AGENT.EXP.md', 'tabs.explorer'],
  ['AGENT.INS.md', 'context.inspector'],
] as const;

const context = shallowRef<ProjectContext>();
const review = computed(() => context.value?.review);
const alias = ref('');
const validAlias = computed(() => /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(alias.value));
const reading = ref(false);
const pending = ref<ProjectContextCommand['type']>();
const busy = computed(() => reading.value || !!pending.value);
const confirmed = ref(false);
const problem = ref('');
const referenceNotice = ref('');
const reviewNotice = ref('');
const recipient = computed(() => {
  const id = review.value?.modelId;
  if (!id) return '';
  const entry = store.modelCatalog.find(model => model.id === id);
  return providerLabels[modelProvider(id, entry)] + ' · ' + id;
});
const language = computed(() => (store.appReportLanguage === 'auto' ? locale.value : store.appReportLanguage).toUpperCase());
const canReview = computed(() => !!(review.value?.fingerprint && review.value.files.length && recipient.value) &&
  !busy.value && !store.currentProject?.stopped);

let mounted = true;
let version = 0;
const current = () => mounted && store.activeProjectId === projectId;
onBeforeUnmount(() => { mounted = false; });

async function refresh() {
  if (!current()) return;
  const read = ++version;
  confirmed.value = false;
  reading.value = true;
  const reply = await projectContextCommand(projectId, { type: 'PROJECT_CONTEXT_GET' });
  if (!current() || version !== read) return;
  reading.value = false;
  context.value = reply.ok ? reply.data : undefined;
  problem.value = reply.ok ? '' : reply.error;
}

// A review decision belongs to a single project, file set, reviewer and report language.
watch([() => store.projectContextSeq, () => store.roleModels.reviewer, () => store.currentProject?.stopped,
  locale, language], refresh, { immediate: true });
watch(recipient, () => { confirmed.value = false; });

async function submit(command: Exclude<ProjectContextCommand, { type: 'PROJECT_CONTEXT_GET' }>) {
  if (!current() || busy.value || !context.value) return;
  if (command.type === 'REFERENCE_PICK' && !validAlias.value) return;
  if (command.type === 'GUIDANCE_REVIEW' && (!confirmed.value || !canReview.value ||
      command.fingerprint !== review.value?.fingerprint)) return;
  confirmed.value = false;
  pending.value = command.type;
  referenceNotice.value = reviewNotice.value = '';
  const sent = version;
  const reply = await projectContextCommand(projectId, command);
  if (!current()) return;
  pending.value = undefined;
  if (reply.ok) {
    if (command.type === 'REFERENCE_PICK') alias.value = '';
    if (version === sent) context.value = reply.data;
    else await refresh(); // A push may have overtaken this response.
  } else if (command.type === 'GUIDANCE_REVIEW') {
    reviewNotice.value = reply.error;
    await refresh();
  } else referenceNotice.value = reply.error;
}
</script>

<template>
  <div v-if="store.activeProjectId === projectId" class="project-context">
    <section class="context-card">
      <header>
        <h4>{{ t('context.references') }}</h4>
        <button type="button" class="btn-secondary" data-context="refresh" :disabled="busy"
          @click="referenceNotice = reviewNotice = ''; refresh()">{{ t(reading ? 'context.loading' : 'context.refresh') }}</button>
      </header>
      <p v-if="problem" role="alert" class="alert">{{ t('context.' + problem) }}</p>
      <p>{{ t('context.referenceScope') }}</p>
      <p class="caution">{{ t('context.referenceWarning') }}</p>
      <div class="picker">
        <label>{{ t('context.alias') }}
          <input v-model="alias" class="input-light" name="referenceAlias" autocomplete="off"
            :disabled="!context || !!pending" spellcheck="false" placeholder="design_notes"
            :aria-invalid="!!alias && !validAlias" />
        </label>
        <button type="button" data-context="pick" class="btn-primary" :disabled="!context || busy || !validAlias"
          @click="submit({ type: 'REFERENCE_PICK', alias })">{{ t('context.pick') }}</button>
      </div>
      <small :class="{ invalid: alias && !validAlias }">{{ t('context.aliasRule') }}</small>
      <p v-if="referenceNotice" role="status" class="caution">{{ t('context.' + referenceNotice) }}</p>
      <ul v-if="context?.references.length" class="references">
        <li v-for="item in context.references" :key="item.alias">
          <div><strong>{{ item.alias }}</strong><bdi dir="ltr">{{ item.path }}</bdi></div>
          <button type="button" data-context="remove" class="btn-secondary" :disabled="busy"
            :aria-label="t('context.removeNamed', { alias: item.alias })"
            @click="submit({ type: 'REFERENCE_REMOVE', alias: item.alias })">{{ t('context.remove') }}</button>
        </li>
      </ul>
      <small v-else-if="context">{{ t('context.noReferences') }}</small>
    </section>

    <section v-if="review" class="context-card guidance">
      <header>
        <h4>{{ t('context.guidance') }}</h4>
        <small>{{ t('context.checked') }} · {{ new Date(review.timestamp).toLocaleString(locale) }}</small>
      </header>
      <p>{{ t('context.guidanceScope') }}</p>
      <div class="reload-note">
        <p>{{ t('context.compact') }}</p>
        <small>{{ t('context.sessions') }}</small>
      </div>
      <ul class="file-list">
        <li v-for="[name, role] in files" :key="name" :data-guidance-file="name">
          <div><code>{{ name }}</code><small>{{ t(role) }}</small></div>
          <div class="status">
            <span>{{ t(review.files.includes(name) ? 'context.detected' : 'context.absent') }}</span>
            <strong v-if="review.changed.includes(name)">{{ t('context.changed') }}</strong>
          </div>
        </li>
      </ul>

      <h5>{{ t('context.findings') }}</h5>
      <ul v-if="review.findings.length" class="findings">
        <li v-for="(finding, i) in review.findings" :key="i">{{ finding }}</li>
      </ul>
      <p v-else>{{ t('context.noFindings') }}</p>

      <div class="review">
        <h5>{{ t('context.extraReview') }}</h5>
        <strong class="recipient">{{ t('context.reviewer') }} · {{ recipient || t('context.unavailable') }}</strong>
        <small>{{ t('context.language') }} · {{ language }}</small>
        <p>{{ t('context.reviewScope', { count: review.files.length }) }}</p>
        <p class="caution">{{ t('context.cost') }}</p>
        <p v-if="store.currentProject?.stopped">{{ t('context.stopped') }}</p>
        <p v-else-if="!review.files.length">{{ t('context.emptyReview') }}</p>
        <label class="confirmation">
          <input v-model="confirmed" type="checkbox" :disabled="!canReview" />
          <span>{{ t('context.confirm') }}</span>
        </label>
        <button type="button" class="btn-primary" data-context="review" :disabled="!confirmed || !canReview"
          @click="submit({ type: 'GUIDANCE_REVIEW', fingerprint: review.fingerprint })">
          {{ t(pending === 'GUIDANCE_REVIEW' ? 'context.reviewing' : 'context.request') }}
        </button>
        <p v-if="reviewNotice" role="alert" class="alert">{{ t('context.' + reviewNotice) }}</p>
        <div v-if="!reading && review.advice && recipient" role="status" class="advice">
          <h5>{{ t('context.advice') }}</h5>
          <p>{{ review.advice }}</p>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.project-context { min-width: 0; overflow-wrap: anywhere; word-break: normal; line-height: 1.5; }
.context-card, .review, .references, .file-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 9px; }
.context-card { padding: 14px; margin-bottom: 14px; background: var(--surface); border: 1px solid var(--border); border-radius: 12px; }
header, .picker, .references li, .file-list li { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px; }
h4, h5, p, ul { margin: 0; }
h4 { font-size: 16px; }
h5 { font-size: 14px; }
p, small, .status { color: var(--ink-muted); }
small, .status { font-size: 13px; }
button { max-width: 100%; min-width: 0; min-height: 34px; font-size: 14px; white-space: normal; overflow-wrap: anywhere; }
button:disabled { opacity: .6; }
.picker { align-items: flex-end; }
.picker label, .references li > div { min-width: 0; flex: 1 1 185px; }
label { font-weight: 600; }
.input-light { width: 100%; min-width: 0; margin-top: 4px; font-size: 14px; font-weight: 400; }
.invalid, .alert { color: var(--danger); }
.references, .file-list { list-style: none; padding: 0; }
.references li { padding-top: 8px; border-top: 1px solid var(--border); }
bdi, small, .status strong { display: block; }
bdi { color: var(--ink-muted); }
.file-list { grid-template-columns: repeat(auto-fit, minmax(min(100%, 236px), 1fr)); gap: 6px; }
.file-list li { border: 1px solid var(--border); border-radius: 6px; padding: 8px; }
.status strong { color: var(--accent); }
.reload-note { padding-inline-start: 10px; border-inline-start: 3px solid var(--accent); }
.findings { padding-inline-start: 20px; }
.review { padding: 12px; background: var(--surface-alt); border: 1px solid var(--border); border-radius: 8px; }
.confirmation { display: flex; gap: 7px; align-items: flex-start; }
.confirmation input { flex: none; width: 16px; height: 16px; margin: 3px 0 0; accent-color: var(--accent); }
.alert, .caution { padding: 7px 9px; border-radius: 6px; }
.caution { background: var(--warn-soft); color: var(--warn); }
.alert { background: var(--danger-soft); }
.advice { border-top: 1px solid var(--border); padding-top: 8px; }
.advice p { white-space: pre-wrap; margin-top: 4px; color: var(--ink); }
</style>
