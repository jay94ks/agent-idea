<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n } from '../i18n';
import { type MethodologyCatalogEntry, useRuntimeStore } from '../stores/runtime';
import MarkdownContent from './MarkdownContent.vue';

const props = defineProps<{
  scope: 'app' | 'project';
}>();

const emit = defineEmits<{
  (e: 'saved', msg: string): void;
}>();

const store = useRuntimeStore();
const { t } = useI18n();

const editorOpen = ref(false);
const form = ref({
  name: '',
  title: '',
  description: '',
  tagsCsv: '',
  body: '',
});

const expandedId = ref<string | null>(null);
const activeFilePath = ref<string>('METHODOLOGY.md');
const activeFileContent = ref<string>('');
const activeFileOutbound = ref<Array<{ label: string; targetPath: string; exists: boolean }>>([]);
const fileLoading = ref(false);
const viewRawFile = ref(false);

const isMarkdownFile = computed(() => /\.(md|mdx)$/i.test(activeFilePath.value));

const addFileOpen = ref(false);
const fileForm = ref({
  relPath: 'examples/example-case.md',
  content: '',
  insertLink: true,
});

const displayedMethodologies = computed<MethodologyCatalogEntry[]>(() => {
  if (props.scope === 'app') {
    return store.methodologiesCatalog.filter((m) => m.scope !== 'project');
  }
  return store.methodologiesCatalog;
});

function brokenLinkCount(m: MethodologyCatalogEntry): number {
  return m.links.filter((l) => !l.exists).length;
}

function openNewEditor() {
  form.value = {
    name: '',
    title: '',
    description: '',
    tagsCsv: '',
    body: '# Methodology\n\n1. Frame the problem clearly.\n2. Follow linked examples.\n',
  };
  editorOpen.value = true;
}

function openEditEditor(m: MethodologyCatalogEntry) {
  form.value = {
    name: m.slug,
    title: m.title,
    description: m.description,
    tagsCsv: m.tags.join(', '),
    body: m.body,
  };
  editorOpen.value = true;
}

async function customizeForProject(m: MethodologyCatalogEntry) {
  const linkedFiles: Array<{ relPath: string; content: string }> = [];
  for (const f of m.files) {
    if (f.relPath === 'METHODOLOGY.md') continue;
    const doc = await store.readMethodologyFile(m.id, f.relPath);
    if (doc) linkedFiles.push({ relPath: f.relPath, content: doc.content });
  }
  await store.upsertMethodology({
    scope: 'project',
    name: m.slug,
    title: m.title,
    description: m.description,
    tags: [...m.tags],
    recommendedRoles: [...m.recommendedRoles],
    body: m.body,
    linkedFiles,
  });
  emit('saved', t('settings.savedMethodology', { name: m.title, scope: 'project' }));
}

async function submitMethodologyForm() {
  if (!form.value.name.trim() || !form.value.description.trim()) return;
  const tags = form.value.tagsCsv
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  await store.upsertMethodology({
    scope: props.scope,
    name: form.value.name.trim(),
    title: form.value.title.trim() || form.value.name.trim(),
    description: form.value.description.trim(),
    tags,
    body: form.value.body,
  });
  editorOpen.value = false;
  emit('saved', t('settings.savedMethodology', { name: form.value.title || form.value.name, scope: props.scope }));
}

async function installFromFolder() {
  const picked = await store.pickFolder();
  if (!picked) return;
  await store.installMethodologyFromFolder(props.scope, picked);
  emit('saved', t('settings.savedMethodologyInstalled', { scope: props.scope }));
}

async function toggleBrowse(m: MethodologyCatalogEntry) {
  if (expandedId.value === m.id) {
    expandedId.value = null;
    addFileOpen.value = false;
    return;
  }
  expandedId.value = m.id;
  addFileOpen.value = false;
  await openFile(m.id, 'METHODOLOGY.md');
}

async function openFile(methodologyId: string, relPath: string) {
  fileLoading.value = true;
  activeFilePath.value = relPath;
  try {
    const doc = await store.readMethodologyFile(methodologyId, relPath);
    if (doc) {
      activeFileContent.value = doc.content;
      activeFileOutbound.value = doc.outboundLinks;
    } else {
      activeFileContent.value = '';
      activeFileOutbound.value = [];
    }
  } finally {
    fileLoading.value = false;
  }
}

