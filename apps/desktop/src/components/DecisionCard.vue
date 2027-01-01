<script setup lang="ts">
import { computed, ref, useId, watchEffect } from 'vue';
import { useI18n } from '../i18n';
import { useRuntimeStore, type DecisionResponse, type InteractiveUiWidget } from '../stores/runtime';

const props = defineProps<{ widget: InteractiveUiWidget }>();
const store = useRuntimeStore();
const { t } = useI18n();
const id = useId();
// The chat pane unmounts while inspecting a linked item. Drafts stay in this project's UI memory.
function draftField(field: 'choice' | 'comment') {
  return computed({
    get: () => store.currentProject?.decisionDrafts[props.widget.id]?.[field] ?? '',
    set: (value: string) => {
      const drafts = store.currentProject?.decisionDrafts;
      if (drafts) (drafts[props.widget.id] ??= { choice: '', comment: '' })[field] = value;
    },
  });
}
const choice = draftField('choice');
const comment = draftField('comment');
watchEffect(() => {
  const drafts = store.currentProject?.decisionDrafts;
  if (drafts && (props.widget.response || props.widget.stale)) delete drafts[props.widget.id];
});
const error = ref(false);
const choices = computed(() => props.widget.kind === 'question' ? props.widget.options ?? [] : []);
const ready = computed(() => choices.value.length ? choices.value.includes(choice.value) : !!comment.value.trim());
const disabled = computed(() => !!store.respondingToDecision || store.sendingChat || !!store.currentProject?.stopped);
const held = computed(() => props.widget.response?.decision === 'reject' || props.widget.response?.decision === 'revise');

async function submit(decision: DecisionResponse['decision']) {
  if (disabled.value || props.widget.stale || props.widget.response) return;
  if (decision === 'answer' && !ready.value || decision === 'revise' && !comment.value.trim()) return;
  error.value = false;
  error.value = !await store.respondToDecision(props.widget.id, {
    decision,
    ...(choice.value ? { choice: choice.value } : {}),
    ...(comment.value.trim() ? { comment: comment.value.trim() } : {}),
  });
}
</script>

<template>
  <section class="decision-card" tabindex="-1" :data-decision-id="widget.id" :aria-labelledby="id">
    <div class="decision-top">
      <strong>{{ t('decision.' + widget.kind) }}</strong>
      <span role="status" :class="['pill', widget.stale ? 'pill-muted' : held ? 'pill-danger' : widget.response ? 'pill-ok' : 'pill-warn']">
        {{ t('decision.' + (widget.stale ? 'stale' : widget.response?.decision ?? 'pending')) }}
      </span>
    </div>
    <h3 :id="id">{{ widget.title }}</h3>
    <p v-if="widget.description">{{ widget.description }}</p>
    <div v-if="widget.targets?.length" class="targets">
      <span>{{ t('decision.targets') }}</span>
      <button v-for="target in widget.targets" :key="target.kind + target.id" type="button" class="btn-xs"
        @click="target.kind === 'checklist' ? store.openChecklistDetail(target.id) : store.openMilestoneDetail(target.id)">
        {{ t(target.kind === 'checklist' ? 'tabs.detailChecklist' : 'tabs.detailMilestone') }} · {{ target.title || target.id }} ↗
      </button>
    </div>

    <div v-if="widget.response" class="receipt">
      <strong v-if="widget.stale">{{ t('decision.' + widget.response.decision) }}</strong>
      <p v-if="widget.response.choice">{{ widget.response.choice }}</p>
      <p v-if="widget.response.comment">{{ widget.response.comment }}</p>
      <small v-if="widget.targets?.length && !widget.stale">{{ t(held ? 'decision.held' : 'decision.recorded') }}</small>
    </div>
    <p v-else-if="widget.stale" class="hint">{{ t('decision.expired') }}</p>
    <template v-else>
      <p class="hint" v-if="widget.targets?.length">{{ t('decision.blocks') }}</p>
      <fieldset v-if="choices.length" :disabled="disabled">
        <legend>{{ t('decision.pick') }}</legend>
        <label v-for="item in choices" :key="item" :class="['choice', { selected: choice === item }]">
          <input v-model="choice" type="radio" :name="id" :value="item" />
          <span>{{ item }}</span>
        </label>
      </fieldset>
      <label class="response">
        {{ t(widget.kind === 'question' && !choices.length ? 'decision.write' :
          widget.kind === 'plan-review' ? 'decision.planNote' : 'decision.comment') }}
        <textarea v-model="comment" rows="2" maxlength="4000" :disabled="disabled" />
      </label>
      <div class="actions">
        <button v-if="widget.kind === 'question'" type="button" class="btn-primary" data-decision="answer"
          :disabled="disabled || !ready" @click="submit('answer')">{{ t('decision.send') }}</button>
        <template v-else>
          <button type="button" class="btn-primary" data-decision="approve" :disabled="disabled"
            @click="submit('approve')">{{ t('decision.accept') }}</button>
          <button v-if="widget.kind === 'plan-review'" type="button" class="btn-secondary" data-decision="revise"
            :disabled="disabled || !comment.trim()" @click="submit('revise')">{{ t('decision.changes') }}</button>
          <button type="button" class="btn-secondary decline" data-decision="reject" :disabled="disabled"
            @click="submit('reject')">{{ t('decision.decline') }}</button>
        </template>
      </div>
      <span v-if="store.respondingToDecision === widget.id" role="status">{{ t('decision.sending') }}</span>
      <span v-else-if="error" role="alert">{{ t('decision.failed') }}</span>
    </template>
  </section>
