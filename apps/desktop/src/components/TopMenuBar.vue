<script setup lang="ts">
import { useRuntimeStore } from '../stores/runtime';

const store = useRuntimeStore();
</script>

<template>
  <header class="orch-menubar">
    <div class="menu-group">
      <button class="menu-btn" @click="store.openProjectDialogVisible = true">File: Open Project...</button>
      <button class="menu-btn" @click="store.projectSettingsVisible = false; store.globalSettingsVisible = true">
        Settings (App-Wide)
      </button>
      <button
        v-if="store.currentProject"
        class="menu-btn"
        @click="store.globalSettingsVisible = false; store.projectSettingsVisible = true"
      >
        Project Settings
      </button>
      <button
        v-if="store.currentProject"
        class="menu-btn"
        @click="store.openMdiTab('capabilities', 'Capabilities'); store.refreshCapabilities()"
      >
        Capabilities
      </button>
      <button class="menu-btn" @click="store.setDarkMode(!store.darkMode)">
        {{ store.darkMode ? '☀ Light' : '🌙 Dark' }}
      </button>
    </div>
    <div class="menu-group">
      <span :class="['pill', store.apiKeyConfigured ? 'pill-live' : 'pill-muted']">
        {{ store.providerMode }}
      </span>
    </div>
  </header>

  <header v-if="store.currentProject" class="orch-header">
    <div class="header-left">
      <h2 class="header-title">{{ store.currentProject.name }}</h2>
      <span class="pill pill-muted" :title="store.currentProject.folderPath">
        📁 {{ store.currentProject.folderPath }}
      </span>
      <span :class="['pill', store.currentProject.executionMode === 'TRUSTED_HOST_EXECUTION' ? 'pill-danger' : 'pill-muted']">
        {{ store.currentProject.executionMode }}
      </span>
    </div>
    <div class="header-actions">
      <button class="tab-btn" @click="store.openMdiTab('chat', 'Chat')">+ Chat</button>
      <button class="tab-btn" @click="store.openMdiTab('watch', '능동 관찰')">+ 능동 관찰</button>
      <button class="tab-btn" @click="store.openMdiTab('pipeline', 'Pipeline')">+ Pipeline</button>
      <button class="tab-btn" @click="store.openMdiTab('observer', 'Session Observer')">+ Observer</button>
      <button class="tab-btn" @click="store.openMdiTab('capabilities', 'Capabilities'); store.refreshCapabilities()">+ Capabilities</button>
      <button class="tab-btn" @click="store.globalSettingsVisible = false; store.projectSettingsVisible = true">Settings</button>
      <button class="tab-btn" @click="store.setInspectorOpen(!store.inspectorOpen)">
        {{ store.inspectorOpen ? 'Hide Inspector' : 'Inspector' }}
      </button>
      <button v-if="store.currentProject.stopped" @click="store.triggerResume()" class="btn-primary btn-sm">
        RESUME
      </button>
      <button @click="store.triggerDirectStop()" class="btn-stop">
        {{ store.currentProject.stopped ? `STOPPED (e${store.currentProject.safetyEpoch})` : 'STOP' }}
      </button>
    </div>
  </header>
</template>

<style scoped>
.orch-menubar { background: var(--paper); backdrop-filter: blur(8px); border-bottom: 1px solid var(--border); padding: 6px 14px; display: flex; justify-content: space-between; align-items: center; }
.menu-group { display: flex; gap: 6px; align-items: center; }
.menu-btn { background: transparent; border: 1px solid transparent; border-radius: 6px; padding: 4px 9px; font-size: 12px; font-weight: 500; cursor: pointer; color: var(--ink-muted); }
.menu-btn:hover { background: var(--accent-soft); color: var(--accent); }
.orch-header { background: var(--surface); border-bottom: 1px solid var(--border); padding: 10px 16px; display: flex; justify-content: space-between; align-items: center; gap: 12px; }
.header-left { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.header-title { margin: 0; font-size: 16px; font-weight: 700; color: var(--ink); }
.header-actions { display: flex; gap: 6px; align-items: center; }
.tab-btn { background: var(--surface-alt); color: var(--ink-muted); border: 1px solid var(--border); border-radius: 6px; padding: 5px 10px; font-size: 12px; font-weight: 500; cursor: pointer; }
.tab-btn:hover { border-color: var(--border-strong); color: var(--ink); }
</style>
