import type { Role } from '@agent-idea/contracts';
import type { CapabilityDescriptor, CapabilityRegistry } from './registry.js';

export type BuiltinFeatureCategory = 'model-capability' | 'core-tool' | 'emulator';

export interface BuiltinFeatureSpec {
  id: string;
  featureKey: string;
  name: string;
  description: string;
  category: BuiltinFeatureCategory;
  companionSkillId?: string;
  effects: 'read' | 'write' | 'external';
  defaultEnabled: boolean;
  recommendedRoles: Role[];
  responsesToolType: 'image_generation' | 'web_search' | 'code_interpreter' | 'file_search' | 'function';
  inputSchema: Record<string, unknown>;
}

export const CODEX_BUILTIN_FEATURES: BuiltinFeatureSpec[] = [
  {
    id: 'builtin:image_generation',
    featureKey: 'image_generation',
    name: 'Image Generation (image_generation)',
    description:
      'Low-level OpenAI Image Generation API primitive (paired with the `imagegen` workflow skill).',
    category: 'model-capability',
    companionSkillId: 'skill.imagegen',
    effects: 'external',
    defaultEnabled: true,
    recommendedRoles: ['executor'],
    responsesToolType: 'image_generation',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', description: 'Detailed image generation or edit prompt' },
        outputPath: { type: 'string', description: 'New local PNG under assets/ or public/images/. Do not replace existing files.' },
        background: { type: 'string', enum: ['auto', 'opaque', 'transparent'] },
        size: { type: 'string', enum: ['1024x1024', '1536x1024', '1024x1536', 'auto'] },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
  },
  {
    id: 'builtin:xai_image_generation',
    featureKey: 'xai_image_generation',
    name: 'Grok Image Generation',
    description: 'Generate one JPEG from a text prompt with grok-imagine-image-2.0. Uses a separate xAI grant and key.',
    category: 'model-capability',
    effects: 'external',
    defaultEnabled: false,
    recommendedRoles: ['executor'],
    responsesToolType: 'function',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', minLength: 1, maxLength: 8000 },
        outputPath: { type: 'string', description: 'New .jpg file under assets/ using letters, digits, hyphens and underscores.' },
      },
      required: ['prompt', 'outputPath'], additionalProperties: false,
    },
  },
  {
    id: 'builtin:xai_voice_generation',
    featureKey: 'xai_voice_generation',
    name: 'Grok Text to Speech',
    description: 'Synthesize spoken text as an MP3 in a built-in voice. Uses a separate xAI grant and key.',
    category: 'model-capability',
    effects: 'external',
    defaultEnabled: false,
    recommendedRoles: ['executor'],
    responsesToolType: 'function',
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string', minLength: 1, maxLength: 8000 },
        voice: { type: 'string', enum: ['eve', 'ara', 'luna', 'orion', 'iris'], description: 'Defaults to eve.' },
        outputPath: { type: 'string', description: 'New .mp3 file under assets/ using letters, digits, hyphens and underscores.' },
      },
      required: ['text', 'outputPath'], additionalProperties: false,
    },
  },
  {
    id: 'builtin:xai_video_generation',
    featureKey: 'xai_video_generation',
    name: 'Grok Video Generation',
    description: 'Generate one short MP4 with grok-imagine-video-1.5-lite. Uses a separate xAI grant and key. Do not resubmit after a timeout.',
    category: 'model-capability',
    effects: 'external',
    defaultEnabled: false,
    recommendedRoles: ['executor'],
    responsesToolType: 'function',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', minLength: 1, maxLength: 8000 },
        duration: { type: 'integer', minimum: 1, maximum: 15, description: 'Seconds. Defaults to 5.' },
        outputPath: { type: 'string', description: 'New .mp4 file under assets/ using letters, digits, hyphens and underscores.' },
      },
      required: ['prompt', 'outputPath'], additionalProperties: false,
    },
  },
  {
    id: 'builtin:web_search',
    featureKey: 'web_search',
    name: 'Live Web Search (web_search)',
    description:
      'Search public sources for research papers, official records, software documentation and API specifications with the web-research skill. Hosted queries require separate permission.',
    category: 'model-capability',
    companionSkillId: 'skill.web-research',
    effects: 'external',
    defaultEnabled: true,
    recommendedRoles: ['conversation', 'coordinator', 'executor', 'reviewer'],
    responsesToolType: 'web_search',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Web search query string' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    id: 'builtin:code_interpreter',
    featureKey: 'code_interpreter',
    name: 'Code Interpreter (code_interpreter)',
    description:
      'Run isolated Python calculations, data analysis, and script verification inside OpenAI Code Interpreter.',
    category: 'model-capability',
    effects: 'external',
    defaultEnabled: true,
    recommendedRoles: ['executor', 'reviewer'],
    responsesToolType: 'code_interpreter',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', description: 'Python code snippet to evaluate in sandbox' },
      },
      required: ['code'],
      additionalProperties: false,
    },
  },
  {
    id: 'builtin:file_search',
    featureKey: 'file_search',
    name: 'Workspace File Search (file_search)',
    description:
      'Match filename and path tokens within the project. Read matching files separately to inspect their contents.',
    category: 'core-tool',
    companionSkillId: 'skill.patch-and-verify',
    effects: 'read',
    defaultEnabled: true,
    recommendedRoles: ['conversation', 'coordinator', 'executor', 'reviewer', 'reporter'],
    responsesToolType: 'file_search',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'File or symbol search query' },
        pathPrefix: { type: 'string', description: 'Optional relative directory filter' },
      },
      required: ['query'],
      additionalProperties: false,
    },
  },
  {
    id: 'builtin:apply_patch',
    featureKey: 'apply_patch',
    name: 'Structured Diff Patch (apply_patch)',
    description:
      'Apply atomic, auditable file create/update/delete diff patches (`apply_patch`) inside the assigned workspace.',
    category: 'core-tool',
    companionSkillId: 'skill.patch-and-verify',
    effects: 'write',
    defaultEnabled: true,
    recommendedRoles: ['executor'],
    responsesToolType: 'function',
    inputSchema: {
      type: 'object',
      properties: {
        patch: { type: 'string', description: 'Unified diff or structured patch payload' },
      },
      required: ['patch'],
      additionalProperties: false,
    },
  },
  {
    id: 'builtin:workspace_exec',
    featureKey: 'workspace_exec',
    name: 'Workspace Command Execution (workspace_exec)',
    description:
      'Execute local test suites, linters, and build verification commands inside the workspace (governed by Execution Mode).',
    category: 'core-tool',
    companionSkillId: 'skill.patch-and-verify',
    effects: 'write',
    defaultEnabled: true,
    recommendedRoles: ['executor', 'reviewer'],
    responsesToolType: 'function',
    inputSchema: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Command to execute in workspace' },
      },
      required: ['command'],
      additionalProperties: false,
    },
  },
  {
    id: 'builtin:qemu_emulator',
    featureKey: 'qemu_emulator',
    name: 'QEMU / KVM / Hypervisor Emulator (qemu_emulator)',
    description:
      'Boot and test standalone firmware, OS kernels, and cross-arch binaries (x86_64, riscv64, arm, aarch64) inside an isolated QEMU/KVM/Hypervisor sandbox.',
    category: 'emulator',
    companionSkillId: 'skill.qemu-firmware-emulator',
    effects: 'write',
    defaultEnabled: true,
    recommendedRoles: ['executor', 'reviewer'],
    responsesToolType: 'function',
    inputSchema: {
      type: 'object',
      properties: {
        arch: { type: 'string', enum: ['x86_64', 'aarch64', 'riscv64', 'arm'] },
        accel: { type: 'string', enum: ['auto', 'kvm', 'hvf', 'whpx', 'tcg'] },
        machine: { type: 'string' },
        memoryMb: { type: 'number' },
        kernelPath: { type: 'string' },
        biosOrFirmwarePath: { type: 'string' },
        initrdPath: { type: 'string' },
        drivePath: { type: 'string' },
        appendArgs: { type: 'string' },
        timeoutMs: { type: 'number' },
      },
      required: ['arch'],
      additionalProperties: false,
    },
  },
];

