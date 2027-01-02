<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue';
import { useI18n } from '../i18n';
import {
  explorerCommand, explorerFields, explorerFocuses, explorerTriggers, modelProvider,
  providerLabels, useRuntimeStore, type ExplorerSession, type ExplorerState, type ProjectUiState,
} from '../stores/runtime';

const { project } = defineProps<{ project: ProjectUiState }>();
const store = useRuntimeStore();
const { t, locale } = useI18n();
const draft = project.explorer;
const pane = ref<HTMLElement>();
const confirmed = ref(false);
const state = ref<ExplorerState>({ running: false });
const coordinatorChoice = ref('');
const updatingPermission = ref(false);
const consultationNote = useId();
const reading = ref(false);
const synchronized = ref(false);
const cancelling = ref(false);
const error = ref('');
const added = ref('');
const models = computed(() => store.modelCatalog.filter(m =>
  m.modalities?.includes('text') && (m.maxOutputTokens ?? 0) >= 2048 && store.providers[modelProvider(m.id, m)]));
const selected = computed(() => models.value.find(m => m.id === draft.modelId));
// A grant can have succeeded even when the follow-up state call fails.
const showRevoke = computed(() => !!state.value.coordinatorModelId || (!synchronized.value && !reading.value));
const canAllow = computed(() => synchronized.value && !reading.value && !updatingPermission.value &&
  !project.stopped && !state.value.running && !state.value.coordinatorModelId &&
  models.value.some(m => m.id === coordinatorChoice.value));
const permission = computed(() => {
  if (updatingPermission.value) return t('explorer.coordinatorUpdating');
  if (!synchronized.value) return t('explorer.coordinatorUnknown');
  const id = state.value.coordinatorModelId;
  if (!id) return t('explorer.coordinatorOff');
  const entry = store.modelCatalog.find(m => m.id === id);
  return t('explorer.coordinatorOn', { model: entry ? providerLabels[modelProvider(id, entry)] + ' · ' + id : id });
});
const session = computed(() => !project.stopped && !state.value.running ? state.value.session : undefined);
const ready = computed(() => synchronized.value && !project.stopped && !state.value.running && !cancelling.value && !reading.value && !updatingPermission.value &&
  !!(draft.trigger && draft.focus && selected.value && draft.question.trim() && draft.evidence.trim()) &&
  draft.question.length <= 1200 && draft.evidence.length <= 6000);

let mounted = true;
let readVersion = 0;
let operation = 0;
const current = () => mounted && store.currentProject === project;
onBeforeUnmount(() => { mounted = false; });

// A billable confirmation belongs to one unchanged brief, project, model and language.
watch([() => draft.trigger, () => draft.focus, () => draft.question, () => draft.evidence,
  selected, locale, () => project.stopped, () => project.safetyEpoch, () => draft.updates],
  () => { confirmed.value = false; }, { flush: 'sync' });

async function refresh() {
  const version = ++readVersion;
  reading.value = true;
  const reply = await explorerCommand(project.projectId, { type: 'EXPLORER_GET_STATE' });
  if (!current() || version !== readVersion) return false;
  reading.value = false;
  synchronized.value = !!reply.data;
  // A failed read cannot prove revocation. Keep a known grant revocable.
  state.value = reply.data ?? { running: false, coordinatorModelId: state.value.coordinatorModelId };
  if (reply.error) error.value = reply.error;
  else if (error.value === 'EXPLORER_FAILED') error.value = '';
  return !!reply.data;
}

async function setCoordinator(modelId: string | null) {
  if (!current() || updatingPermission.value || (modelId !== null && !canAllow.value)) return;
  updatingPermission.value = true;
  confirmed.value = false;
  error.value = '';
  const reply = await explorerCommand(project.projectId, { type: 'EXPLORER_SET_COORDINATOR', modelId });
  if (!current()) return;
  coordinatorChoice.value = '';
  // Reconcile with project pushes, Stop and concurrent changes in another pane.
  await refresh();
  if (!current()) return;
  updatingPermission.value = false;
  if (reply.error) error.value = reply.error;
}

