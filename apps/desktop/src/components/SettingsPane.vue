<script setup lang="ts">
import { computed, ref } from 'vue';
import { useI18n, type UiLocale } from '../i18n';
import { useRuntimeStore } from '../stores/runtime';
import MethodologiesSettingsSection from './MethodologiesSettingsSection.vue';

defineProps<{ scope: 'app' | 'project' }>();
const store = useRuntimeStore();
const { t } = useI18n();
const apiKeyInput = ref('');
const settingsSavedNotice = ref('');
const skillEditorOpen = ref(false);
const skillForm = ref({ name: '', description: '', instructionsBody: '' });

type SettingsSection = 'general' | 'models' | 'sandbox' | 'emulator' | 'features' | 'skills' | 'methodologies';
const activeSection = ref<SettingsSection>('general');

const sections = computed<Array<{ id: SettingsSection; label: string; icon: string }>>(() => [
  { id: 'general', label: t('settings.navGeneral'), icon: '⚙' },
  { id: 'models', label: t('settings.navModels'), icon: '◈' },
  { id: 'sandbox', label: t('settings.navSandbox'), icon: '▣' },
  { id: 'emulator', label: t('settings.navEmulator'), icon: '▤' },
  { id: 'features', label: t('settings.navFeatures'), icon: '✦' },
  { id: 'skills', label: t('settings.navSkills'), icon: '☰' },
  { id: 'methodologies', label: t('settings.navMethodologies'), icon: '❖' },
]);

const emulatorImageFormOpen = ref(false);
const emulatorImageForm = ref<{
  name: string;
  arch: 'x86_64' | 'aarch64' | 'riscv64' | 'arm';
  kind: 'kernel' | 'bios-firmware' | 'disk-image' | 'initrd';
  path: string;
}>({
  name: '',
  arch: 'x86_64',
  kind: 'kernel',
  path: '',
});

async function browseEmulatorImageFile() {
  const picked = await store.pickFile();
  if (picked) emulatorImageForm.value.path = picked;
}

async function submitEmulatorImage(scope: 'app' | 'project') {
  if (!emulatorImageForm.value.name.trim() || !emulatorImageForm.value.path.trim()) return;
  await store.addEmulatorImage({ scope, ...emulatorImageForm.value });
  emulatorImageForm.value = { name: '', arch: 'x86_64', kind: 'kernel', path: '' };
  emulatorImageFormOpen.value = false;
  flashSaved(t('settings.savedEmulatorImage', { scope }));
}

const effectiveAppSandboxBackend = computed(() =>
  store.appSandboxConfig.backend === 'auto'
    ? (store.sandboxCapabilities?.backend ?? 'sanitized-env')
    : store.appSandboxConfig.backend,
);

const effectiveProjSandboxBackend = computed(() => {
  const b = store.currentProject?.settingsOverride.sandboxConfig?.backend ?? store.appSandboxConfig.backend;
  return b === 'auto' ? (store.sandboxCapabilities?.backend ?? 'sanitized-env') : b;
});

function hasField(backend: string, field: 'dockerImage' | 'memory' | 'cpu' | 'network' | 'wsl' | 'sandboxie' | 'hyperv' | 'qemu'): boolean {
  switch (field) {
    case 'dockerImage':
      return backend === 'docker' || backend === 'containerd';
    case 'memory':
      return ['docker', 'containerd', 'linux-bwrap', 'linux-unshare', 'windows-hypervisor', 'qemu', 'prlimit-sanitized-env'].includes(backend);
    case 'cpu':
      return ['docker', 'containerd', 'linux-bwrap', 'linux-unshare', 'prlimit-sanitized-env'].includes(backend);
    case 'network':
      return backend !== 'prlimit-sanitized-env' && backend !== 'sanitized-env';
    case 'wsl':
      return backend === 'wsl-chroot';
    case 'sandboxie':
      return backend === 'sandboxie-plus';
    case 'hyperv':
      return backend === 'windows-hypervisor';
    case 'qemu':
      return backend === 'qemu';
  }
}

function flashSaved(msg: string) {
  settingsSavedNotice.value = msg;
  setTimeout(() => {
    if (settingsSavedNotice.value === msg) settingsSavedNotice.value = '';
  }, 2500);
}

function openNewSkillEditor() {
  skillForm.value = { name: '', description: '', instructionsBody: '' };
  skillEditorOpen.value = true;
}

function openEditSkillEditor(sk: { name: string; description: string; instructionsBody: string }) {
  skillForm.value = { name: sk.name, description: sk.description, instructionsBody: sk.instructionsBody };
  skillEditorOpen.value = true;
}

async function submitSkillForm(scope: 'app' | 'project') {
  if (!skillForm.value.name.trim() || !skillForm.value.description.trim()) return;
  await store.upsertSkill({ scope, ...skillForm.value });
  skillEditorOpen.value = false;
  flashSaved(t('settings.savedSkill', { name: skillForm.value.name, scope }));
}

async function installSkillFolder(scope: 'app' | 'project') {
  const picked = await store.pickFolder();
  if (!picked) return;
  await store.installSkillFromFolder(scope, picked);
  flashSaved(t('settings.savedSkillInstalled', { scope }));
}

function onExecutionModeSelect(mode: string) {
  if (mode === 'TRUSTED_HOST_EXECUTION') {
    store.trustedHostConfirmVisible = true;
  } else {
    void store.setProjectExecutionMode('RESTRICTED').then(() => flashSaved(t('settings.savedProjExecMode')));
  }
}

async function saveApiKey() {
  const raw = apiKeyInput.value;
  apiKeyInput.value = '';
  await store.saveOpenAiKey(raw, store.selectedModel);
}
</script>

