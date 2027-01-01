import type { SessionEnvelope } from '@agent-idea/contracts';

export interface HandoffManifest {
  handoffId: string;
  scopeId: string;
  fromCoordinatorId: string;
  toCoordinatorId: string;
  previousOwnershipEpoch: number;
  newOwnershipEpoch?: number;
  durableCursorH: number;
  cutoverCursorC?: number;
  unresolvedRequestIds: string[];
  status: 'PREPARED' | 'ACKNOWLEDGED' | 'COMMITTED' | 'ABORTED';
}

export class OwnershipTransferManager {
  private manifests = new Map<string, HandoffManifest>(); // scopeId -> active handoff
  private catchUpBuffers = new Map<string, SessionEnvelope[]>();
  private currentOwners = new Map<string, { coordinatorId: string; epoch: number }>();

  registerInitialOwner(scopeId: string, coordinatorId: string, epoch = 1): void {
    this.currentOwners.set(scopeId, { coordinatorId, epoch });
  }

  prepareHandoff(
    handoffId: string,
    scopeId: string,
    fromCoordinatorId: string,
    toCoordinatorId: string,
    durableCursorH: number,
    unresolvedRequestIds: string[],
  ): HandoffManifest {
    const cur = this.currentOwners.get(scopeId);
    if (!cur || cur.coordinatorId !== fromCoordinatorId) {
      throw new Error(`NOT_CURRENT_OWNER:${fromCoordinatorId}`);
    }
    const manifest: HandoffManifest = {
      handoffId,
      scopeId,
      fromCoordinatorId,
      toCoordinatorId,
      previousOwnershipEpoch: cur.epoch,
      durableCursorH,
      unresolvedRequestIds: [...unresolvedRequestIds],
      status: 'PREPARED',
    };
    this.manifests.set(scopeId, manifest);
    this.catchUpBuffers.set(scopeId, []);
    return manifest;
  }

  acknowledgeHandoff(scopeId: string, successorId: string): void {
    const m = this.manifests.get(scopeId);
    if (!m || m.toCoordinatorId !== successorId || m.status !== 'PREPARED') {
      throw new Error(`INVALID_HANDOFF_ACK:${scopeId}`);
    }
    m.status = 'ACKNOWLEDGED';
  }

  bufferDuringHandoff(scopeId: string, envelope: SessionEnvelope): void {
    const buf = this.catchUpBuffers.get(scopeId);
    if (buf) {
      buf.push(envelope);
    }
  }

  /**
   * Atomically commits ownership transfer and returns deduplicated (h, c] + post-cutover arrivals (RUNTIME.md §3.2).
   */
  commitCutover(
    scopeId: string,
    cutoverCursorC: number,
    journalWindow: Array<{ seq: number; envelope: SessionEnvelope }>,
  ): { newEpoch: number; replayEnvelopes: SessionEnvelope[] } {
    const m = this.manifests.get(scopeId);
    if (!m || m.status !== 'ACKNOWLEDGED') {
      throw new Error(`HANDOFF_NOT_ACKNOWLEDGED:${scopeId}`);
    }
    const newEpoch = m.previousOwnershipEpoch + 1;
    m.cutoverCursorC = cutoverCursorC;
    m.newOwnershipEpoch = newEpoch;
    m.status = 'COMMITTED';
    this.currentOwners.set(scopeId, { coordinatorId: m.toCoordinatorId, epoch: newEpoch });

    const seen = new Set<string>();
    const replayEnvelopes: SessionEnvelope[] = [];

    for (const item of journalWindow) {
      if (item.seq > m.durableCursorH && item.seq <= cutoverCursorC) {
        if (!seen.has(item.envelope.id)) {
          seen.add(item.envelope.id);
          replayEnvelopes.push(item.envelope);
        }
      }
    }

    const buffered = this.catchUpBuffers.get(scopeId) ?? [];
    for (const env of buffered) {
      if (!seen.has(env.id)) {
        seen.add(env.id);
        replayEnvelopes.push(env);
      }
    }
    this.catchUpBuffers.delete(scopeId);

    return { newEpoch, replayEnvelopes };
  }

  validateOwnerProposal(scopeId: string, coordinatorId: string, claimedEpoch: number): boolean {
    const cur = this.currentOwners.get(scopeId);
    if (!cur) return false;
    return cur.coordinatorId === coordinatorId && cur.epoch === claimedEpoch;
  }
}