export function registerCodexBuiltinFeatures(registry: CapabilityRegistry): void {
  for (const spec of CODEX_BUILTIN_FEATURES) {
    const desc: CapabilityDescriptor = {
      id: spec.id,
      kind: 'builtin',
      sourceId: 'codex-builtin',
      name: spec.name,
      description: spec.description,
      revision: '1',
      availability: spec.defaultEnabled ? 'available' : 'disabled',
      inputSchema: spec.inputSchema,
      effects: spec.effects,
      policyRef: `policy:${spec.id}`,
    };
    registry.register(desc);
  }
}

export function resolveEffectiveBuiltinFeatures(
  appEnabled: Record<string, boolean>,
  projectOverrides?: Record<string, boolean>,
): Array<BuiltinFeatureSpec & { enabled: boolean; source: 'app-default' | 'project-override' }> {
  return CODEX_BUILTIN_FEATURES.map((spec) => {
    const hasOverride = projectOverrides && Object.prototype.hasOwnProperty.call(projectOverrides, spec.id);
    const appVal = appEnabled[spec.id] ?? spec.defaultEnabled;
    const enabled = hasOverride ? Boolean(projectOverrides![spec.id]) : appVal;
    return {
      ...spec,
      enabled,
      source: hasOverride ? 'project-override' : 'app-default',
    };
  });
}