<template>
  <div class="settings-layout">
    <nav class="settings-nav">
      <div class="settings-nav-caption">
        {{ scope === 'app' ? t('settings.globalDefaults') : t('settings.projectOverrides') }}
      </div>
      <button
        v-for="sec in sections"
        :key="sec.id"
        type="button"
        :class="['settings-nav-item', { active: activeSection === sec.id }]"
        @click="activeSection = sec.id"
      >
        <span class="nav-icon">{{ sec.icon }}</span>
        <span>{{ sec.label }}</span>
      </button>
      <div v-if="settingsSavedNotice" class="nav-saved-toast">{{ settingsSavedNotice }}</div>
    </nav>

    <div class="settings-content">
      <!-- APPLICATION-WIDE SETTINGS -->
      <template v-if="scope === 'app'">
        <div v-if="activeSection === 'general'">
          <section class="settings-card">
            <h4>{{ t('settings.languageTitle') }}</h4>
            <p class="muted-text" style="margin-bottom: 8px;">
              {{ t('settings.languageDesc') }}
            </p>
            <select
              :value="store.locale"
              @change="store.setLocale(($event.target as HTMLSelectElement).value as UiLocale).then(() => flashSaved(t('settings.languageSaved')))"
              class="select-light"
              style="width: 260px;"
            >
              <option value="en">{{ t('settings.languageEn') }}</option>
              <option value="ko">{{ t('settings.languageKo') }}</option>
            </select>
          </section>

          <section class="settings-card">
            <h4>{{ t('settings.pipelineLangTitle') }}</h4>
            <p class="muted-text" style="margin-bottom: 8px;">
              {{ t('settings.pipelineLangDesc') }}
            </p>
            <label style="display: flex; align-items: center; gap: 8px; margin-bottom: 10px; font-size: 13px;">
              <input
                type="checkbox"
                :checked="store.appThinkInEnglish"
                @change="store.setAppLanguagePolicy({ thinkInEnglish: ($event.target as HTMLInputElement).checked }).then(() => flashSaved(t('settings.savedLangPolicy')))"
              />
              <span>{{ t('settings.thinkInEnglishLabel') }}</span>
            </label>
            <label style="font-size: 12px;">
              {{ t('settings.reportLangLabel') }}
              <select
                :value="store.appReportLanguage"
                @change="store.setAppLanguagePolicy({ reportLanguage: ($event.target as HTMLSelectElement).value as any }).then(() => flashSaved(t('settings.savedLangPolicy')))"
                class="select-light"
                style="margin-left: 8px; width: 240px;"
              >
                <option value="auto">{{ t('settings.reportLangAuto') }}</option>
                <option value="en">English (en)</option>
                <option value="ko">한국어 (ko)</option>
                <option value="ja">日本語 (ja)</option>
                <option value="zh">中文 (zh)</option>
              </select>
            </label>
          </section>

          <section class="settings-card">
            <h4>{{ t('settings.openAiTitle') }}</h4>
            <form @submit.prevent="saveApiKey" class="settings-form">
              <label>
                {{ t('settings.appDefaultModel') }} ({{ store.catalogFromLiveApi ? 'Live OpenAI API' : 'Fallback' }}):
                <div class="input-row" style="margin-top: 4px;">
                  <select
                    :value="store.selectedModel"
                    @change="store.setAppDefaultModel(($event.target as HTMLSelectElement).value).then(() => flashSaved(t('settings.savedDefaultModel')))"
                    class="select-light"
                    style="flex: 1;"
                  >
                    <option v-for="m in store.modelCatalog" :key="m.id" :value="m.id">
                      {{ m.id }} [{{ m.tierHint }}{{ m.contextWindowTokens ? ` · ${Math.round(m.contextWindowTokens / 1000)}k` : '' }} · {{ m.modalities.join('/') }}]
                    </option>
                  </select>
                  <button type="button" class="btn-secondary btn-xs" @click="store.refreshModelCatalog(true)">{{ t('settings.refreshCatalog') }}</button>
                </div>
              </label>
              <label>
                OPENAI_API_KEY:
                <input v-model="apiKeyInput" type="password" autocomplete="off" placeholder="sk-..." class="input-light" style="width: 100%; margin-top: 4px;" />
              </label>
              <div class="input-row">
                <button type="submit" class="btn-primary btn-sm">{{ t('settings.saveKey') }}</button>
                <button type="button" class="btn-secondary btn-sm" :disabled="!store.apiKeyConfigured" @click="store.testOpenAiConnection()">
                  {{ t('settings.testConnection') }}
                </button>
                <button type="button" class="btn-ghost-dark btn-sm" :disabled="!store.apiKeyConfigured" @click="store.clearOpenAiKey()">
                  {{ t('settings.clearKey') }}
                </button>
              </div>
            </form>
            <p v-if="store.connectionMessage" class="status-ok">{{ store.connectionMessage }}</p>
          </section>

          <section class="settings-card">
            <h4>{{ t('settings.appExecModeTitle') }}</h4>
            <select
              :value="store.appExecutionMode"
              @change="store.setAppExecutionMode(($event.target as HTMLSelectElement).value as 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION').then(() => flashSaved(t('settings.savedDefaultExecMode')))"
              class="select-light"
              style="width: 100%;"
            >
              <option value="RESTRICTED">RESTRICTED (Default)</option>
              <option value="TRUSTED_HOST_EXECUTION">TRUSTED_HOST_EXECUTION</option>
            </select>
          </section>

          <section class="settings-card">
            <h4>{{ t('settings.compactBudgetTitle') }}</h4>
            <p class="muted-text" style="margin-bottom: 8px;">
              {{ t('settings.compactBudgetDesc') }}
            </p>
            <input
              type="number"
              min="4000"
              max="900000"
              step="4000"
              :value="store.appSessionCompactThresholdTokens"
              @change="store.setAppSessionCompactThresholdTokens(Number(($event.target as HTMLInputElement).value)).then(() => flashSaved(t('settings.savedCompactBudget')))"
              class="input-light"
              style="width: 220px;"
            />
            <span class="muted-text" style="margin-left: 8px; font-size: 12px;">tokens</span>
          </section>
        </div>

        <section v-else-if="activeSection === 'models'" class="settings-card">
          <h4>{{ t('settings.appRoleModelsTitle') }}</h4>
          <p class="muted-text" style="margin-bottom: 10px;">
            {{ t('settings.appRoleModelsDesc') }}
          </p>
          <div class="role-grid">
            <template v-for="role in ['conversation', 'coordinator', 'executor', 'reviewer', 'reporter']" :key="role">
              <strong style="text-transform: capitalize;">{{ role }}</strong>
              <select
                :value="store.roleModels[role]"
                @change="store.setRoleModel(role, ($event.target as HTMLSelectElement).value).then(() => flashSaved(t('settings.savedRoleModel', { role })))"
                class="select-light"
              >
                <option value="">{{ t('settings.coordinatorAuto') }}</option>
                <option v-for="m in store.modelCatalog" :key="m.id" :value="m.id">
                  {{ m.id }} ({{ m.tierHint }}{{ m.contextWindowTokens ? ` · ${Math.round(m.contextWindowTokens / 1000)}k` : '' }})
                </option>
              </select>
            </template>
          </div>
          <div style="margin-top: 12px;">
            <h5 style="margin: 0 0 6px 0; font-size: 12px;">{{ t('settings.modelGuideTitle') }}</h5>
            <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px;">
              <div
                v-for="m in store.modelCatalog.filter((x) => x.strengths && x.strengths.length > 0).slice(0, 6)"
                :key="m.id"
                style="border: 1px solid var(--border); border-radius: 8px; padding: 8px; font-size: 11px; background: var(--surface-alt);"
              >
                <div style="display: flex; justify-content: space-between; align-items: center; gap: 6px;">
                  <strong>{{ m.id }}</strong>
                  <span class="pill pill-muted">{{ m.costTier ?? 'med' }} · {{ m.latencyTier ?? 'mod' }}</span>
                </div>
                <div v-if="m.strengths?.length" style="margin-top: 4px; color: var(--ink);">
                  <strong>+</strong> {{ m.strengths[0] }}
                </div>
                <div v-if="m.tradeoffs?.length" class="muted-text" style="margin-top: 2px;">
                  <strong>-</strong> {{ m.tradeoffs[0] }}
                </div>
              </div>
            </div>
          </div>
        </section>

        <section v-else-if="activeSection === 'sandbox'" class="settings-card">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 6px;">
            <h4 style="margin: 0;">Default Per-Project Sandbox Runtime</h4>
            <span class="pill pill-info">Active: {{ effectiveAppSandboxBackend }}</span>
          </div>
          <p class="muted-text" style="margin-bottom: 10px;">
            Sandboxes and virtual environments serve both security and <strong>blast-radius containment</strong> when an agent makes a mistake — isolating accidental writes or broken commands from the host and sibling sessions. Options below adapt dynamically to the selected sandbox backend.
          </p>
          <div class="role-grid">
            <strong>Backend</strong>
            <select
              :value="store.appSandboxConfig.backend"
              @change="store.setAppSandboxConfig({ backend: ($event.target as HTMLSelectElement).value }).then(() => flashSaved('Sandbox runtime saved'))"
              class="select-light"
            >
              <option value="auto">Auto (Strongest Local OS Sandbox: {{ store.sandboxCapabilities?.backend ?? 'detecting' }})</option>
              <option v-for="b in store.sandboxCapabilities?.backends ?? []" :key="b.id" :value="b.id">
                {{ b.label }} [{{ b.available ? 'Available' : 'Not Detected' }}]
              </option>
            </select>

            <template v-if="hasField(effectiveAppSandboxBackend, 'network')">
              <strong>Network Policy</strong>
              <select
                v-if="hasField(effectiveAppSandboxBackend, 'dockerImage')"
                :value="store.appSandboxConfig.networkMode"
                @change="store.setAppSandboxConfig({ networkMode: ($event.target as HTMLSelectElement).value as any, allowNetwork: ($event.target as HTMLSelectElement).value !== 'none' }).then(() => flashSaved('Container network mode saved'))"
                class="select-light"
              >
                <option value="none">None (--network=none · Offline)</option>
                <option value="allowlist">Restricted Allowlist (--network=bridge + Allowlist)</option>
                <option value="bridge">Bridge (--network=bridge · NAT)</option>
                <option value="host">Host (--network=host)</option>
              </select>
              <select
                v-else
                :value="store.appSandboxConfig.allowNetwork ? 'allow' : 'block'"
                @change="store.setAppSandboxConfig({ allowNetwork: ($event.target as HTMLSelectElement).value === 'allow' }).then(() => flashSaved('Sandbox network policy saved'))"
                class="select-light"
              >
                <option value="block">Isolated (Offline / Blocked)</option>
                <option value="allow">Allow Outbound Network</option>
              </select>
            </template>

            <template v-if="hasField(effectiveAppSandboxBackend, 'dockerImage') && store.appSandboxConfig.networkMode !== 'none'">
              <template v-if="store.appSandboxConfig.networkMode === 'allowlist'">
                <strong>Allowed Hosts</strong>
                <input
                  :value="store.appSandboxConfig.allowedHosts"
                  @change="store.setAppSandboxConfig({ allowedHosts: ($event.target as HTMLInputElement).value }).then(() => flashSaved('Allowed hosts saved'))"
                  class="input-light"
                  placeholder="registry.npmjs.org, api.openai.com"
                />
              </template>
              <strong>Custom DNS</strong>
              <input
                :value="store.appSandboxConfig.dnsServers"
                @change="store.setAppSandboxConfig({ dnsServers: ($event.target as HTMLInputElement).value }).then(() => flashSaved('DNS servers saved'))"
                class="input-light"
                placeholder="e.g. 1.1.1.1, 8.8.8.8"
              />
            </template>

            <template v-if="hasField(effectiveAppSandboxBackend, 'dockerImage')">
              <strong>OCI / Docker Image</strong>
              <input
                :value="store.appSandboxConfig.dockerImage"
                @change="store.setAppSandboxConfig({ dockerImage: ($event.target as HTMLInputElement).value || 'node:22-alpine' }).then(() => flashSaved('Docker image saved'))"
                class="input-light"
                placeholder="node:22-alpine"
              />
            </template>

            <template v-if="hasField(effectiveAppSandboxBackend, 'wsl')">
              <strong>WSL Distro</strong>
              <input
                :value="store.appSandboxConfig.wslDistro"
                @change="store.setAppSandboxConfig({ wslDistro: ($event.target as HTMLInputElement).value }).then(() => flashSaved('WSL distro saved'))"
                class="input-light"
                placeholder="(Default distro, e.g. Ubuntu-24.04)"
              />
              <strong>chroot Rootfs Path</strong>
              <input
                :value="store.appSandboxConfig.chrootRootfs"
                @change="store.setAppSandboxConfig({ chrootRootfs: ($event.target as HTMLInputElement).value }).then(() => flashSaved('chroot rootfs saved'))"
                class="input-light"
                placeholder="(Optional custom Linux rootfs path)"
              />
            </template>

            <template v-if="hasField(effectiveAppSandboxBackend, 'sandboxie')">
              <strong>Box Name Prefix</strong>
              <input
                :value="store.appSandboxConfig.sandboxieBoxPrefix"
                @change="store.setAppSandboxConfig({ sandboxieBoxPrefix: ($event.target as HTMLInputElement).value || 'agent_idea_' }).then(() => flashSaved('Sandboxie prefix saved'))"
                class="input-light"
              />
            </template>

            <template v-if="hasField(effectiveAppSandboxBackend, 'hyperv')">
              <strong>vGPU (.wsb)</strong>
              <select
                :value="store.appSandboxConfig.vGpu ? 'enable' : 'disable'"
                @change="store.setAppSandboxConfig({ vGpu: ($event.target as HTMLSelectElement).value === 'enable' }).then(() => flashSaved('vGPU policy saved'))"
                class="select-light"
              >
                <option value="disable">Disable (Default)</option>
                <option value="enable">Enable vGPU</option>
              </select>
            </template>

            <template v-if="hasField(effectiveAppSandboxBackend, 'qemu')">
              <strong>QEMU Target Arch</strong>
              <select
                :value="store.appSandboxConfig.qemuArch"
                @change="store.setAppSandboxConfig({ qemuArch: ($event.target as HTMLSelectElement).value as any }).then(() => flashSaved('QEMU arch saved'))"
                class="select-light"
              >
                <option value="x86_64">x86_64</option>
                <option value="riscv64">riscv64</option>
                <option value="arm">arm</option>
                <option value="aarch64">aarch64</option>
              </select>
              <strong>QEMU Accelerator</strong>
              <select
                :value="store.appSandboxConfig.qemuAccel"
                @change="store.setAppSandboxConfig({ qemuAccel: ($event.target as HTMLSelectElement).value as any }).then(() => flashSaved('QEMU accel saved'))"
                class="select-light"
              >
                <option value="auto">Auto (KVM / HVF / WHPX / TCG)</option>
                <option value="kvm">KVM (Linux)</option>
                <option value="whpx">WHPX (Windows Hyper-V)</option>
                <option value="hvf">HVF (macOS)</option>
                <option value="tcg">TCG (Software Emulation)</option>
              </select>
            </template>

            <template v-if="hasField(effectiveAppSandboxBackend, 'memory')">
              <strong>Memory Limit (MB)</strong>
              <input
                type="number"
                min="128"
                max="16384"
                :value="store.appSandboxConfig.memoryLimitMb"
                @change="store.setAppSandboxConfig({ memoryLimitMb: Number(($event.target as HTMLInputElement).value) || 1024 }).then(() => flashSaved('Memory limit saved'))"
                class="input-light"
              />
            </template>

            <template v-if="hasField(effectiveAppSandboxBackend, 'cpu')">
              <strong>CPU Cores Limit</strong>
              <input
                type="number"
                min="1"
                max="32"
                :value="store.appSandboxConfig.cpuLimit"
                @change="store.setAppSandboxConfig({ cpuLimit: Number(($event.target as HTMLInputElement).value) || 2 }).then(() => flashSaved('CPU limit saved'))"
                class="input-light"
              />
            </template>

            <strong>Timeout (ms)</strong>
            <input
              type="number"
              min="1000"
              max="600000"
              step="1000"
              :value="store.appSandboxConfig.timeoutMs"
              @change="store.setAppSandboxConfig({ timeoutMs: Number(($event.target as HTMLInputElement).value) || 30000 }).then(() => flashSaved('Timeout saved'))"
              class="input-light"
            />

            <strong>Skills Mount</strong>
            <select
              :value="store.appSandboxConfig.readOnlySkillsMount ? 'ro' : 'off'"
              @change="store.setAppSandboxConfig({ readOnlySkillsMount: ($event.target as HTMLSelectElement).value === 'ro' }).then(() => flashSaved('Skills mount saved'))"
              class="select-light"
            >
              <option value="ro">Read-Only Mount (Recommended)</option>
              <option value="off">Do Not Mount Skills in Sandbox</option>
            </select>
          </div>
        </section>

        <section v-else-if="activeSection === 'emulator'">
          <div class="settings-card">
            <h4 style="margin-top: 0;">Host Emulator Capabilities</h4>
            <div style="display: flex; gap: 6px; flex-wrap: wrap;">
              <span :class="['pill', store.emulatorCapabilities?.kvmAvailable ? 'pill-live' : 'pill-muted']">
                KVM: {{ store.emulatorCapabilities?.kvmAvailable ? 'Available' : 'Unavailable' }}
              </span>
              <span
                v-for="a in store.emulatorCapabilities?.architectures ?? []"
                :key="a.arch"
                :class="['pill', a.available ? 'pill-info' : 'pill-muted']"
              >
                {{ a.arch }} ({{ a.available ? a.binary : 'not installed' }})
              </span>
            </div>
          </div>

          <div class="settings-card">
            <h4 style="margin-top: 0;">Default Settings per Target Architecture</h4>
            <div class="feature-list">
              <div v-for="arch in ['x86_64', 'riscv64', 'arm', 'aarch64']" :key="arch" class="feature-row" style="align-items: flex-start;">
                <div style="width: 90px; padding-top: 6px;">
                  <strong>{{ arch }}</strong>
                </div>
                <div class="role-grid" style="flex: 1;">
                  <span>Machine</span>
                  <input
                    :value="store.appEmulatorConfig.profiles[arch]?.defaultMachine ?? 'virt'"
                    @change="store.setAppEmulatorProfile(arch, { defaultMachine: ($event.target as HTMLInputElement).value }).then(() => flashSaved(`${arch} machine saved`))"
                    class="input-light"
                  />
                  <span>Accelerator</span>
                  <select
                    :value="store.appEmulatorConfig.profiles[arch]?.defaultAccel ?? 'auto'"
                    @change="store.setAppEmulatorProfile(arch, { defaultAccel: ($event.target as HTMLSelectElement).value as any }).then(() => flashSaved(`${arch} accel saved`))"
                    class="select-light"
                  >
                    <option value="auto">Auto</option>
                    <option value="kvm">KVM</option>
                    <option value="whpx">WHPX</option>
                    <option value="hvf">HVF</option>
                    <option value="tcg">TCG</option>
                  </select>
                  <span>Memory (MB)</span>
                  <input
                    type="number"
                    min="32"
                    max="4096"
                    :value="store.appEmulatorConfig.profiles[arch]?.defaultMemoryMb ?? 256"
                    @change="store.setAppEmulatorProfile(arch, { defaultMemoryMb: Number(($event.target as HTMLInputElement).value) || 256 }).then(() => flashSaved(`${arch} memory saved`))"
                    class="input-light"
                  />
                  <span>Default Image</span>
                  <select
                    :value="store.appEmulatorConfig.profiles[arch]?.defaultImageId ?? ''"
                    @change="store.setAppEmulatorProfile(arch, { defaultImageId: ($event.target as HTMLSelectElement).value || null }).then(() => flashSaved(`${arch} default image saved`))"
                    class="select-light"
                  >
                    <option value="">(None selected)</option>
                    <option
                      v-for="img in store.appEmulatorConfig.images.filter((i) => i.arch === arch)"
                      :key="img.id"
                      :value="img.id"
                    >
                      {{ img.name }} ({{ img.kind }})
                    </option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div class="settings-card">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
              <h4 style="margin: 0;">Global Emulator Images</h4>
              <button class="btn-primary btn-xs" @click="emulatorImageFormOpen = !emulatorImageFormOpen">+ Add Image</button>
            </div>
            <div v-if="emulatorImageFormOpen" class="skill-editor">
              <input v-model="emulatorImageForm.name" placeholder="Image name (e.g. Alpine x86_64 Kernel)" class="input-light" />
              <div style="display: flex; gap: 6px;">
                <select v-model="emulatorImageForm.arch" class="select-light" style="flex: 1;">
                  <option value="x86_64">x86_64</option>
                  <option value="riscv64">riscv64</option>
                  <option value="arm">arm</option>
                  <option value="aarch64">aarch64</option>
                </select>
                <select v-model="emulatorImageForm.kind" class="select-light" style="flex: 1;">
                  <option value="kernel">Kernel (-kernel)</option>
                  <option value="bios-firmware">BIOS / Firmware (-bios)</option>
                  <option value="disk-image">Disk Image (-drive)</option>
                  <option value="initrd">Initrd (-initrd)</option>
                </select>
              </div>
              <div style="display: flex; gap: 6px;">
                <input v-model="emulatorImageForm.path" placeholder="/path/to/kernel.elf or firmware.bin" class="input-light" style="flex: 1;" />
                <button type="button" class="btn-secondary btn-xs" @click="browseEmulatorImageFile">Browse File...</button>
              </div>
              <div style="display: flex; gap: 6px; justify-content: flex-end;">
                <button class="btn-ghost-dark btn-xs" @click="emulatorImageFormOpen = false">Cancel</button>
                <button class="btn-primary btn-xs" @click="submitEmulatorImage('app')">Save Image</button>
              </div>
            </div>
            <div class="feature-list">
              <div v-for="img in store.appEmulatorConfig.images" :key="img.id" class="feature-row">
                <div class="feature-info">
                  <div style="display: flex; align-items: center; gap: 6px;">
                    <strong>{{ img.name }}</strong>
                    <span class="pill pill-info">{{ img.arch }}</span>
                    <span class="pill pill-muted">{{ img.kind }}</span>
                  </div>
                  <div class="muted-text" style="font-size: 11px;"><code>{{ img.path }}</code></div>
                </div>
                <button class="btn-ghost-dark btn-xs" @click="store.removeEmulatorImage('app', img.id)">Remove</button>
              </div>
              <div v-if="store.appEmulatorConfig.images.length === 0" class="muted-text">No global emulator images registered yet.</div>
            </div>
          </div>
        </section>

        <section v-else-if="activeSection === 'features'" class="settings-card">
          <h4>{{ t('settings.builtinFeaturesTitle') }}</h4>
          <p class="muted-text" style="margin-bottom: 10px;">
            Internal sessions can query available capabilities and invoke allowed features. Disallow any feature here to block it globally by default.
          </p>
          <div class="feature-list">
            <div v-for="feat in store.builtinFeatures" :key="feat.id" class="feature-row">
              <div class="feature-info">
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                  <strong>{{ feat.name }}</strong>
                  <span v-if="feat.category" class="pill pill-info">{{ feat.category }}</span>
                  <span class="pill pill-muted">{{ feat.effects }}</span>
                  <span v-if="feat.companionSkillId" class="pill pill-muted">→ {{ feat.companionSkillId }}</span>
                </div>
                <div class="muted-text" style="font-size: 11px;">{{ feat.description }}</div>
              </div>
              <select
                :value="(store.appEnabledFeatures[feat.id] ?? feat.defaultEnabled) ? 'allow' : 'disallow'"
                @change="store.setAppFeatureEnabled(feat.id, ($event.target as HTMLSelectElement).value === 'allow').then(() => flashSaved(`${feat.featureKey} updated`))"
                class="select-light"
                style="min-width: 110px;"
              >
                <option value="allow">Allowed</option>
                <option value="disallow">Disallowed</option>
              </select>
            </div>
          </div>
        </section>

        <section v-else-if="activeSection === 'skills'" class="settings-card">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <h4 style="margin: 0;">Skills Management (Built-in &amp; App-Wide)</h4>
            <div style="display: flex; gap: 6px;">
              <button class="btn-secondary btn-xs" @click="installSkillFolder('app')">Install Folder...</button>
              <button class="btn-primary btn-xs" @click="openNewSkillEditor()">+ Add Skill</button>
            </div>
          </div>
          <p class="muted-text" style="margin-bottom: 10px;">
            Built-in skills can only be Allowed/Disallowed. App-Wide skills can be installed, added, edited, removed, and allowed globally.
          </p>

          <div v-if="skillEditorOpen" class="skill-editor">
            <input v-model="skillForm.name" placeholder="Skill name (e.g. code-review)" class="input-light" />
            <input v-model="skillForm.description" placeholder="Short description" class="input-light" />
            <textarea v-model="skillForm.instructionsBody" rows="4" placeholder="SKILL.md instructions..." class="input-light"></textarea>
            <div style="display: flex; gap: 6px; justify-content: flex-end;">
              <button class="btn-ghost-dark btn-xs" @click="skillEditorOpen = false">Cancel</button>
              <button class="btn-primary btn-xs" @click="submitSkillForm('app')">Save App Skill</button>
            </div>
          </div>

          <div class="feature-list">
            <div v-for="sk in store.skillsCatalog.filter((s) => s.scope !== 'project')" :key="sk.id" class="feature-row">
              <div class="feature-info">
                <div style="display: flex; align-items: center; gap: 6px;">
                  <strong>{{ sk.name }}</strong>
                  <span class="pill pill-muted">{{ sk.isBuiltin ? 'Built-in' : 'App-Wide' }}</span>
                </div>
                <div class="muted-text" style="font-size: 11px;">{{ sk.description }}</div>
              </div>
              <div style="display: flex; gap: 6px; align-items: center;">
                <select
                  :value="(store.appEnabledSkills[sk.id] ?? true) ? 'allow' : 'disallow'"
                  @change="store.setAppSkillEnabled(sk.id, ($event.target as HTMLSelectElement).value === 'allow').then(() => flashSaved(`Skill ${sk.name} updated`))"
                  class="select-light"
                >
                  <option value="allow">Allowed</option>
                  <option value="disallow">Disallowed</option>
                </select>
                <button v-if="!sk.isBuiltin" class="btn-secondary btn-xs" @click="openEditSkillEditor(sk)">Edit</button>
                <button v-if="!sk.isBuiltin" class="btn-ghost-dark btn-xs" @click="store.removeSkill(sk.id)">Remove</button>
              </div>
            </div>
          </div>
        </section>

        <MethodologiesSettingsSection
          v-else-if="activeSection === 'methodologies'"
          scope="app"
          @saved="flashSaved"
        />
      </template>

      <!-- PROJECT-WIDE SETTINGS (INHERITS APPLICATION-WIDE & OVERRIDES) -->
      <template v-else-if="store.currentProject">
        <div v-if="activeSection === 'general'">
          <section class="settings-card">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <h4 style="margin: 0;">{{ t('settings.projPipelineLangTitle') }}</h4>
              <span :class="['pill', store.currentProject.settingsOverride.reportLanguage || store.currentProject.settingsOverride.thinkInEnglish !== undefined ? 'pill-info' : 'pill-muted']">
                {{ store.effectiveThinkInEnglish ? 'EN Think' : 'Local Think' }} · {{ store.effectiveReportLanguage.toUpperCase() }}
              </span>
            </div>
            <div style="display: flex; gap: 12px; flex-wrap: wrap; align-items: center; margin-top: 8px;">
              <select
                :value="store.currentProject.settingsOverride.thinkInEnglish === undefined ? '' : String(store.currentProject.settingsOverride.thinkInEnglish)"
                @change="store.setProjectLanguagePolicyOverride({ thinkInEnglish: ($event.target as HTMLSelectElement).value === '' ? null : ($event.target as HTMLSelectElement).value === 'true' }).then(() => flashSaved(t('settings.savedLangPolicy')))"
                class="select-light"
              >
                <option value="">Inherit Think-in-English ({{ store.appThinkInEnglish ? 'ON' : 'OFF' }})</option>
                <option value="true">Override: Think in English (ON)</option>
                <option value="false">Override: Think in Local Language (OFF)</option>
              </select>
              <select
                :value="store.currentProject.settingsOverride.reportLanguage ?? ''"
                @change="store.setProjectLanguagePolicyOverride({ reportLanguage: (($event.target as HTMLSelectElement).value || null) as any }).then(() => flashSaved(t('settings.savedLangPolicy')))"
                class="select-light"
              >
                <option value="">Inherit Report Language ({{ store.appReportLanguage }})</option>
                <option value="auto">{{ t('settings.reportLangAuto') }}</option>
                <option value="en">Override: English (en)</option>
                <option value="ko">Override: 한국어 (ko)</option>
                <option value="ja">Override: 日本語 (ja)</option>
                <option value="zh">Override: 中文 (zh)</option>
              </select>
            </div>
          </section>

          <section class="settings-card">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <h4 style="margin: 0;">Execution Mode</h4>
              <span :class="['pill', store.currentProject.settingsOverride.executionMode ? 'pill-info' : 'pill-muted']">
                {{ store.currentProject.settingsOverride.executionMode ? 'Overridden' : `Inherited (${store.appExecutionMode})` }}
              </span>
            </div>
            <select
              :value="store.currentProject.settingsOverride.executionMode ?? ''"
              @change="($event.target as HTMLSelectElement).value === '' ? store.setProjectExecutionMode(null) : onExecutionModeSelect(($event.target as HTMLSelectElement).value)"
              class="select-light"
              style="width: 100%; margin-top: 8px;"
            >
              <option value="">Inherit Application-Wide ({{ store.appExecutionMode }})</option>
              <option value="RESTRICTED">Override: RESTRICTED</option>
              <option value="TRUSTED_HOST_EXECUTION">Override: TRUSTED_HOST_EXECUTION</option>
            </select>
          </section>

          <section class="settings-card">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <h4 style="margin: 0;">Project Default Model</h4>
              <span :class="['pill', store.currentProject.settingsOverride.defaultModel ? 'pill-info' : 'pill-muted']">
                {{ store.currentProject.settingsOverride.defaultModel ? 'Overridden' : `Inherited (${store.selectedModel})` }}
              </span>
            </div>
            <select
              :value="store.currentProject.settingsOverride.defaultModel ?? ''"
              @change="store.setProjectDefaultModelOverride(($event.target as HTMLSelectElement).value || null).then(() => flashSaved('Project default model saved'))"
              class="select-light"
              style="width: 100%; margin-top: 8px;"
            >
              <option value="">Inherit Application-Wide ({{ store.selectedModel }})</option>
              <option v-for="m in store.modelCatalog" :key="m.id" :value="m.id">
                Override: {{ m.id }} ({{ m.tierHint }}{{ m.contextWindowTokens ? ` · ${Math.round(m.contextWindowTokens / 1000)}k` : '' }})
              </option>
            </select>
          </section>

          <section class="settings-card">
            <div style="display: flex; justify-content: space-between; align-items: center;">
              <h4 style="margin: 0;">Project Session Context Compaction Budget</h4>
              <span :class="['pill', store.currentProject.settingsOverride.sessionCompactThresholdTokens ? 'pill-info' : 'pill-muted']">
                {{
                  store.currentProject.settingsOverride.sessionCompactThresholdTokens
                    ? `Overridden (${store.currentProject.settingsOverride.sessionCompactThresholdTokens.toLocaleString()} tok)`
                    : `Inherited (${store.appSessionCompactThresholdTokens.toLocaleString()} tok)`
                }}
              </span>
            </div>
            <div style="display: flex; gap: 8px; align-items: center; margin-top: 8px;">
              <input
                type="number"
                min="4000"
                max="900000"
                step="4000"
                :value="store.currentProject.settingsOverride.sessionCompactThresholdTokens ?? ''"
                :placeholder="`Inherit (${store.appSessionCompactThresholdTokens})`"
                @change="
                  store
                    .setProjectSessionCompactThresholdOverride(
                      ($event.target as HTMLInputElement).value
                        ? Number(($event.target as HTMLInputElement).value)
                        : null,
                    )
                    .then(() => flashSaved('Project compaction budget saved'))
                "
                class="input-light"
                style="width: 220px;"
              />
              <button
                v-if="store.currentProject.settingsOverride.sessionCompactThresholdTokens"
                type="button"
                class="btn-secondary btn-xs"
                @click="store.setProjectSessionCompactThresholdOverride(null).then(() => flashSaved('Reset to app default'))"
              >
                Use App Default
              </button>
            </div>
          </section>
        </div>

        <section v-else-if="activeSection === 'models'" class="settings-card">
          <h4>{{ t('settings.projRoleModelsTitle') }}</h4>
          <div class="role-grid">
            <template v-for="role in ['conversation', 'coordinator', 'executor', 'reviewer', 'reporter']" :key="role">
              <strong style="text-transform: capitalize;">{{ role }}</strong>
              <select
                :value="store.currentProject.settingsOverride.roleModels[role] ?? ''"
                @change="store.setProjectRoleModelOverride(role, ($event.target as HTMLSelectElement).value || null).then(() => flashSaved(`Project ${role} model saved`))"
                class="select-light"
              >
                <option value="">Inherit App-Wide ({{ store.roleModels[role] || 'Coordinator Auto' }})</option>
                <option v-for="m in store.modelCatalog" :key="m.id" :value="m.id">
                  Override: {{ m.id }} ({{ m.tierHint }})
                </option>
              </select>
            </template>
          </div>
          <div style="margin-top: 10px;">
            <button
              type="button"
              class="btn-secondary btn-sm"
              @click="store.reassignSessionDefaultModels(false).then(() => flashSaved('Active sessions reassigned to role defaults'))"
            >
              Reassign Active Sessions to Role Defaults
            </button>
          </div>
        </section>

        <section v-else-if="activeSection === 'sandbox'" class="settings-card">
          <div style="display: flex; justify-content: space-between; align-items: center;">
            <h4 style="margin: 0;">Project Isolated Sandbox ({{ effectiveProjSandboxBackend }})</h4>
            <span :class="['pill', store.currentProject.settingsOverride.sandboxConfig && Object.keys(store.currentProject.settingsOverride.sandboxConfig).length > 0 ? 'pill-info' : 'pill-muted']">
              {{ store.currentProject.settingsOverride.sandboxConfig && Object.keys(store.currentProject.settingsOverride.sandboxConfig).length > 0 ? 'Customized' : `Inherited (${store.appSandboxConfig.backend})` }}
            </span>
          </div>
          <div class="role-grid" style="margin-top: 10px;">
            <strong>Backend</strong>
            <select
              :value="store.currentProject.settingsOverride.sandboxConfig?.backend ?? ''"
              @change="store.setProjectSandboxConfigOverride({ backend: ($event.target as HTMLSelectElement).value || null }).then(() => flashSaved('Project sandbox backend saved'))"
              class="select-light"
            >
              <option value="">Inherit App-Wide ({{ store.appSandboxConfig.backend }})</option>
              <option value="auto">Override: Auto ({{ store.sandboxCapabilities?.backend ?? 'os' }})</option>
              <option v-for="b in store.sandboxCapabilities?.backends ?? []" :key="b.id" :value="b.id">
                Override: {{ b.label }} [{{ b.available ? 'Available' : 'Not Detected' }}]
              </option>
            </select>

            <template v-if="hasField(effectiveProjSandboxBackend, 'network')">
              <strong>Network Policy</strong>
              <select
                v-if="hasField(effectiveProjSandboxBackend, 'dockerImage')"
                :value="store.currentProject.settingsOverride.sandboxConfig?.networkMode ?? ''"
                @change="($event.target as HTMLSelectElement).value === '' ? store.setProjectSandboxConfigOverride({ networkMode: null, allowNetwork: null }) : store.setProjectSandboxConfigOverride({ networkMode: ($event.target as HTMLSelectElement).value as any, allowNetwork: ($event.target as HTMLSelectElement).value !== 'none' })"
                class="select-light"
              >
                <option value="">Inherit App-Wide ({{ store.appSandboxConfig.networkMode }})</option>
                <option value="none">Override: None (--network=none)</option>
                <option value="allowlist">Override: Allowlist</option>
                <option value="bridge">Override: Bridge (--network=bridge)</option>
                <option value="host">Override: Host (--network=host)</option>
              </select>
              <select
                v-else
                :value="store.currentProject.settingsOverride.sandboxConfig?.allowNetwork === undefined ? '' : store.currentProject.settingsOverride.sandboxConfig.allowNetwork ? 'allow' : 'block'"
                @change="($event.target as HTMLSelectElement).value === '' ? store.setProjectSandboxConfigOverride({ allowNetwork: null }) : store.setProjectSandboxConfigOverride({ allowNetwork: ($event.target as HTMLSelectElement).value === 'allow' })"
                class="select-light"
              >
                <option value="">Inherit App-Wide ({{ store.appSandboxConfig.allowNetwork ? 'Allowed' : 'Isolated' }})</option>
                <option value="block">Override: Isolated (Offline)</option>
                <option value="allow">Override: Allow Outbound Network</option>
              </select>
            </template>

            <template v-if="hasField(effectiveProjSandboxBackend, 'dockerImage') && (store.currentProject.settingsOverride.sandboxConfig?.networkMode ?? store.appSandboxConfig.networkMode) !== 'none'">
              <template v-if="(store.currentProject.settingsOverride.sandboxConfig?.networkMode ?? store.appSandboxConfig.networkMode) === 'allowlist'">
                <strong>Allowed Hosts</strong>
                <input
                  :value="store.currentProject.settingsOverride.sandboxConfig?.allowedHosts ?? ''"
                  @change="store.setProjectSandboxConfigOverride({ allowedHosts: ($event.target as HTMLInputElement).value || null })"
                  class="input-light"
                  :placeholder="`Inherit (${store.appSandboxConfig.allowedHosts || 'none'})`"
                />
              </template>
              <strong>Custom DNS</strong>
              <input
                :value="store.currentProject.settingsOverride.sandboxConfig?.dnsServers ?? ''"
                @change="store.setProjectSandboxConfigOverride({ dnsServers: ($event.target as HTMLInputElement).value || null })"
                class="input-light"
                :placeholder="`Inherit (${store.appSandboxConfig.dnsServers || 'default'})`"
              />
            </template>

            <template v-if="hasField(effectiveProjSandboxBackend, 'dockerImage')">
              <strong>OCI / Docker Image</strong>
              <input
                :value="store.currentProject.settingsOverride.sandboxConfig?.dockerImage ?? ''"
                @change="store.setProjectSandboxConfigOverride({ dockerImage: ($event.target as HTMLInputElement).value || null })"
                class="input-light"
                :placeholder="`Inherit (${store.appSandboxConfig.dockerImage})`"
              />
            </template>

            <template v-if="hasField(effectiveProjSandboxBackend, 'wsl')">
              <strong>WSL Distro</strong>
              <input
                :value="store.currentProject.settingsOverride.sandboxConfig?.wslDistro ?? ''"
                @change="store.setProjectSandboxConfigOverride({ wslDistro: ($event.target as HTMLInputElement).value || null })"
                class="input-light"
                :placeholder="`Inherit (${store.appSandboxConfig.wslDistro || 'default'})`"
              />
              <strong>chroot Rootfs Path</strong>
              <input
                :value="store.currentProject.settingsOverride.sandboxConfig?.chrootRootfs ?? ''"
                @change="store.setProjectSandboxConfigOverride({ chrootRootfs: ($event.target as HTMLInputElement).value || null })"
                class="input-light"
                :placeholder="`Inherit (${store.appSandboxConfig.chrootRootfs || 'none'})`"
              />
            </template>

            <template v-if="hasField(effectiveProjSandboxBackend, 'qemu')">
              <strong>QEMU Target Arch</strong>
              <select
                :value="store.currentProject.settingsOverride.sandboxConfig?.qemuArch ?? ''"
                @change="store.setProjectSandboxConfigOverride({ qemuArch: (($event.target as HTMLSelectElement).value || null) as any })"
                class="select-light"
              >
                <option value="">Inherit ({{ store.appSandboxConfig.qemuArch }})</option>
                <option value="x86_64">Override: x86_64</option>
                <option value="riscv64">Override: riscv64</option>
                <option value="arm">Override: arm</option>
                <option value="aarch64">Override: aarch64</option>
              </select>
              <strong>QEMU Accelerator</strong>
              <select
                :value="store.currentProject.settingsOverride.sandboxConfig?.qemuAccel ?? ''"
                @change="store.setProjectSandboxConfigOverride({ qemuAccel: (($event.target as HTMLSelectElement).value || null) as any })"
                class="select-light"
              >
                <option value="">Inherit ({{ store.appSandboxConfig.qemuAccel }})</option>
                <option value="auto">Override: Auto</option>
                <option value="kvm">Override: KVM</option>
                <option value="whpx">Override: WHPX</option>
                <option value="hvf">Override: HVF</option>
                <option value="tcg">Override: TCG</option>
              </select>
            </template>

            <template v-if="hasField(effectiveProjSandboxBackend, 'memory')">
              <strong>Memory Limit (MB)</strong>
              <input
                type="number"
                min="128"
                max="16384"
                :value="store.currentProject.settingsOverride.sandboxConfig?.memoryLimitMb ?? ''"
                @change="store.setProjectSandboxConfigOverride({ memoryLimitMb: ($event.target as HTMLInputElement).value ? Number(($event.target as HTMLInputElement).value) : null })"
                class="input-light"
                :placeholder="`Inherit (${store.appSandboxConfig.memoryLimitMb} MB)`"
              />
            </template>

            <template v-if="hasField(effectiveProjSandboxBackend, 'cpu')">
              <strong>CPU Cores Limit</strong>
              <input
                type="number"
                min="1"
                max="32"
                :value="store.currentProject.settingsOverride.sandboxConfig?.cpuLimit ?? ''"
                @change="store.setProjectSandboxConfigOverride({ cpuLimit: ($event.target as HTMLInputElement).value ? Number(($event.target as HTMLInputElement).value) : null })"
                class="input-light"
                :placeholder="`Inherit (${store.appSandboxConfig.cpuLimit})`"
              />
            </template>

            <strong>Timeout (ms)</strong>
            <input
              type="number"
              min="1000"
              max="600000"
              step="1000"
              :value="store.currentProject.settingsOverride.sandboxConfig?.timeoutMs ?? ''"
              @change="store.setProjectSandboxConfigOverride({ timeoutMs: ($event.target as HTMLInputElement).value ? Number(($event.target as HTMLInputElement).value) : null })"
              class="input-light"
              :placeholder="`Inherit (${store.appSandboxConfig.timeoutMs} ms)`"
            />
          </div>
        </section>

        <section v-else-if="activeSection === 'emulator'">
          <div class="settings-card">
            <h4 style="margin-top: 0;">Project Emulator Overrides</h4>
            <div class="feature-list">
              <div v-for="arch in ['x86_64', 'riscv64', 'arm', 'aarch64']" :key="arch" class="feature-row" style="align-items: flex-start;">
                <div style="width: 90px; padding-top: 6px;">
                  <strong>{{ arch }}</strong>
                </div>
                <div class="role-grid" style="flex: 1;">
                  <span>Machine</span>
                  <input
                    :value="store.currentProject.settingsOverride.emulatorConfig?.profiles?.[arch]?.defaultMachine ?? ''"
                    @change="store.setProjectEmulatorProfileOverride(arch, { defaultMachine: ($event.target as HTMLInputElement).value || undefined })"
                    class="input-light"
                    :placeholder="`Inherit (${store.appEmulatorConfig.profiles[arch]?.defaultMachine ?? 'virt'})`"
                  />
                  <span>Default Image</span>
                  <select
                    :value="store.currentProject.settingsOverride.emulatorConfig?.profiles?.[arch]?.defaultImageId ?? ''"
                    @change="store.setProjectEmulatorProfileOverride(arch, { defaultImageId: ($event.target as HTMLSelectElement).value || null })"
                    class="select-light"
                  >
                    <option value="">Inherit App-Wide</option>
                    <option
                      v-for="img in [...store.appEmulatorConfig.images, ...(store.currentProject.settingsOverride.emulatorConfig?.images ?? [])].filter((i) => i.arch === arch)"
                      :key="img.id"
                      :value="img.id"
                    >
                      {{ img.name }} ({{ img.scope }})
                    </option>
                  </select>
                </div>
              </div>
            </div>
          </div>

          <div class="settings-card">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
              <h4 style="margin: 0;">Project Emulator Images</h4>
              <button class="btn-primary btn-xs" @click="emulatorImageFormOpen = !emulatorImageFormOpen">+ Add Project Image</button>
            </div>
            <div v-if="emulatorImageFormOpen" class="skill-editor">
              <input v-model="emulatorImageForm.name" placeholder="Project image name" class="input-light" />
              <div style="display: flex; gap: 6px;">
                <select v-model="emulatorImageForm.arch" class="select-light" style="flex: 1;">
                  <option value="x86_64">x86_64</option>
                  <option value="riscv64">riscv64</option>
                  <option value="arm">arm</option>
                  <option value="aarch64">aarch64</option>
                </select>
                <select v-model="emulatorImageForm.kind" class="select-light" style="flex: 1;">
                  <option value="kernel">Kernel (-kernel)</option>
                  <option value="bios-firmware">BIOS / Firmware (-bios)</option>
                  <option value="disk-image">Disk Image (-drive)</option>
                  <option value="initrd">Initrd (-initrd)</option>
                </select>
              </div>
              <div style="display: flex; gap: 6px;">
                <input v-model="emulatorImageForm.path" placeholder="/path/to/firmware.bin" class="input-light" style="flex: 1;" />
                <button type="button" class="btn-secondary btn-xs" @click="browseEmulatorImageFile">Browse File...</button>
              </div>
              <div style="display: flex; gap: 6px; justify-content: flex-end;">
                <button class="btn-ghost-dark btn-xs" @click="emulatorImageFormOpen = false">Cancel</button>
                <button class="btn-primary btn-xs" @click="submitEmulatorImage('project')">Save Project Image</button>
              </div>
            </div>
            <div class="feature-list">
              <div
                v-for="img in store.currentProject.settingsOverride.emulatorConfig?.images ?? []"
                :key="img.id"
                class="feature-row"
              >
                <div class="feature-info">
                  <div style="display: flex; align-items: center; gap: 6px;">
                    <strong>{{ img.name }}</strong>
                    <span class="pill pill-info">{{ img.arch }}</span>
                    <span class="pill pill-muted">{{ img.kind }}</span>
                  </div>
                  <div class="muted-text" style="font-size: 11px;"><code>{{ img.path }}</code></div>
                </div>
                <button class="btn-ghost-dark btn-xs" @click="store.removeEmulatorImage('project', img.id)">Remove</button>
              </div>
              <div v-if="!(store.currentProject.settingsOverride.emulatorConfig?.images?.length)" class="muted-text">
                No project-specific emulator images registered yet.
              </div>
            </div>
          </div>
        </section>

        <section v-else-if="activeSection === 'features'" class="settings-card">
          <h4>{{ t('settings.projFeaturesTitle') }}</h4>
          <p class="muted-text" style="margin-bottom: 10px;">
            Inherit Application-Wide Allow/Disallow policy or override per built-in feature for this project.
          </p>
          <div class="feature-list">
            <div v-for="feat in store.builtinFeatures" :key="feat.id" class="feature-row">
              <div class="feature-info">
                <div style="display: flex; align-items: center; gap: 6px; flex-wrap: wrap;">
                  <strong>{{ feat.name }}</strong>
                  <span
                    :class="[
                      'pill',
                      store.currentProject.settingsOverride.enabledFeatures?.[feat.id] !== undefined
                        ? 'pill-info'
                        : 'pill-muted',
                    ]"
                  >
                    {{
                      store.currentProject.settingsOverride.enabledFeatures?.[feat.id] !== undefined
                        ? store.currentProject.settingsOverride.enabledFeatures[feat.id]
                          ? 'Override: Allowed'
                          : 'Override: Disallowed'
                        : `Inherited (${(store.appEnabledFeatures[feat.id] ?? feat.defaultEnabled) ? 'Allowed' : 'Disallowed'})`
                    }}
                  </span>
                </div>
                <div class="muted-text" style="font-size: 11px;">{{ feat.description }}</div>
              </div>
              <select
                :value="
                  store.currentProject.settingsOverride.enabledFeatures?.[feat.id] === undefined
                    ? ''
                    : store.currentProject.settingsOverride.enabledFeatures[feat.id]
                      ? 'allow'
                      : 'disallow'
                "
                @change="
                  ($event.target as HTMLSelectElement).value === ''
                    ? store.setProjectFeatureOverride(feat.id, null)
                    : store.setProjectFeatureOverride(feat.id, ($event.target as HTMLSelectElement).value === 'allow')
                "
                class="select-light"
                style="min-width: 150px;"
              >
                <option value="">
                  Inherit ({{ (store.appEnabledFeatures[feat.id] ?? feat.defaultEnabled) ? 'Allowed' : 'Disallowed' }})
                </option>
                <option value="allow">Override: Allow</option>
                <option value="disallow">Override: Disallow</option>
              </select>
            </div>
          </div>
        </section>

        <section v-else-if="activeSection === 'skills'" class="settings-card">
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
            <h4 style="margin: 0;">Project Skills (Inherit / Override &amp; Project-Scoped)</h4>
            <div style="display: flex; gap: 6px;">
              <button class="btn-secondary btn-xs" @click="installSkillFolder('project')">Install to Project...</button>
              <button class="btn-primary btn-xs" @click="openNewSkillEditor()">+ Add Project Skill</button>
            </div>
          </div>

          <div v-if="skillEditorOpen" class="skill-editor">
            <input v-model="skillForm.name" placeholder="Project skill name" class="input-light" />
            <input v-model="skillForm.description" placeholder="Short description" class="input-light" />
            <textarea v-model="skillForm.instructionsBody" rows="4" placeholder="SKILL.md instructions..." class="input-light"></textarea>
            <div style="display: flex; gap: 6px; justify-content: flex-end;">
              <button class="btn-ghost-dark btn-xs" @click="skillEditorOpen = false">Cancel</button>
              <button class="btn-primary btn-xs" @click="submitSkillForm('project')">Save Project Skill</button>
            </div>
          </div>

          <div class="feature-list">
            <div v-for="sk in store.skillsCatalog" :key="sk.id" class="feature-row">
              <div class="feature-info">
                <div style="display: flex; align-items: center; gap: 6px;">
                  <strong>{{ sk.name }}</strong>
                  <span class="pill pill-muted">{{ sk.isBuiltin ? 'Built-in' : sk.scope === 'project' ? 'Project' : 'App-Wide' }}</span>
                </div>
                <div class="muted-text" style="font-size: 11px;">{{ sk.description }}</div>
              </div>
              <div style="display: flex; gap: 6px; align-items: center;">
                <select
                  :value="
                    store.currentProject.settingsOverride.enabledSkills?.[sk.id] === undefined
                      ? ''
                      : store.currentProject.settingsOverride.enabledSkills[sk.id]
                        ? 'allow'
                        : 'disallow'
                  "
                  @change="
                    ($event.target as HTMLSelectElement).value === ''
                      ? store.setProjectSkillOverride(sk.id, null)
                      : store.setProjectSkillOverride(sk.id, ($event.target as HTMLSelectElement).value === 'allow')
                  "
                  class="select-light"
                >
                  <option value="">Inherit ({{ (store.appEnabledSkills[sk.id] ?? true) ? 'Allowed' : 'Disallowed' }})</option>
                  <option value="allow">Override: Allow</option>
                  <option value="disallow">Override: Disallow</option>
                </select>
                <button v-if="sk.scope === 'project'" class="btn-secondary btn-xs" @click="openEditSkillEditor(sk)">Edit</button>
                <button v-if="sk.scope === 'project'" class="btn-ghost-dark btn-xs" @click="store.removeSkill(sk.id)">Remove</button>
              </div>
            </div>
          </div>
        </section>

        <MethodologiesSettingsSection
          v-else-if="activeSection === 'methodologies'"
          scope="project"
          @saved="flashSaved"
        />
      </template>
    </div>
  </div>