// Ignore unrelated chat and progress pushes. The backend determines actual validity.
const revision = computed(() => JSON.stringify([
  project.internalSnapshot.ownershipEpochs,
  project.checklists.map(c => [c.id, c.generation, c.reasonId, c.state]),
  project.milestones.map(m => [m.id, m.revision, m.state]),
]));
watch([() => draft.updates, () => project.stopped, () => project.safetyEpoch, revision], () => {
  // A project revision or Stop can invalidate even a previously completed suggestion.
  state.value.session = undefined;
  confirmed.value = false;
  added.value = '';
  if (project.stopped) {
    ++operation;
    cancelling.value = false;
    coordinatorChoice.value = '';
    error.value = '';
  }
  void refresh();
}, { immediate: true });

async function run() {
  if (!current() || !ready.value || !confirmed.value || !draft.trigger || !draft.focus) return;
  const token = ++operation;
  const id = crypto.randomUUID();
  ++readVersion;
  confirmed.value = false;
  error.value = added.value = '';
  state.value = { running: true, requestId: id, coordinatorModelId: state.value.coordinatorModelId };
  pane.value?.scrollTo(0, 0);
  const reply = await explorerCommand(project.projectId, { type: 'EXPLORER_RUN', input: {
    trigger: draft.trigger, focus: draft.focus, question: draft.question.trim(),
    evidence: draft.evidence.trim(), language: locale.value, modelId: draft.modelId,
  } }, id);
  if (!current() || token !== operation) return;
  // A cancellation or revision may already have superseded the original response.
  await refresh();
  if (current() && token === operation && reply.error) error.value = reply.error;
}

async function cancel() {
  const requestId = state.value.requestId;
  if (!current() || !requestId || !state.value.running || cancelling.value) return;
  const token = ++operation;
  cancelling.value = true;
  const reply = await explorerCommand(project.projectId, { type: 'EXPLORER_CANCEL', requestId });
  if (!current() || token !== operation) return;
  error.value = reply.error ?? 'EXPLORER_CANCELLED';
  await refresh();
  cancelling.value = false;
}

async function append(result: ExplorerSession, index?: number) {
  if (!current() || reading.value || store.sendingChat || project.stopped) return;
  if (!await refresh() || !current() || store.sendingChat) return;
  if (session.value?.requestId !== result.requestId) {
    error.value = 'EXPLORER_STALE';
    return;
  }
  const { summary, question, candidates } = session.value.result;
  const candidate = index === undefined ? undefined : candidates[index];
  const lines = [t('explorer.draftIntro'), summary, question];
  if (candidate) {
    lines.push(candidate.title, ...explorerFields.map(field => t('explorer.' + field) + ' — ' + candidate[field]));
  }
  const text = lines.filter(Boolean).join('\n');
  if (!project.composerDraft.includes(text)) {
    project.composerDraft = [project.composerDraft, text].filter(Boolean).join('\n\n');
  }
  added.value = result.requestId;
  store.openMdiTab('chat', t('tabs.chat'));
  await nextTick();
  if (store.currentProject === project) document.querySelector<HTMLTextAreaElement>('.composer-textarea')?.focus();
}
</script>

