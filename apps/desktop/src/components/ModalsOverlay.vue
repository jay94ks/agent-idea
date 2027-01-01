<script setup lang="ts">
import { ref } from 'vue';
import { useRuntimeStore } from '../stores/runtime';
import SettingsPane from './SettingsPane.vue';

const store = useRuntimeStore();
const newProjectName = ref('');
const newProjectFolder = ref('');

async function browseNewProjectFolder() {
  const picked = await store.pickFolder();
  if (picked) newProjectFolder.value = picked;
}

async function handleOpenProject() {
  await store.openProjectFolder(newProjectName.value, newProjectFolder.value);
  if (!store.projectError) {
    newProjectName.value = '';
    newProjectFolder.value = '';
    store.openProjectDialogVisible = false;
  }
}

async function confirmTrustedHost() {
  await store.setProjectExecutionMode('TRUSTED_HOST_EXECUTION');
  store.trustedHostConfirmVisible = false;
}
</script>

<template>
  <!-- Modal Dialog: Open / Start Project -->
  <div v-if="store.openProjectDialogVisible" class="modal-backdrop" @click.self="store.openProjectDialogVisible = false">
    <div class="modal-card">
      <h3 style="margin-top: 0;">Open / Start Project</h3>
      <p class="muted-text">
        Empty folders initialize a new project. Non-empty folders are inspected read-only by Front Desk for automatic baseline import.
      </p>
      <form @submit.prevent="handleOpenProject" class="modal-form">
        <label>
          Project Name (optional):
          <input v-model="newProjectName" type="text" placeholder="Auto-derived from folder name" class="input-light" style="width: 100%; margin-top: 4px;" />
        </label>
        <label>
          Project Folder (required):
          <div class="input-row" style="margin-top: 4px;">
            <input v-model="newProjectFolder" type="text" placeholder="/path/to/folder" class="input-light" style="flex: 1;" />
            <button type="button" class="btn-secondary btn-sm" @click="browseNewProjectFolder">Browse...</button>
          </div>
        </label>
        <div v-if="store.projectError" class="error-banner">{{ store.projectError }}</div>
        <div class="input-row" style="justify-content: flex-end; margin-top: 8px;">
          <button type="button" class="btn-ghost-dark btn-sm" @click="store.openProjectDialogVisible = false">Cancel</button>
          <button type="submit" class="btn-primary btn-sm">Start / Open Project</button>
        </div>
      </form>
    </div>
  </div>

  <!-- Modal Dialog: TRUSTED_HOST_EXECUTION Opt-In Confirmation -->
  <div v-if="store.trustedHostConfirmVisible" class="modal-backdrop" @click.self="store.trustedHostConfirmVisible = false">
    <div class="modal-card">
      <h3 style="margin-top: 0; color: var(--danger);">Enable TRUSTED_HOST_EXECUTION?</h3>
      <p style="font-size: 13px; line-height: 1.5;">
        Approved build/test commands and local MCP tools for <strong>{{ store.currentProject?.name }}</strong> will execute under your host OS user identity.
        Even an ordinary build may read or modify user data, Git refs, credentials, or contact networks outside runtime mediation.
      </p>
      <div class="input-row" style="justify-content: flex-end; margin-top: 12px;">
        <button type="button" class="btn-ghost-dark btn-sm" @click="store.trustedHostConfirmVisible = false">Keep RESTRICTED</button>
        <button type="button" class="btn-stop" @click="confirmTrustedHost">Enable TRUSTED_HOST_EXECUTION</button>
      </div>
    </div>
  </div>

  <!-- Modal Dialog: Application-Wide / Project-Wide Settings -->
  <div
    v-if="store.globalSettingsVisible || store.projectSettingsVisible"
    class="modal-backdrop"
    @click.self="store.globalSettingsVisible = false; store.projectSettingsVisible = false"
  >
    <div class="settings-modal-card">
      <div class="settings-modal-header">
        <div style="display: flex; gap: 6px; align-items: center;">
          <button
            type="button"
            :class="['scope-pill', { active: store.globalSettingsVisible }]"
            @click="store.globalSettingsVisible = true; store.projectSettingsVisible = false"
          >
            Application-Wide Settings
          </button>
          <button
            v-if="store.currentProject"
            type="button"
            :class="['scope-pill', { active: store.projectSettingsVisible && !store.globalSettingsVisible }]"
            @click="store.globalSettingsVisible = false; store.projectSettingsVisible = true"
          >
            Project Settings — {{ store.currentProject.name }}
          </button>
        </div>
        <button
          type="button"
          class="btn-ghost-dark btn-xs"
          @click="store.globalSettingsVisible = false; store.projectSettingsVisible = false"
        >
          ✕ Close
        </button>
      </div>
      <div class="settings-modal-body">
        <SettingsPane :scope="store.globalSettingsVisible ? 'app' : 'project'" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.modal-backdrop { position: fixed; inset: 0; background: rgba(20, 21, 19, 0.55); backdrop-filter: blur(4px); display: flex; align-items: center; justify-content: center; z-index: 100; }
.modal-card { background: var(--surface); color: var(--ink); border: 1px solid var(--border); border-radius: 14px; padding: 22px; width: 460px; max-width: 92vw; box-shadow: 0 16px 36px -8px rgba(20, 21, 19, 0.25); }
.modal-form { display: flex; flex-direction: column; gap: 10px; }
.settings-modal-card { background: var(--paper); color: var(--ink); border: 1px solid var(--border); border-radius: 16px; width: 880px; max-width: 94vw; height: 84vh; display: flex; flex-direction: column; overflow: hidden; box-shadow: 0 24px 48px -12px rgba(20, 21, 19, 0.35); }
.settings-modal-header { display: flex; justify-content: space-between; align-items: center; padding: 12px 18px; background: var(--surface); border-bottom: 1px solid var(--border); }
.settings-modal-body { flex: 1; min-height: 0; display: flex; overflow: hidden; }
.scope-pill { border: 1px solid var(--border); background: var(--surface-alt); color: var(--ink-muted); padding: 6px 12px; border-radius: 8px; font-size: 12px; font-weight: 600; cursor: pointer; }
.scope-pill.active { background: var(--accent-soft); color: var(--accent); border-color: var(--accent); }
</style>
