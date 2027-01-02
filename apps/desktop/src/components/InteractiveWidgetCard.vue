<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useI18n } from '../i18n';
import { type InteractiveUiWidget, type InteractiveWidgetAction, useRuntimeStore } from '../stores/runtime';
import { buildSandboxedWidgetSrcdoc } from '../utils/interactive-widgets';

const props = defineProps<{
  widget: InteractiveUiWidget;
}>();

const store = useRuntimeStore();
const { t } = useI18n();

const collapsed = ref(false);
const fullscreen = ref(false);
const reloadKey = ref(0);
const iframeHeight = ref(props.widget.height ?? 280);
const previewSrcdoc = ref('');
const previewLoading = ref(false);
const previewError = ref('');
let requestVersion = 0;

// Metrics table search & sort state
const tableQuery = ref('');
const sortColIdx = ref<number | null>(null);
const sortAsc = ref(true);

const latestVerification = computed(() => {
  const list = store.currentProject?.deliverableVerifications ?? [];
  const action = props.widget.actions?.find(a => a.actionType === 'verify-deliverable');
  // An unselected native target needs a choice. Never borrow a browser verdict.
  if (action && !action.entryPath) return null;
  const target = action?.entryPath ?? props.widget.entryPath;
  const matches = (v: (typeof list)[number]) => (!target || v.entryPath === target) &&
    (!target || !/(?:^|\/)project\.godot$/i.test(target) || Boolean(v.staticChecks.godot));
  if (props.widget.verificationId) {
    const pinned = list.find(v => v.id === props.widget.verificationId);
    if (pinned && matches(pinned)) return pinned;
    if (target === props.widget.entryPath) return null;
  }
  return [...list].reverse().find(matches) ?? null;
});

const sandboxSrcdoc = computed(() => {
  if (props.widget.kind === 'deliverable-preview') return previewSrcdoc.value;
  if (props.widget.kind === 'html' && props.widget.html) {
    return buildSandboxedWidgetSrcdoc(props.widget.id, props.widget.html, store.darkMode);
  }
  return '';
});

const filteredRows = computed(() => {
  const tbl = props.widget.table;
  if (!tbl) return [];
  const q = tableQuery.value.trim().toLowerCase();
  let rows = tbl.rows.filter((row) => !q || row.some((c) => c.toLowerCase().includes(q)));
  if (sortColIdx.value !== null) {
    const idx = sortColIdx.value;
    const dir = sortAsc.value ? 1 : -1;
    rows = [...rows].sort((a, b) => (a[idx] ?? '').localeCompare(b[idx] ?? '', undefined, { numeric: true }) * dir);
  }
  return rows;
});

function toggleSort(colIdx: number) {
  if (sortColIdx.value === colIdx) {
    sortAsc.value = !sortAsc.value;
  } else {
    sortColIdx.value = colIdx;
    sortAsc.value = true;
  }
}

async function loadPreviewBundle() {
  const version = ++requestVersion;
  previewSrcdoc.value = '';
  previewError.value = '';
  previewLoading.value = props.widget.kind === 'deliverable-preview' && !!store.activeProjectId;
  if (!previewLoading.value) return;
  try {
    const bundle = await store.fetchDeliverableBundle(props.widget.entryPath);
    if (version !== requestVersion) return;
    if (bundle?.bundledHtml) {
      previewSrcdoc.value = bundle.bundledHtml;
      iframeHeight.value = props.widget.height ?? 340;
    } else {
      previewError.value = t('preview.noEntry');
    }
  } catch (err) {
    if (version === requestVersion) previewError.value = err instanceof Error ? err.message : t('preview.noEntry');
  } finally {
    if (version === requestVersion) previewLoading.value = false;
  }
}

function reloadWidget() {
  reloadKey.value += 1;
  if (props.widget.kind === 'deliverable-preview') {
    void loadPreviewBundle();
  }
}

function onActionClick(action: InteractiveWidgetAction) {
  void store.handleWidgetAction(action);
}

function onWindowMessage(ev: MessageEvent) {
  const data = ev.data as {
    __agentWidget?: boolean;
    widgetId?: string;
    type?: string;
    height?: number;
    action?: InteractiveWidgetAction;
  } | null;
  if (!data || data.__agentWidget !== true || data.widgetId !== props.widget.id) return;
  if (data.type === 'resize' && typeof data.height === 'number' && Number.isFinite(data.height)) {
    iframeHeight.value = Math.max(120, Math.min(820, Math.round(data.height)));
  } else if (data.type === 'action' && data.action && typeof data.action === 'object') {
    void store.handleWidgetAction(data.action);
  }
}