<template>
  <section ref="pane" class="explorer-pane" :aria-label="t('explorer.title')">
    <div class="content">
      <header>
        <div class="row">
          <h2>{{ t('explorer.title') }}</h2>
          <button type="button" class="btn-xs" :disabled="reading || cancelling || updatingPermission"
            @click="error = ''; refresh()">{{ t('explorer.refresh') }}</button>
        </div>
        <p>{{ t('explorer.intro') }}</p>
      </header>

      <p v-if="project.stopped" role="status" class="notice">{{ t('explorer.stopped') }}</p>
      <p v-if="error" role="alert" class="notice">{{ t('explorer.' + error) }}</p>
      <section class="card consultation" :aria-label="t('explorer.coordinator')">
        <div class="row">
          <h3>{{ t('explorer.coordinator') }}</h3>
          <strong role="status" data-explorer="coordinator-status">{{ permission }}</strong>
          <button v-if="showRevoke" type="button" class="btn-secondary"
            data-explorer="coordinator-disable" :disabled="updatingPermission"
            @click="setCoordinator(null)">{{ t('explorer.coordinatorRevoke') }}</button>
        </div>
        <div :id="consultationNote">
          <p>{{ t('explorer.coordinatorScope') }}</p>
          <p>{{ t('explorer.coordinatorDisclosure') }}</p>
          <small>{{ t('explorer.coordinatorLifetime') }}</small>
        </div>
        <div v-if="!showRevoke && !project.stopped" class="consultation-controls">
          <label>{{ t('explorer.coordinatorModel') }}
            <select v-model="coordinatorChoice" name="coordinatorModel" class="select-light"
              :disabled="!synchronized || updatingPermission || !models.length || state.running">
              <option disabled value="">{{ t('explorer.choose') }}</option>
              <option v-for="m in models" :key="m.id" :value="m.id">{{ providerLabels[modelProvider(m.id, m)] }} · {{ m.id }}</option>
            </select>
          </label>
          <button type="button" class="btn-secondary" data-explorer="coordinator-enable"
            :aria-describedby="consultationNote" :disabled="!canAllow"
            @click="setCoordinator(coordinatorChoice)">{{ t('explorer.coordinatorAllow') }}</button>
        </div>
      </section>
      <div v-if="!project.stopped && (state.running || cancelling)" class="card">
        <strong role="status">{{ t(cancelling ? 'explorer.cancelling' : 'explorer.running') }}</strong>
        <p>{{ t('explorer.cancelNote') }}</p>
        <button type="button" class="btn-secondary" data-explorer="cancel"
          :disabled="cancelling || !state.requestId" @click="cancel">{{ t('explorer.cancel') }}</button>
      </div>
      <template v-else-if="!project.stopped">
        <section v-if="session" class="results">
          <div class="card">
            <h3 role="status">{{ t('explorer.' + session.result.outcome) }}</h3>
            <strong v-if="session.origin === 'automatic'">{{ t('explorer.automaticResult') }}</strong>
            <strong v-else-if="session.origin === 'coordinator'">{{ t('explorer.coordinatorResult') }}</strong>
            <small>{{ session.modelId }} · {{ new Date(session.timestamp).toLocaleString(locale) }}</small>
            <small>{{ t('explorer.trigger.' + session.trigger) }} · {{ t('explorer.focus.' + session.focus) }}</small>
            <small>{{ session.usage ? t('explorer.usage', { input: session.usage.inputTokens, output: session.usage.outputTokens }) : t('explorer.unknownUsage') }}</small>
            <p class="summary">{{ session.result.summary }}</p>
            <strong v-if="session.result.question">{{ session.result.question }}</strong>
            <p>{{ t(session.origin ? 'explorer.coordinatorAdvisory' : 'explorer.advisory') }}</p>
            <button v-if="!session.result.candidates.length" type="button" class="btn-secondary" data-explorer="draft"
              :disabled="reading || store.sendingChat" @click="append(session)">{{ t('explorer.draft') }}</button>
          </div>
          <article v-for="(candidate, index) in session.result.candidates" :key="index" class="card">
            <h3>{{ index + 1 }} · {{ candidate.title }}</h3>
            <dl>
              <div v-for="field in explorerFields" :key="field" :class="{ rejection: field === 'rejectIf' }">
                <dt>{{ t('explorer.' + field) }}</dt>
                <dd>{{ candidate[field] }}</dd>
              </div>
            </dl>
            <button type="button" class="btn-secondary" data-explorer="draft" :disabled="reading || store.sendingChat"
              @click="append(session, index)">{{ t('explorer.draft') }}</button>
          </article>
          <p v-if="added === session.requestId" role="status">{{ t('explorer.added') }}</p>
        </section>

        <details :open="!session">
          <summary v-show="session">{{ t('explorer.another') }}</summary>
          <div class="brief">
            <h3 v-if="!session">{{ t('explorer.manual') }}</h3>
            <div class="pair">
              <label>{{ t('explorer.trigger') }}
                <select v-model="draft.trigger" class="select-light" name="trigger">
                  <option disabled value="">{{ t('explorer.choose') }}</option>
                  <option v-for="key in explorerTriggers" :key="key" :value="key">{{ t('explorer.trigger.' + key) }}</option>
                </select>
              </label>
              <label>{{ t('explorer.focus') }}
                <select v-model="draft.focus" class="select-light" name="focus">
                  <option disabled value="">{{ t('explorer.choose') }}</option>
                  <option v-for="key in explorerFocuses" :key="key" :value="key">{{ t('explorer.focus.' + key) }}</option>
                </select>
              </label>
            </div>
            <label>
              <span class="row">{{ t('explorer.questionLabel') }}<small>{{ draft.question.length }} / 1,200</small></span>
              <textarea v-model="draft.question" name="question" class="input-light" rows="2" maxlength="1200"
                :placeholder="t('explorer.prompt')" />
            </label>
            <label>
              <span class="row">{{ t('explorer.evidence') }}<small>{{ draft.evidence.length }} / 6,000</small></span>
              <small>{{ t('explorer.evidence.' + (draft.trigger || 'default')) }}</small>
              <textarea v-model="draft.evidence" name="evidence" class="input-light" rows="3" maxlength="6000" />
            </label>
            <label>{{ t('explorer.model') }}
              <select v-model="draft.modelId" class="select-light" name="model" :disabled="!models.length">
                <option disabled value="">{{ t('explorer.choose') }}</option>
                <option v-for="m in models" :key="m.id" :value="m.id">{{ providerLabels[modelProvider(m.id, m)] }} · {{ m.id }}</option>
              </select>
            </label>
            <p v-if="!models.length" class="notice">{{ t('explorer.noModels') }}</p>
            <div class="card confirmation">
              <strong v-if="selected">{{ providerLabels[modelProvider(selected.id, selected)] }} · {{ selected.id }}</strong>
              <p>{{ t('explorer.scope') }}</p>
              <p>{{ t('explorer.limits') }}</p>
              <strong>{{ t('explorer.price') }}</strong>
              <label class="check">
                <input v-model="confirmed" type="checkbox" :disabled="!ready" />
                <span>{{ t('explorer.confirm') }}</span>
              </label>
              <button type="button" data-explorer="run" class="btn-primary" :disabled="!ready || !confirmed"
                @click="run">{{ t('explorer.run') }}</button>
            </div>
          </div>
        </details>
      </template>
    </div>
  </section>
