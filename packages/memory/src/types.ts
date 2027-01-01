export type KnowledgeKind =
  | 'episodic'
  | 'semantic'
  | 'procedural'
  | 'domain'
  | 'project'
  | 'social'
  | 'norm'
  | 'preference'
  | 'self_observation'
  | 'prospective';

export type Validity = 'active' | 'historical' | 'superseded' | 'invalidated' | 'unverified';

export interface MemoryEntry {
  id: string;
  kind: KnowledgeKind;
  content: string;
  scope: { projectId: string; agentId?: string; domain?: string; userScope?: string };
  sourceRefs: string[];
  evidenceKind: 'observed' | 'reported' | 'inferred' | 'hypothesis';
  validity: Validity;
  confidence: number;
  significance: number;
  retentionClass: string;
  createdAt: number;
  expiresAt?: number;
  supersededBy?: string;
  applicableWhen: string[];
  counterexamples: string[];
  memoryRevision: number;
  derivedFromRefs: string[];
  falsificationConditions: string[];
}

export interface MemoryCommit {
  id: string;
  parentIds: string[];
  agentId: string;
  contextEpoch: number;
  observedThrough: string;
  patchRef: string;
  resultingHeadRef: string;
  relatedExecutionIds: string[];
  sourceRefs: string[];
}

export type PatchOp =
  | 'ADD'
  | 'UPDATE'
  | 'MERGE'
  | 'COMPRESS'
  | 'DEACTIVATE'
  | 'FORGET'
  | 'PURGE'
  | 'DERIVATION_INVALIDATE'
  | 'PROMOTE';

export interface MemoryPatch {
  id: string;
  agentId: string;
  baseHead: string;
  contextEpoch: number;
  generationVector: Record<string, number>;
  observedThrough: string;
  operations: Array<{
    op: PatchOp;
    targetIds: string[];
    entry?: MemoryEntry;
    sourceRefs: string[];
  }>;
}

export interface Association {
  memoryId: string;
  cue: string;
  scope: string;
  sensitivity: number;
  supportCount: number;
  counterEvidenceCount: number;
  lastUpdatedAt: number;
}

export type RubricLabel = 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH';

export interface CognitiveSignal {
  memoryValidityEpoch: number;
  sourceMemoryRevisions: Array<{ id: string; revision: number }>;
  id: string;
  type: 'RECALL' | 'INTUITION' | 'ATTENTION' | 'REMINDER' | 'ASSOCIATION' | 'PATTERN' | 'CONTRADICTION';
  contextEpoch: number;
  generationVector: Record<string, number>;
  content: string;
  sourceRefs: string[];
  relevance: number;
  confidence: number;
  expectedUtility: number;
  novelty: number;
  expiresAt: number;
  authority: 'advisory';
}