</template>

<style scoped>
.decision-card {
  display: grid; gap: 10px; grid-template-columns: minmax(0, 1fr);
  min-width: 0; padding: 14px; border: 1px solid var(--border-strong); border-radius: 12px;
  background: var(--surface); color: var(--ink); box-shadow: var(--card-shadow);
  font-size: 14px; line-height: 1.55; overflow-wrap: anywhere; scroll-margin: 8px;
}
.decision-top, .actions, .targets { display: flex; gap: 7px; align-items: center; flex-wrap: wrap; }
.decision-top { justify-content: space-between; color: var(--accent); }
.decision-card h3, .decision-card p { margin: 0; white-space: pre-wrap; }
.decision-card h3 { font-size: 17px; line-height: 1.4; }
.targets, .hint, .receipt small, .response, legend { color: var(--ink-muted); font-size: 13px; }
.targets button { max-width: 100%; white-space: normal; text-align: start; overflow-wrap: anywhere; }
fieldset { min-width: 0; border: 0; margin: 0; padding: 0; }
.choice { display: flex; align-items: center; gap: 10px; padding: 9px; cursor: pointer;
  border: 1px solid var(--border-strong); border-radius: 8px; margin-top: 6px; }
.choice.selected { background: var(--accent-soft); border-color: var(--accent); }
.choice input { margin: 0; width: 16px; height: 16px; accent-color: var(--accent); flex-shrink: 0; }
.choice:focus-within, textarea:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
textarea { display: block; margin-top: 5px; width: 100%; resize: vertical; font-size: 14px; color: var(--ink);
  background: var(--surface-alt); border: 1px solid var(--border-strong); border-radius: 8px; padding: 9px; line-height: 1.5; }
.actions button { min-height: 36px; font-size: 14px; }
.actions button:disabled { background: var(--surface-alt); color: var(--ink-subtle); border: 1px dashed var(--border-strong); cursor: not-allowed; transform: none; box-shadow: none; }
.actions .decline, [role=alert] { color: var(--danger); }
.receipt { display: grid; gap: 3px; border-left: 3px solid var(--accent); background: var(--surface-alt); padding: 10px; }
.receipt:empty { display: none; }
</style>