onMounted(() => {
  window.addEventListener('message', onWindowMessage);
});

onBeforeUnmount(() => {
  requestVersion++;
  window.removeEventListener('message', onWindowMessage);
});

// Runtime pushes replace message objects. Comparing scalar sources preserves the
// iframe and the player's progress when the preview target stays the same.
watch(
  [() => store.activeProjectId, () => props.widget.id, () => props.widget.kind, () => props.widget.entryPath],
  loadPreviewBundle,
  { immediate: true },
);
</script>

<template>
  <div class="widget-card" :data-widget-kind="widget.kind" :data-widget-id="widget.id">
    <div class="widget-header">
      <div class="widget-title-group">
        <span class="pill pill-info widget-kind-pill">
          {{
            widget.kind === 'deliverable-preview'
              ? t('widget.kindPreview')
              : widget.kind === 'metrics'
                ? t('widget.kindMetrics')
                : widget.kind === 'html'
                  ? t('widget.kindHtml')
                  : t('widget.kindActions')
          }}
        </span>
        <strong class="widget-title">{{ widget.title }}</strong>
        <span
          v-if="widget.kind === 'deliverable-preview' && latestVerification"
          data-testid="widget-verification"
          :class="[
            'pill',
            latestVerification.overallStatus === 'PASS'
              ? 'pill-ok'
              : latestVerification.overallStatus === 'FAIL'
                ? 'pill-danger'
                : 'pill-muted',
          ]"
        >
          {{ latestVerification.staticChecks.godot ? 'Godot · ' : '' }}{{ latestVerification.overallStatus }}
        </span>
      </div>
      <div class="widget-header-actions">
        <button
          v-if="widget.kind === 'html' || widget.kind === 'deliverable-preview'"
          type="button"
          class="btn-xs"
          @click="reloadWidget"
        >
          {{ t('widget.reload') }}
        </button>
        <button
          v-if="widget.kind === 'html' || widget.kind === 'deliverable-preview'"
          type="button"
          class="btn-xs"
          @click="fullscreen = true"
        >
          {{ t('widget.fullscreen') }}
        </button>
        <button
          v-if="widget.kind === 'deliverable-preview'"
          type="button"
          class="btn-xs"
          @click="store.openDeliverablePreview(widget.entryPath)"
        >
          {{ t('widget.openPreviewTab') }}
        </button>
        <button type="button" class="btn-xs" @click="collapsed = !collapsed">
          {{ collapsed ? t('widget.expand') : t('widget.collapse') }}
        </button>
      </div>
    </div>

    <p v-if="!collapsed && widget.description" class="widget-desc">{{ widget.description }}</p>

    <div v-if="!collapsed" class="widget-body">
      <!-- Sandboxed HTML / Live Deliverable Preview -->
      <template v-if="widget.kind === 'html' || widget.kind === 'deliverable-preview'">
        <div v-if="previewLoading" class="widget-empty">{{ t('preview.loading') }}</div>
        <div v-else-if="previewError" class="widget-empty">{{ previewError }}</div>
        <iframe
          v-else-if="sandboxSrcdoc"
          :key="reloadKey"
          class="widget-iframe"
          sandbox="allow-scripts"
          :srcdoc="sandboxSrcdoc"
          :style="{ height: `${iframeHeight}px` }"
          :title="widget.title"
        />
        <div class="widget-sandbox-note">{{ t('widget.sandboxNote') }}</div>
      </template>

      <!-- Metrics & Sortable Table -->
      <template v-if="widget.kind === 'metrics'">
        <div v-if="widget.items && widget.items.length > 0" class="metric-grid">
          <div v-for="(it, idx) in widget.items" :key="idx" class="metric-tile">
            <span class="metric-label">{{ it.label }}</span>
            <div class="metric-val-row">
              <strong class="metric-val">{{ it.value }}</strong>
              <span
                v-if="it.status"
                :class="[
                  'pill',
                  it.status === 'ok'
                    ? 'pill-ok'
                    : it.status === 'fail'
                      ? 'pill-danger'
                      : it.status === 'warn'
                        ? 'pill-info'
                        : 'pill-muted',
                ]"
              >
                {{ it.status.toUpperCase() }}
              </span>
            </div>
            <span v-if="it.detail" class="metric-detail">{{ it.detail }}</span>
          </div>
        </div>

        <div v-if="widget.table && widget.table.columns.length > 0" class="table-wrap">
          <input
            v-model="tableQuery"
            type="text"
            class="table-filter"
            :placeholder="t('widget.filterPlaceholder')"
          />
          <table class="metric-table">
            <thead>
              <tr>
                <th
                  v-for="(col, cIdx) in widget.table.columns"
                  :key="cIdx"
                  @click="toggleSort(cIdx)"
                >
                  {{ col }}
                  <span v-if="sortColIdx === cIdx">{{ sortAsc ? '▲' : '▼' }}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(row, rIdx) in filteredRows" :key="rIdx">
                <td v-for="(cell, cIdx) in row" :key="cIdx">{{ cell }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </template>

      <!-- Interactive Action Buttons -->
      <div v-if="widget.actions && widget.actions.length > 0" class="widget-actions-bar">
        <button
          v-for="(act, idx) in widget.actions"
          :key="idx"
          type="button"
          :class="[
            act.style === 'primary'
              ? 'btn-primary btn-xs'
              : act.style === 'danger'
                ? 'btn-stop btn-xs'
                : 'btn-xs',
          ]"
          @click="onActionClick(act)"
        >
          {{ act.label }}
        </button>
      </div>
    </div>

    <!-- Fullscreen Modal -->
    <div v-if="fullscreen" class="widget-fullscreen-backdrop" @click.self="fullscreen = false">
      <div class="widget-fullscreen-modal">
        <div class="widget-header">
          <strong class="widget-title">{{ widget.title }}</strong>
          <div class="widget-header-actions">
            <button type="button" class="btn-xs" @click="reloadWidget">{{ t('widget.reload') }}</button>
            <button type="button" class="btn-xs" @click="fullscreen = false">× {{ t('widget.close') }}</button>
          </div>
        </div>
        <iframe
          v-if="sandboxSrcdoc"
          :key="`fs-${reloadKey}`"
          class="widget-fullscreen-iframe"
          sandbox="allow-scripts"
          :srcdoc="sandboxSrcdoc"
          :title="widget.title"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.widget-card { margin-top: 10px; background: var(--surface-alt); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; }