</template>

<style scoped>
.explorer-pane { flex: 1; min-width: 0; min-height: 0; overflow: auto; background: var(--paper); color: var(--ink); }
.content { max-width: 820px; margin: auto; padding: 14px; overflow-wrap: anywhere; }
.content, .brief, .results, .card, header, dl { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
header, .card { gap: 7px; }
h2, h3, p, dl, dd { margin: 0; }
h2 { font-size: 18px; }
h3 { font-size: 16px; color: var(--accent); }
p, small { color: var(--ink-muted); font-weight: 400; }
small { font-size: 13px; }
.row { display: flex; align-items: center; justify-content: space-between; gap: 4px; flex-wrap: wrap; }
.pair { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 235px), 1fr)); gap: 10px; }
.consultation-controls { display: flex; flex-wrap: wrap; align-items: end; gap: 8px; }
.consultation-controls label { flex: 1 1 220px; }
.consultation-controls button { max-width: 100%; }
label { display: flex; flex-direction: column; gap: 4px; font-weight: 600; min-width: 0; }
textarea, select { font-size: 14px; line-height: 1.45; width: 100%; min-width: 0; }
textarea { resize: vertical; }
.card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
.confirmation { border-top: 3px solid var(--accent); }
.check { flex-direction: row; align-items: flex-start; gap: 7px; cursor: pointer; }
.check input { margin: 3px 0 0; width: 16px; height: 16px; flex: none; accent-color: var(--accent); }
button { min-height: 32px; font-size: 14px; white-space: normal; }
button:disabled { opacity: .6; }
summary { color: var(--accent); cursor: pointer; font-weight: 600; padding-block: 8px; }
dt { font-weight: 600; }
dd, .summary { color: var(--ink); white-space: pre-wrap; }
.notice, .rejection { padding: 8px 10px; color: var(--warn); background: var(--warn-soft); border-radius: 6px; }
</style>
