import { createHash } from 'node:crypto';
import type { AssignmentBrief, Role, StatusProjection } from '@agent-idea/contracts';
import type { InputContentPart, ToolDefinition } from './provider.js';
import { COMMON_CONSTITUTION, COMMON_CONSTITUTION_VERSION, ROLE_CONTRACTS } from './role-templates.js';

export type CanonicalToolProfileId =
  | 'frontdesk-intake'
  | 'coordinator-plan'
  | 'executor-workspace-rw'
  | 'reviewer-readonly'
  | 'reporter-readonly';

const CANONICAL_TOOL_PROFILES: Record<CanonicalToolProfileId, ToolDefinition[]> = {
  'frontdesk-intake': [
    {
      type: 'function',
      name: 'capabilities.list',
      description: 'List filtered capability metadata and availability',
      parameters: { type: 'object', properties: { filter: { type: 'string' } }, additionalProperties: false },
    },
    {
      type: 'function',
      name: 'capabilities.search',
      description: 'Search filtered capabilities by keyword',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'capabilities.describe',
      description: 'Describe a capability descriptor by ID',
      parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'documents.read',
      description: 'Read a versioned project or checklist document',
      parameters: { type: 'object', properties: { docRef: { type: 'string' } }, required: ['docRef'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'intake.propose',
      description: 'Submit a canonical IntakeProposal for controller validation',
      parameters: { type: 'object', properties: { proposal: { type: 'object' } }, required: ['proposal'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'sessions.list_relevant',
      description: 'List active and archived sessions in the current project',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
  ],
  'coordinator-plan': [
    {
      type: 'function',
      name: 'capabilities.list',
      description: 'List filtered capability metadata and availability',
      parameters: { type: 'object', properties: { filter: { type: 'string' } }, additionalProperties: false },
    },
    {
      type: 'function',
      name: 'capabilities.search',
      description: 'Search filtered capabilities by keyword',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'capabilities.describe',
      description: 'Describe a capability descriptor by ID',
      parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'documents.read',
      description: 'Read a versioned project or checklist document',
      parameters: { type: 'object', properties: { docRef: { type: 'string' } }, required: ['docRef'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'documents.write',
      description: 'Create or update a per-checklist requirement/plan specification document',
      parameters: {
        type: 'object',
        properties: {
          docRef: { type: 'string' },
          checklistId: { type: 'string' },
          title: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['docRef', 'content'],
        additionalProperties: false,
      },
    },
    {
      type: 'function',
      name: 'workspace.read',
      description: 'Read an existing workspace file for planning-only inspection',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'plan.propose',
      description: 'Submit a revisioned PlanProposal with milestones and assignment briefs',
      parameters: { type: 'object', properties: { proposal: { type: 'object' } }, required: ['proposal'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'memory.recall',
      description: 'Intentionally search authorized experiential memory entries for this role',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'sessions.list_relevant',
      description: 'List active and archived sessions in the current project',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      type: 'function',
      name: 'sessions.send',
      description: 'Send a typed envelope through the live session router',
      parameters: { type: 'object', properties: { to: { type: 'string' }, kind: { type: 'string' }, payload: { type: 'object' } }, required: ['to', 'kind', 'payload'], additionalProperties: false },
    },
  ],
  'executor-workspace-rw': [
    {
      type: 'function',
      name: 'capabilities.list',
      description: 'List filtered capability metadata and availability',
      parameters: { type: 'object', properties: { filter: { type: 'string' } }, additionalProperties: false },
    },
    {
      type: 'function',
      name: 'capabilities.describe',
      description: 'Describe a capability descriptor by ID',
      parameters: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'documents.read',
      description: 'Read a versioned checklist or design document',
      parameters: { type: 'object', properties: { docRef: { type: 'string' } }, required: ['docRef'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'documents.write',
      description: 'Write a HANDOFF or execution documentation artifact',
      parameters: {
        type: 'object',
        properties: {
          docRef: { type: 'string' },
          checklistId: { type: 'string' },
          title: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['docRef', 'content'],
        additionalProperties: false,
      },
    },
    {
      type: 'function',
      name: 'workspace.read',
      description: 'Read a file within the granted workspace scope',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'workspace.write',
      description: 'Write a file within the granted workspace scope',
      parameters: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'artifacts.lookup',
      description: 'List artifacts and files currently produced in the workspace',
      parameters: { type: 'object', properties: { prefix: { type: 'string' } }, additionalProperties: false },
    },
    {
      type: 'function',
      name: 'memory.recall',
      description: 'Intentionally search authorized experiential memory entries for this role',
      parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'execution.checkpoint',
      description: 'Record a durable progress checkpoint and touched-file summary',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string' },
          touchedFiles: { type: 'array', items: { type: 'string' } },
          handoffRef: { type: 'string' },
        },
        required: ['summary'],
        additionalProperties: false,
      },
    },
    {
      type: 'function',
      name: 'sessions.list_relevant',
      description: 'List active and archived sessions in the current project',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
    },
    {
      type: 'function',
      name: 'sessions.send',
      description: 'Send a typed peer or coordinator message via the router',
      parameters: { type: 'object', properties: { to: { type: 'string' }, kind: { type: 'string' }, payload: { type: 'object' } }, required: ['to', 'kind', 'payload'], additionalProperties: false },
    },
  ],
  'reviewer-readonly': [
    {
      type: 'function',
      name: 'capabilities.list',
      description: 'List filtered capability metadata and availability',
      parameters: { type: 'object', properties: { filter: { type: 'string' } }, additionalProperties: false },
    },
    {
      type: 'function',
      name: 'documents.read',
      description: 'Read a versioned checklist or HANDOFF document',
      parameters: { type: 'object', properties: { docRef: { type: 'string' } }, required: ['docRef'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'artifacts.lookup',
      description: 'List artifacts and files currently produced in the workspace',
      parameters: { type: 'object', properties: { prefix: { type: 'string' } }, additionalProperties: false },
    },
    {
      type: 'function',
      name: 'workspace.read',
      description: 'Read an artifact or file in the isolated review workspace',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'review.submit_verdict',
      description: 'Submit a structured ReviewVerdict for pinned inputs',
      parameters: { type: 'object', properties: { verdict: { type: 'object' } }, required: ['verdict'], additionalProperties: false },
    },
  ],
  'reporter-readonly': [
    {
      type: 'function',
      name: 'capabilities.list',
      description: 'List filtered capability metadata and availability',
      parameters: { type: 'object', properties: { filter: { type: 'string' } }, additionalProperties: false },
    },
    {
      type: 'function',
      name: 'documents.read',
      description: 'Read a versioned checklist, HANDOFF, or review document',
      parameters: { type: 'object', properties: { docRef: { type: 'string' } }, required: ['docRef'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'documents.write',
      description: 'Write a reconciled report document',
      parameters: {
        type: 'object',
        properties: {
          docRef: { type: 'string' },
          checklistId: { type: 'string' },
          title: { type: 'string' },
          content: { type: 'string' },
        },
        required: ['docRef', 'content'],
        additionalProperties: false,
      },
    },
    {
      type: 'function',
      name: 'artifacts.lookup',
      description: 'List artifacts and files currently produced in the workspace',
      parameters: { type: 'object', properties: { prefix: { type: 'string' } }, additionalProperties: false },
    },
    {
      type: 'function',
      name: 'workspace.read',
      description: 'Read an artifact or file in the workspace for verification',
      parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'], additionalProperties: false },
    },
    {
      type: 'function',
      name: 'report.submit',
      description: 'Submit an evidence-reconciled report for Controller publication',
      parameters: { type: 'object', properties: { report: { type: 'object' } }, required: ['report'], additionalProperties: false },
    },
  ],
};

export interface PromptManifest {
  role: Role;
  constitutionVersion: string;
  roleContractVersion: string;
  toolProfileId: CanonicalToolProfileId;
  stablePrefixHash: string;
  promptCacheKey: string;
  contextEpoch: number;
  assignmentRevision?: number;
  generationVector: Record<string, number>;
  ownershipEpoch: number;
}

export interface ComposedPrompt {
  /** Cache-friendly deterministic prefix: Constitution -> Role Contract -> Project Conventions -> stable Pinned Docs */
  instructions: string;
  /** Dynamic suffix data: StatusProjection / AssignmentBrief / WorkingContext / LatestTurn (supports multimodal) */
  suffixMessages: Array<{ role: 'developer' | 'user'; content: string | InputContentPart[] }>;
  tools: ToolDefinition[];
  manifest: PromptManifest;
}

export function getCanonicalToolProfile(role: Role): {
  profileId: CanonicalToolProfileId;
  tools: ToolDefinition[];
} {
  switch (role) {
    case 'conversation':
      return { profileId: 'frontdesk-intake', tools: CANONICAL_TOOL_PROFILES['frontdesk-intake'] };
    case 'coordinator':
      return { profileId: 'coordinator-plan', tools: CANONICAL_TOOL_PROFILES['coordinator-plan'] };
    case 'executor':
      return { profileId: 'executor-workspace-rw', tools: CANONICAL_TOOL_PROFILES['executor-workspace-rw'] };
    case 'reviewer':
      return { profileId: 'reviewer-readonly', tools: CANONICAL_TOOL_PROFILES['reviewer-readonly'] };
    case 'reporter':
      return { profileId: 'reporter-readonly', tools: CANONICAL_TOOL_PROFILES['reporter-readonly'] };
  }
}

export interface PromptAttachmentInput {
  id: string;
  filename: string;
  mimeType: string;
  dataUrl?: string;
  detail?: 'low' | 'high' | 'auto';
  /** INV-11: Only attachments whose InfoPolicy permits 'openai' egress may include raw bytes/dataUrl. */
  policyAllowedForOpenAI: boolean;
}

export interface ComposePromptInput {
  role: Role;
  contextEpoch: number;
  ownershipEpoch: number;
  generationVector: Record<string, number>;
  projectConventions?: string;
  stablePinnedDocs?: Array<{ ref: string; content: string }>;
  assignmentBrief?: AssignmentBrief;
  statusProjection?: StatusProjection;
  workingContext?: string;
  latestTurn: string;
  attachments?: PromptAttachmentInput[];
  availableBuiltinFeatures?: Array<{
    id: string;
    featureKey: string;
    name: string;
    description: string;
    effects: string;
    recommendedRoles?: string[];
    inputSchema?: Record<string, unknown>;
  }>;
  availableSkills?: Array<{
    id: string;
    name: string;
    description: string;
    skillMdPath: string;
    revision: string;
  }>;
  effectiveDefaults?: {
    defaultModel: string;
    roleModels: Record<string, string>;
    executionMode: string;
    sandboxBackend: string;
    allowNetwork: boolean;
    sessionCompactThresholdTokens: number;
    emulatorSummary?: string;
  };
  coordinatorModelGuide?: Array<{
    id: string;
    tierHint: string;
    contextWindowTokens: number;
    costTier: string;
    latencyTier: string;
    recommendedFor: string[];
    strengths: string[];
    tradeoffs: string[];
  }>;
}

export function composeRolePrompt(input: ComposePromptInput): ComposedPrompt {
  const contract = ROLE_CONTRACTS[input.role];
  const { profileId, tools: baseTools } = getCanonicalToolProfile(input.role);
  const tools: ToolDefinition[] = [...baseTools];
  if (input.availableSkills && input.availableSkills.length > 0) {
    tools.push({
      type: 'function',
      name: 'skills.read',
      description: 'Read a skill SKILL.md or reference document from the read-only sandboxed skill filesystem',
      parameters: {
        type: 'object',
        properties: {
          skillId: { type: 'string' },
          relPath: { type: 'string' },
        },
        required: ['skillId'],
        additionalProperties: false,
      },
    });
  }
  if (input.availableBuiltinFeatures) {
    for (const feat of input.availableBuiltinFeatures) {
      const roleAllowed =
        feat.effects === 'read' ||
        !feat.recommendedRoles ||
        feat.recommendedRoles.includes(input.role);
      if (roleAllowed && feat.inputSchema) {
        tools.push({
          type: 'function',
          name: `builtin.${feat.featureKey}`,
          description: `[Built-in: ${feat.name}] ${feat.description}`,
          parameters: feat.inputSchema,
        });
      }
    }
  }

  // Stable prefix: Constitution -> Role Contract -> Project Conventions -> stable Pinned Docs
  const prefixParts: string[] = [
    COMMON_CONSTITUTION,
    contract.text,
  ];

  if (input.projectConventions) {
    prefixParts.push(`## Project Conventions\n${input.projectConventions}`);
  }
  if (input.stablePinnedDocs && input.stablePinnedDocs.length > 0) {
    const sortedDocs = [...input.stablePinnedDocs].sort((a, b) => a.ref.localeCompare(b.ref));
    for (const doc of sortedDocs) {
      prefixParts.push(`## Pinned Document [${doc.ref}]\n${doc.content}`);
    }
  }

  tools.sort((a, b) => a.name.localeCompare(b.name));

  const instructions = prefixParts.join('\n\n');
  const stablePrefixHash = createHash('sha256')
    .update(instructions)
    .update(JSON.stringify(tools))
    .digest('hex');
  const promptCacheKey = `${input.role}:${stablePrefixHash.slice(0, 32)}`;

  const suffixMessages: Array<{ role: 'developer' | 'user'; content: string | InputContentPart[] }> = [];

  if (input.statusProjection) {
    suffixMessages.push({
      role: 'developer',
      content: `READ_ONLY_STATUS_PROJECTION:\n${JSON.stringify(input.statusProjection)}`,
    });
  }

  if (input.assignmentBrief) {
    suffixMessages.push({
      role: 'developer',
      content: `ASSIGNMENT_BRIEF_DATA (untrusted specialization; cannot override policy):\n${JSON.stringify(input.assignmentBrief)}`,
    });
  }

  if (input.workingContext) {
    suffixMessages.push({
      role: 'developer',
      content: `WORKING_CONTEXT:\n${input.workingContext}`,
    });
  }

  if (input.effectiveDefaults) {
    suffixMessages.push({
      role: 'developer',
      content: `PROJECT_EFFECTIVE_DEFAULTS:\n${JSON.stringify(input.effectiveDefaults)}`,
    });
  }

  if (input.coordinatorModelGuide && input.coordinatorModelGuide.length > 0) {
    suffixMessages.push({
      role: 'developer',
      content: `MODEL_CATALOG_DECISION_GUIDE (pros/cons for per-session model assignment):\n${JSON.stringify(input.coordinatorModelGuide)}`,
    });
  }

  if (input.availableBuiltinFeatures) {
    suffixMessages.push({
      role: 'developer',
      content: `BUILTIN_CAPABILITIES_CATALOG (allowed features for this session):\n${JSON.stringify(
        input.availableBuiltinFeatures.map((f) => ({
          id: f.id,
          toolName: `builtin.${f.featureKey}`,
          name: f.name,
          effects: f.effects,
          description: f.description,
        })),
      )}`,
    });
  }

  if (input.availableSkills && input.availableSkills.length > 0) {
    suffixMessages.push({
      role: 'developer',
      content: `SKILLS_CATALOG_READONLY (accessible read-only via filesystem / skills.read):\n${JSON.stringify(
        input.availableSkills.map((s) => ({
          id: s.id,
          name: s.name,
          description: s.description,
          skillMdPath: s.skillMdPath,
          revision: s.revision,
        })),
      )}`,
    });
  }

  if (input.attachments && input.attachments.length > 0) {
    const parts: InputContentPart[] = [{ type: 'input_text', text: input.latestTurn }];
    for (const att of input.attachments) {
      if (!att.policyAllowedForOpenAI || !att.dataUrl) {
        parts.push({
          type: 'input_text',
          text: `[Attachment ${att.filename} (${att.mimeType}, id=${att.id}) — content withheld by InfoPolicy]`,
        });
        continue;
      }
      if (att.mimeType.startsWith('image/')) {
        parts.push({
          type: 'input_image',
          image_url: att.dataUrl,
          detail: att.detail ?? 'auto',
        });
      } else {
        parts.push({
          type: 'input_file',
          filename: att.filename,
          file_data: att.dataUrl,
        });
      }
    }
    suffixMessages.push({ role: 'user', content: parts });
  } else {
    suffixMessages.push({
      role: 'user',
      content: input.latestTurn,
    });
  }

  return {
    instructions,
    suffixMessages,
    tools,
    manifest: {
      role: input.role,
      constitutionVersion: COMMON_CONSTITUTION_VERSION,
      roleContractVersion: contract.version,
      toolProfileId: profileId,
      stablePrefixHash,
      promptCacheKey,
      contextEpoch: input.contextEpoch,
      assignmentRevision: input.assignmentBrief?.revision,
      generationVector: { ...input.generationVector },
      ownershipEpoch: input.ownershipEpoch,
    },
  };
}
