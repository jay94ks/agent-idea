<script setup lang="ts">
import { useRuntimeStore } from '../stores/runtime';

const store = useRuntimeStore();
</script>

<template>
  <div class="workspace-pane" style="overflow-y: auto;">
    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px;">
      <h3 style="margin: 0;">Capabilities Catalog (MCP & Skills)</h3>
      <button class="btn-secondary btn-xs" @click="store.refreshCapabilities()">Refresh</button>
    </div>
    <p class="muted-text">
      Catalog visibility never grants invocation authority. Calls require role & ToolGateway approval.
    </p>
    <div v-if="store.sandboxCapabilities" class="inspect-card" style="padding: 10px; margin-top: 8px; border-color: var(--accent);">
      <div style="display: flex; justify-content: space-between; align-items: center;">
        <strong>System Sandbox Backend: <code>{{ store.sandboxCapabilities.backend }}</code></strong>
        <span class="pill pill-live">{{ store.sandboxCapabilities.platform }}</span>
      </div>
      <div class="muted-text" style="margin-top: 4px;">
        Network isolation: <code>{{ store.sandboxCapabilities.networkIsolationSupported ? 'active' : 'off' }}</code> ·
        FS isolation: <code>{{ store.sandboxCapabilities.filesystemIsolationSupported ? 'active' : 'env+cwd' }}</code> ·
        Resource limits: <code>{{ store.sandboxCapabilities.resourceLimitsSupported ? 'active' : 'timeout/buffer' }}</code>
      </div>
    </div>
    <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 10px;">
      <div v-for="cap in store.capabilitiesList" :key="cap.id" class="inspect-card" style="padding: 10px;">
        <div style="display: flex; justify-content: space-between; align-items: center;">
          <strong>{{ cap.name }} <code>({{ cap.id }})</code></strong>
          <div style="display: flex; gap: 6px;">
            <span class="pill pill-info">{{ cap.kind }}</span>
            <span :class="['pill', cap.availability === 'available' ? 'pill-live' : 'pill-danger']">
              {{ cap.availability }}
            </span>
          </div>
        </div>
        <div class="muted-text" style="margin-top: 4px;">{{ cap.description }}</div>
        <div class="muted-text" style="margin-top: 4px;">effects: <code>{{ cap.effects }}</code> · rev: <code>{{ cap.revision }}</code></div>
      </div>
      <div v-if="store.capabilitiesList.length === 0" class="empty-hint">No capabilities discovered yet.</div>
    </div>
  </div>
</template>

<style scoped>
.workspace-pane { flex: 1; display: flex; flex-direction: column; padding: 16px; min-width: 0; }
.inspect-card { border: 1px solid var(--border); border-radius: 8px; font-size: 12px; background: var(--surface); }
</style>