async function submitLinkedFile(m: MethodologyCatalogEntry) {
  const cleanRel = fileForm.value.relPath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanRel || cleanRel === 'METHODOLOGY.md') return;
  await store.upsertMethodologyFile({
    scope: props.scope,
    methodologyId: m.id,
    relPath: cleanRel,
    content: fileForm.value.content,
  });
  if (fileForm.value.insertLink) {
    const linkLabel = cleanRel.split('/').pop() ?? cleanRel;
    const linkLine = `- [${linkLabel}](./${cleanRel})`;
    const nextBody = m.body.includes(`./${cleanRel}`) ? m.body : `${m.body.trim()}\n\n${linkLine}\n`;
    await store.upsertMethodology({
      scope: props.scope,
      name: m.slug,
      title: m.title,
      description: m.description,
      tags: [...m.tags],
      recommendedRoles: [...m.recommendedRoles],
      body: nextBody,
    });
  }
  addFileOpen.value = false;
  fileForm.value = { relPath: 'examples/example-case.md', content: '', insertLink: true };
  emit('saved', t('settings.savedMethodologyFile', { path: cleanRel }));
  await openFile(m.id, cleanRel);
}

async function deleteLinkedFile(m: MethodologyCatalogEntry, relPath: string) {
  await store.removeMethodologyFile({
    scope: props.scope,
    methodologyId: m.id,
    relPath,
  });
  if (activeFilePath.value === relPath) {
    await openFile(m.id, 'METHODOLOGY.md');
  }
}

async function savePolicy(methodologyId: string, rawValue: string) {
  if (props.scope === 'app') {
    await store.setAppMethodologyEnabled(methodologyId, rawValue === 'allow');
  } else {
    if (rawValue === '') await store.setProjectMethodologyOverride(methodologyId, null);
    else await store.setProjectMethodologyOverride(methodologyId, rawValue === 'allow');
  }
}

function canEditContent(m: MethodologyCatalogEntry): boolean {
  if (props.scope === 'app') return m.scope === 'app' && !m.isBuiltin;
  return m.scope === 'project';
}
</script>