</template>

<style scoped>
.settings-layout { display: flex; flex: 1; min-height: 0; width: 100%; }
.settings-nav { width: 196px; flex-shrink: 0; background: var(--surface-alt); border-right: 1px solid var(--border); padding: 14px 10px; display: flex; flex-direction: column; gap: 4px; }
.settings-nav-caption { font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--ink-subtle); font-weight: 700; padding: 4px 10px 8px; }
.settings-nav-item { display: flex; align-items: center; gap: 8px; width: 100%; text-align: left; background: transparent; border: none; border-radius: 8px; padding: 8px 10px; font-size: 12.5px; font-weight: 500; color: var(--ink-muted); cursor: pointer; }
.settings-nav-item:hover { background: var(--surface); color: var(--ink); }
.settings-nav-item.active { background: var(--accent-soft); color: var(--accent); font-weight: 600; }
.nav-icon { font-size: 13px; width: 16px; text-align: center; }
.nav-saved-toast { margin-top: auto; padding: 8px 10px; border-radius: 8px; background: var(--accent-soft); color: var(--accent); font-size: 11px; font-weight: 600; }
.settings-content { flex: 1; overflow-y: auto; padding: 18px 22px; min-width: 0; }
.settings-card { background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 16px; margin-bottom: 14px; }
.settings-form { display: flex; flex-direction: column; gap: 10px; }
.role-grid { display: grid; grid-template-columns: 140px 1fr; gap: 8px; align-items: center; }
.feature-list { display: flex; flex-direction: column; gap: 10px; }
.feature-row { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding-bottom: 8px; border-bottom: 1px solid var(--border); }
.feature-row:last-child { border-bottom: none; padding-bottom: 0; }
.feature-info { flex: 1; min-width: 0; }
.skill-editor { display: flex; flex-direction: column; gap: 8px; padding: 10px; margin-bottom: 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--surface-alt); }
</style>