.widget-header { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; }
.widget-title-group { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; min-width: 0; }
.widget-header-actions, .metric-tile, .widget-body, .widget-header-actions button { min-width: 0; max-width: 100%; }
.widget-header-actions button { white-space: normal; overflow-wrap: anywhere; }
.widget-kind-pill { font-size: 10px; text-transform: uppercase; letter-spacing: 0.03em; }
.widget-title { font-size: 12px; color: var(--ink); }
.widget-header-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.widget-desc { margin: 0; font-size: 12px; color: var(--ink-muted); }
.widget-body { display: flex; flex-direction: column; gap: 8px; }
.widget-iframe { width: 100%; border: 1px solid var(--border); border-radius: 8px; background: #fff; }
.widget-sandbox-note { font-size: 10px; color: var(--ink-subtle); }
.widget-empty { padding: 16px; text-align: center; font-size: 12px; color: var(--ink-muted); border: 1px dashed var(--border); border-radius: 8px; }
.metric-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 8px; }
.metric-tile { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 3px; }
.metric-label { font-size: 11px; color: var(--ink-muted); }
.metric-val-row { display: flex; justify-content: space-between; align-items: center; gap: 6px; }
.metric-val { font-size: 14px; color: var(--ink); }
.metric-detail { font-size: 10px; color: var(--ink-subtle); }
.table-wrap { display: flex; flex-direction: column; gap: 6px; overflow-x: auto; }
.table-filter { width: 100%; max-width: 280px; padding: 4px 8px; font-size: 12px; border-radius: 6px; border: 1px solid var(--border); background: var(--surface); color: var(--ink); }
.metric-table { width: 100%; border-collapse: collapse; font-size: 12px; background: var(--surface); border: 1px solid var(--border); border-radius: 8px; overflow: hidden; }
.metric-table th, .metric-table td { padding: 6px 8px; text-align: left; border-bottom: 1px solid var(--border); }
.metric-table th { background: var(--paper); color: var(--ink-muted); font-weight: 600; cursor: pointer; user-select: none; white-space: nowrap; }
.widget-actions-bar { display: flex; flex-wrap: wrap; gap: 6px; }
.widget-fullscreen-backdrop { position: fixed; inset: 0; background: rgba(10, 12, 10, 0.65); z-index: 900; display: flex; align-items: center; justify-content: center; padding: 24px; }
.widget-fullscreen-modal { width: min(1160px, 94vw); height: min(86vh, 840px); background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.widget-fullscreen-iframe { flex: 1; width: 100%; border: 1px solid var(--border); border-radius: 8px; background: #fff; }
</style>