<template>
  <section class="settings-card methodology-section">
    <div class="methodology-header">
      <div>
        <h4 style="margin: 0;">
          {{ props.scope === 'app' ? t('methodology.appTitle') : t('methodology.projTitle') }}
        </h4>
        <p class="muted-text" style="margin: 4px 0 0;">
          {{ props.scope === 'app' ? t('methodology.appDesc') : t('methodology.projDesc') }}
        </p>
      </div>
      <div class="methodology-header-actions">
        <button type="button" class="btn-secondary btn-xs" @click="installFromFolder">
          {{ t('methodology.installBtn') }}
        </button>
        <button type="button" class="btn-primary btn-xs" @click="openNewEditor">
          {{ props.scope === 'app' ? t('methodology.addBtn') : t('methodology.addProjBtn') }}
        </button>
      </div>
    </div>

    <div v-if="editorOpen" class="methodology-editor">
      <div class="editor-row">
        <input v-model="form.name" :placeholder="t('methodology.slugPlaceholder')" class="input-light" />
        <input v-model="form.title" :placeholder="t('methodology.titlePlaceholder')" class="input-light" />
      </div>
      <input v-model="form.description" :placeholder="t('methodology.descPlaceholder')" class="input-light" />
      <input v-model="form.tagsCsv" :placeholder="t('methodology.tagsPlaceholder')" class="input-light" />
      <textarea v-model="form.body" rows="6" :placeholder="t('methodology.bodyPlaceholder')" class="input-light mono-area" />
      <div class="editor-actions">
        <button type="button" class="btn-ghost-dark btn-xs" @click="editorOpen = false">
          {{ t('methodology.cancelBtn') }}
        </button>
        <button type="button" class="btn-primary btn-xs" @click="submitMethodologyForm">
          {{ props.scope === 'app' ? t('methodology.saveAppBtn') : t('methodology.saveProjBtn') }}
        </button>
      </div>
    </div>

    <div class="methodology-list">
      <div
        v-for="m in displayedMethodologies"
        :key="`${m.scope}-${m.id}`"
        class="methodology-card"
        :data-methodology-id="m.id"
      >
        <div class="methodology-card-top">
          <div class="methodology-card-info">
            <div class="methodology-badges">
              <strong>{{ m.title }}</strong>
              <span class="pill pill-muted">
                {{
                  m.isBuiltin
                    ? t('methodology.badgeBuiltin')
                    : m.scope === 'project'
                      ? m.overridesApp
                        ? t('methodology.badgeOverride')
                        : t('methodology.badgeProject')
                      : t('methodology.badgeApp')
                }}
              </span>
              <span
                v-if="props.scope === 'project' && m.scope !== 'project'"
                class="pill pill-info"
              >
                {{ t('methodology.badgeInherited') }}
              </span>
              <span class="pill pill-muted">{{ t('methodology.filesCount', { count: m.files.length }) }}</span>
              <span class="pill pill-muted">{{ t('methodology.linksCount', { count: m.links.length }) }}</span>
              <span v-if="brokenLinkCount(m) > 0" class="pill pill-danger">
                {{ t('methodology.brokenLinks', { count: brokenLinkCount(m) }) }}
              </span>
            </div>
            <div class="muted-text" style="font-size: 11px;">{{ m.description }}</div>
            <div v-if="m.tags.length > 0" class="methodology-tags">
              <span v-for="tag in m.tags" :key="tag" class="tag-chip">#{{ tag }}</span>
            </div>
          </div>

          <div class="methodology-card-controls">
            <select
              v-if="props.scope === 'app'"
              :value="(store.appEnabledMethodologies[m.id] ?? true) ? 'allow' : 'disallow'"
              class="select-light"
              @change="savePolicy(m.id, ($event.target as HTMLSelectElement).value)"
            >
              <option value="allow">Allowed</option>
              <option value="disallow">Disallowed</option>
            </select>
            <select
              v-else
              :value="
                store.currentProject?.settingsOverride.enabledMethodologies?.[m.id] === undefined
                  ? ''
                  : store.currentProject.settingsOverride.enabledMethodologies[m.id]
                    ? 'allow'
                    : 'disallow'
              "
              class="select-light"
              @change="savePolicy(m.id, ($event.target as HTMLSelectElement).value)"
            >
              <option value="">
                Inherit ({{ (store.appEnabledMethodologies[m.id] ?? true) ? 'Allowed' : 'Disallowed' }})
              </option>
              <option value="allow">Override: Allow</option>
              <option value="disallow">Override: Disallow</option>
            </select>

            <button type="button" class="btn-secondary btn-xs" @click="toggleBrowse(m)">
              {{ expandedId === m.id ? t('methodology.hideFilesBtn') : t('methodology.browseBtn') }}
            </button>
            <button
              v-if="props.scope === 'project' && m.scope !== 'project'"
              type="button"
              class="btn-secondary btn-xs"
              @click="customizeForProject(m)"
            >
              {{ t('methodology.customizeBtn') }}
            </button>
            <button
              v-if="canEditContent(m)"
              type="button"
              class="btn-secondary btn-xs"
              @click="openEditEditor(m)"
            >
              {{ t('methodology.editBtn') }}
            </button>
            <button
              v-if="canEditContent(m)"
              type="button"
              class="btn-ghost-dark btn-xs"
              @click="store.removeMethodology(props.scope, m.id)"
            >
              {{ m.overridesApp ? t('methodology.restoreInheritBtn') : t('methodology.removeBtn') }}
            </button>
          </div>
        </div>

        <div v-if="expandedId === m.id" class="methodology-browser">
          <div class="browser-grid">
            <div class="browser-sidebar">
              <div class="browser-subhead">
                <strong>{{ t('methodology.filesTitle') }}</strong>
                <button
                  v-if="canEditContent(m)"
                  type="button"
                  class="btn-xs"
                  @click="addFileOpen = !addFileOpen"
                >
                  {{ t('methodology.addFileBtn') }}
                </button>
              </div>
              <div class="file-list">
                <div
                  v-for="f in m.files"
                  :key="f.relPath"
                  :class="['file-row', { active: activeFilePath === f.relPath }]"
                  @click="openFile(m.id, f.relPath)"
                >
                  <span class="file-path">{{ f.relPath }}</span>
                  <span class="file-kind">{{ f.kind === 'entry' ? 'MD' : f.kind === 'example-doc' ? 'DOC' : 'FILE' }}</span>
                  <button
                    v-if="canEditContent(m) && f.relPath !== 'METHODOLOGY.md'"
                    type="button"
                    class="chip-del"
                    @click.stop="deleteLinkedFile(m, f.relPath)"
                  >
                    ×
                  </button>
                </div>
              </div>

              <div class="browser-subhead" style="margin-top: 10px;">
                <strong>{{ t('methodology.linkGraphTitle') }}</strong>
              </div>
              <div v-if="m.links.length === 0" class="muted-text" style="font-size: 11px;">
                {{ t('methodology.noLinks') }}
              </div>
              <div v-else class="link-graph-list">
                <button
                  v-for="(edge, idx) in m.links"
                  :key="idx"
                  type="button"
                  :class="['link-edge-btn', { broken: !edge.exists }]"
                  :disabled="!edge.exists"
                  @click="openFile(m.id, edge.toPath)"
                >
                  <span>{{ edge.fromPath }}</span>
                  <span>→</span>
                  <strong>{{ edge.toPath }}</strong>
                  <span v-if="!edge.exists">(broken)</span>
                </button>
              </div>
            </div>

            <div class="browser-viewer">
              <div v-if="addFileOpen && canEditContent(m)" class="add-file-form">
                <input v-model="fileForm.relPath" :placeholder="t('methodology.filePathPlaceholder')" class="input-light" />
                <textarea v-model="fileForm.content" rows="5" :placeholder="t('methodology.fileContentPlaceholder')" class="input-light mono-area" />
                <label class="insert-link-check">
                  <input v-model="fileForm.insertLink" type="checkbox" />
                  <span>{{ t('methodology.insertLinkLabel') }}</span>
                </label>
                <div class="editor-actions">
                  <button type="button" class="btn-ghost-dark btn-xs" @click="addFileOpen = false">
                    {{ t('methodology.cancelBtn') }}
                  </button>
                  <button type="button" class="btn-primary btn-xs" @click="submitLinkedFile(m)">
                    {{ t('methodology.saveFileBtn') }}
                  </button>
                </div>
              </div>

              <template v-else>
                <div class="viewer-header">
                  <code>{{ activeFilePath }}</code>
                  <div class="outbound-links">
                    <button
                      v-if="isMarkdownFile"
                      type="button"
                      class="btn-xs"
                      @click="viewRawFile = !viewRawFile"
                    >
                      {{ viewRawFile ? 'Rendered' : 'Raw' }}
                    </button>
                    <button
                      v-for="(ol, i) in activeFileOutbound"
                      :key="i"
                      type="button"
                      class="btn-xs"
                      :disabled="!ol.exists"
                      @click="openFile(m.id, ol.targetPath)"
                    >
                      ↗ {{ ol.label }}
                    </button>
                  </div>
                </div>
                <div v-if="!fileLoading && isMarkdownFile && !viewRawFile" class="viewer-md">
                  <MarkdownContent :content="activeFileContent" compact />
                </div>
                <pre v-else-if="!fileLoading" class="viewer-pre">{{ activeFileContent }}</pre>
              </template>
            </div>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.methodology-section { display: flex; flex-direction: column; gap: 12px; }
