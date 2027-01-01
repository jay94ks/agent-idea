import { createHash } from 'node:crypto';
import type { Clock, EffectRecord, FenceVector, Role } from '@agent-idea/contracts';
import type { SqliteStore } from '@agent-idea/persistence';
import { type CurrentAuthoritySnapshot, validateDispatchFences } from './fences.js';

export interface EffectAdapter {
  executeSyncHandoff(op: EffectRecord): { accepted: boolean; immediateOutcome?: 'SUCCEEDED' | 'FAILED' | 'UNKNOWN'; result?: unknown };
  requestCancel?(operationId: string): boolean;
}

export class FakeEffectAdapter implements EffectAdapter {
  public dispatchedOps: EffectRecord[] = [];
  public cancelRequests: string[] = [];
  public nextOutcome: 'SUCCEEDED' | 'FAILED' | 'UNKNOWN' = 'SUCCEEDED';

  executeSyncHandoff(op: EffectRecord): {
    accepted: boolean;
    immediateOutcome?: 'SUCCEEDED' | 'FAILED' | 'UNKNOWN';
    result?: unknown;
  } {
    this.dispatchedOps.push({ ...op });
    return {
      accepted: true,
      immediateOutcome: this.nextOutcome,
      result: { ok: this.nextOutcome === 'SUCCEEDED' },
    };
  }

  requestCancel(operationId: string): boolean {
    this.cancelRequests.push(operationId);
    return true;
  }
}

export interface PrepareEffectInput {
  operationId: string;
  projectId: string;
  executionId: string;
  sessionId: string;
  role: Role;
  scopeId: string;
  target: string;
  args: unknown;
  fence: FenceVector;
  idempotencyKey?: string;
}

export class EffectGateway {
  private effects = new Map<string, EffectRecord>();

  constructor(
    private readonly adapter: EffectAdapter,
    private readonly clock: Clock,
    private readonly getAuthority: () => CurrentAuthoritySnapshot,
    private readonly store?: SqliteStore,
  ) {}

  restoreFromStore(projectId: string): void {
    if (!this.store) return;
    for (const eff of this.store.loadEffectRecords(projectId)) {
      this.effects.set(eff.operationId, eff);
    }
  }

  prepareEffect(input: PrepareEffectInput): { ok: boolean; effect?: EffectRecord; reason?: string } {
    // INV-07: Only executor (or controller-authorized integration) may prepare workspace/external effects
    if (input.role !== 'executor') {
      return { ok: false, reason: `ROLE_NOT_AUTHORIZED_FOR_EFFECT:${input.role}` };
    }

    const fenceCheck = validateDispatchFences(
      input.fence,
      input.scopeId,
      input.executionId,
      input.sessionId,
      this.getAuthority(),
    );
    if (!fenceCheck.valid) {
      return { ok: false, reason: fenceCheck.reason };
    }

    const record: EffectRecord = {
      operationId: input.operationId,
      projectId: input.projectId,
      executionId: input.executionId,
      targetHash: sha256(input.target),
      argsHash: sha256(JSON.stringify(input.args ?? null)),
      safetyEpoch: input.fence.safetyEpoch,
      ownershipEpoch: input.fence.ownershipEpoch,
      executionEpoch: input.fence.executionEpoch,
      idempotencyKey: input.idempotencyKey,
      state: 'PREPARED',
      updatedAt: this.clock.now(),
    };

    this.effects.set(record.operationId, record);
    this.store?.saveEffectRecord(record);
    return { ok: true, effect: record };
  }

  authorizeDispatch(
    operationId: string,
    scopeId: string,
    sessionId: string,
    fence: FenceVector,
  ): { ok: boolean; reason?: string } {
    const eff = this.effects.get(operationId);
    if (!eff) return { ok: false, reason: 'EFFECT_NOT_FOUND' };
    if (eff.state !== 'PREPARED') {
      return { ok: false, reason: `INVALID_EFFECT_STATE:${eff.state}` };
    }

    const fenceCheck = validateDispatchFences(
      fence,
      scopeId,
      eff.executionId,
      sessionId,
      this.getAuthority(),
    );
    if (!fenceCheck.valid) {
      eff.state = 'CANCELLED_BEFORE_DISPATCH';
      eff.updatedAt = this.clock.now();
      this.store?.saveEffectRecord(eff);
      return { ok: false, reason: fenceCheck.reason };
    }

    eff.state = 'DISPATCH_AUTHORIZED';
    eff.updatedAt = this.clock.now();
    this.store?.saveEffectRecord(eff);
    return { ok: true };
  }

  /**
   * Serializes final fence validation + synchronous transport handoff against control admission (INV-01).
   */
  dispatchEffect(
    operationId: string,
    scopeId: string,
    sessionId: string,
    fence: FenceVector,
  ): EffectRecord {
    const eff = this.effects.get(operationId);
    if (!eff) {
      throw new Error(`Effect ${operationId} not found`);
    }

    if (eff.state !== 'DISPATCH_AUTHORIZED') {
      if (eff.state === 'PREPARED') {
        eff.state = 'CANCELLED_BEFORE_DISPATCH';
        eff.updatedAt = this.clock.now();
        this.store?.saveEffectRecord(eff);
      }
      return eff;
    }

    // Final check at synchronous dispatch boundary (INV-01)
    const fenceCheck = validateDispatchFences(
      fence,
      scopeId,
      eff.executionId,
      sessionId,
      this.getAuthority(),
    );
    if (!fenceCheck.valid) {
      eff.state = 'CANCELLED_BEFORE_DISPATCH';
      eff.outcome = { cancelledReason: fenceCheck.reason };
      eff.updatedAt = this.clock.now();
      this.store?.saveEffectRecord(eff);
      return eff;
    }

    eff.state = 'DISPATCHED';
    eff.updatedAt = this.clock.now();
    this.store?.saveEffectRecord(eff);

    const handoff = this.adapter.executeSyncHandoff(eff);
    if (!handoff.accepted) {
      eff.state = 'FAILED';
    } else if (handoff.immediateOutcome) {
      eff.state = handoff.immediateOutcome;
    } else {
      eff.state = 'UNKNOWN';
    }
    eff.outcome = handoff.result;
    eff.updatedAt = this.clock.now();
    this.store?.saveEffectRecord(eff);
    return eff;
  }

  revokePostHandoff(operationId: string): EffectRecord | undefined {
    const eff = this.effects.get(operationId);
    if (!eff) return undefined;

    if (eff.state === 'PREPARED' || eff.state === 'DISPATCH_AUTHORIZED') {
      eff.state = 'CANCELLED_BEFORE_DISPATCH';
      eff.updatedAt = this.clock.now();
      this.store?.saveEffectRecord(eff);
      return eff;
    }

    if (eff.state === 'DISPATCHED' || eff.state === 'UNKNOWN') {
      this.adapter.requestCancel?.(operationId);
      eff.state = 'CANCEL_REQUESTED';
      eff.updatedAt = this.clock.now();
      this.store?.saveEffectRecord(eff);
    }

    return eff;
  }

  getEffect(operationId: string): EffectRecord | undefined {
    return this.effects.get(operationId);
  }
}

function sha256(val: string): string {
  return createHash('sha256').update(val).digest('hex');
}