.methodology-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
.methodology-header-actions { display: flex; gap: 6px; flex-shrink: 0; }
.methodology-editor { display: flex; flex-direction: column; gap: 8px; padding: 12px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-alt); }
.editor-row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
.mono-area { font-family: 'Geist Mono', monospace; font-size: 12px; }
.editor-actions { display: flex; justify-content: flex-end; gap: 6px; }
.methodology-list { display: flex; flex-direction: column; gap: 10px; }
.methodology-card { border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; background: var(--paper); display: flex; flex-direction: column; gap: 10px; }
.methodology-card-top { display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; flex-wrap: wrap; }
.methodology-card-info { flex: 1; min-width: 240px; display: flex; flex-direction: column; gap: 4px; }
.methodology-badges { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.methodology-tags { display: flex; gap: 4px; flex-wrap: wrap; }
.tag-chip { font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--surface-alt); border: 1px solid var(--border); color: var(--ink-muted); }
.methodology-card-controls { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.methodology-browser { border-top: 1px solid var(--border); padding-top: 10px; }
.browser-grid { display: grid; grid-template-columns: 270px 1fr; gap: 10px; }
.browser-sidebar { display: flex; flex-direction: column; gap: 6px; border-right: 1px solid var(--border); padding-right: 10px; }
.browser-subhead { display: flex; justify-content: space-between; align-items: center; font-size: 11px; color: var(--ink-muted); }
.file-list { display: flex; flex-direction: column; gap: 4px; }
.file-row { display: flex; align-items: center; gap: 6px; padding: 5px 7px; border-radius: 6px; cursor: pointer; font-size: 11px; background: var(--surface); border: 1px solid transparent; }
.file-row:hover { border-color: var(--border); }
.file-row.active { border-color: var(--accent); background: var(--accent-soft); }
.file-path { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.file-kind { font-size: 9px; font-weight: 700; color: var(--ink-subtle); }
.chip-del { border: none; background: transparent; color: var(--ink-subtle); cursor: pointer; padding: 0 2px; }
.link-graph-list { display: flex; flex-direction: column; gap: 4px; }
.link-edge-btn { display: flex; flex-wrap: wrap; gap: 4px; font-size: 10px; text-align: left; padding: 4px 6px; border-radius: 6px; border: 1px solid var(--border); background: var(--surface); color: var(--ink); cursor: pointer; }
.link-edge-btn.broken { color: #b91c1c; border-color: #f87171; cursor: not-allowed; }
.browser-viewer { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.viewer-header { display: flex; justify-content: space-between; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 11px; }
.outbound-links { display: flex; gap: 4px; flex-wrap: wrap; }
.viewer-pre { margin: 0; padding: 10px; border-radius: 8px; background: #141513; color: #eef2ec; font-size: 11.5px; line-height: 1.5; max-height: 300px; overflow: auto; white-space: pre-wrap; }
.viewer-md { padding: 12px; border-radius: 8px; background: var(--surface); border: 1px solid var(--border); max-height: 340px; overflow: auto; }
.add-file-form { display: flex; flex-direction: column; gap: 8px; }
.insert-link-check { display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--ink-muted); }
</style>
