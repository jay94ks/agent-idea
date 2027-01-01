import type { Clock, MessageKind, SessionEnvelope } from '@agent-idea/contracts';
import type { ResourceWaitGraph } from './wait-graph.js';

export interface MailboxConfig {
  ordinaryCapacity?: number;
  reservedReplySlots?: number;
  reservedControlSlots?: number;
}

export interface SendResult {
  delivered: boolean;
  deduplicated?: boolean;
  reason?: string;
}

interface PendingWait {
  correlationId: string;
  actorId: string;
  releasedResources: string[];
  resolve: (env: SessionEnvelope) => void;
  reject: (err: Error) => void;
}

export class MessageRouter {
  private readonly ordinaryCap: number;
  private readonly replyCap: number;
  private readonly controlCap: number;

  private ordinaryBoxes = new Map<string, SessionEnvelope[]>();
  private replyBoxes = new Map<string, SessionEnvelope[]>();
  private controlBoxes = new Map<string, SessionEnvelope[]>();
  private recipientSeq = new Map<string, number>();
  private seenIds = new Set<string>();
  private pendingWaits = new Map<string, PendingWait>();
  private onRunnable?: (sessionId: string) => void;

  constructor(
    private readonly clock: Clock,
    private readonly waitGraph?: ResourceWaitGraph,
    config: MailboxConfig = {},
    onRunnable?: (sessionId: string) => void,
  ) {
    this.ordinaryCap = config.ordinaryCapacity ?? 32;
    this.replyCap = config.reservedReplySlots ?? 16;
    this.controlCap = config.reservedControlSlots ?? 16;
    this.onRunnable = onRunnable;
  }

  send(
    authenticatedSenderId: string,
    to: string,
    kind: MessageKind,
    payload: unknown,
    options: {
      id: string;
      correlationId?: string;
      replyTo?: string;
      deadline?: number;
      generationVector?: Record<string, number>;
    },
  ): SendResult {
    if (this.seenIds.has(options.id)) {
      return { delivered: true, deduplicated: true };
    }

    const seq = (this.recipientSeq.get(to) ?? 0) + 1;
    const envelope: SessionEnvelope = {
      id: options.id,
      from: authenticatedSenderId, // Controller-authenticated sender
      to,
      recipientSequence: seq,
      correlationId: options.correlationId,
      replyTo: options.replyTo,
      deadline: options.deadline,
      generationVector: options.generationVector ?? {},
      kind,
      payload,
    };

    const isControl =
      kind === 'STOP' ||
      kind === 'LEASE_REVOKED' ||
      kind === 'REFORM_NOTICE' ||
      kind === 'CHECKPOINT_REQUEST';

    if (isControl) {
      const box = this.getOrCreateBox(this.controlBoxes, to);
      if (box.length >= this.controlCap) {
        return { delivered: false, reason: 'CONTROL_MAILBOX_FULL' };
      }
      this.seenIds.add(envelope.id);
      this.recipientSeq.set(to, seq);
      box.push(envelope);
      this.onRunnable?.(to);
      return { delivered: true };
    }

    // Check if this is a correlated reply to a waiting actor (INV-06: bypasses full ordinary mailbox)
    if (options.correlationId && this.pendingWaits.has(options.correlationId)) {
      const replyBox = this.getOrCreateBox(this.replyBoxes, to);
      if (replyBox.length >= this.replyCap) {
        return { delivered: false, reason: 'REPLY_MAILBOX_FULL' };
      }
      this.seenIds.add(envelope.id);
      this.recipientSeq.set(to, seq);
      replyBox.push(envelope);

      const wait = this.pendingWaits.get(options.correlationId)!;
      this.pendingWaits.delete(options.correlationId);
      wait.resolve(envelope);
      this.onRunnable?.(to);
      return { delivered: true };
    }

    const box = this.getOrCreateBox(this.ordinaryBoxes, to);
    if (box.length >= this.ordinaryCap) {
      return { delivered: false, reason: 'ORDINARY_MAILBOX_FULL' };
    }

    this.seenIds.add(envelope.id);
    this.recipientSeq.set(to, seq);
    box.push(envelope);
    this.onRunnable?.(to);
    return { delivered: true };
  }

  /**
   * Releases held model/resource permits while waiting for a peer reply (INV-06).
   */
  awaitReply(
    actorId: string,
    correlationId: string,
    timeoutMs?: number,
  ): Promise<SessionEnvelope> {
    if (this.pendingWaits.size >= this.replyCap) {
      return Promise.reject(new Error('REPLY_RESERVATION_CAPACITY_EXHAUSTED'));
    }

    const releasedResources = this.waitGraph?.releaseAllHeldBy(actorId) ?? [];

    return new Promise<SessionEnvelope>((resolve, reject) => {
      let timer: ReturnType<Clock['setTimeout']> | undefined;
      const cleanup = () => {
        if (timer) this.clock.clearTimeout(timer);
      };

      this.pendingWaits.set(correlationId, {
        correlationId,
        actorId,
        releasedResources,
        resolve: (env) => {
          cleanup();
          resolve(env);
        },
        reject: (err) => {
          cleanup();
          reject(err);
        },
      });

      if (timeoutMs !== undefined) {
        timer = this.clock.setTimeout(() => {
          if (this.pendingWaits.has(correlationId)) {
            this.pendingWaits.delete(correlationId);
            reject(new Error(`REPLY_TIMEOUT:${correlationId}`));
          }
        }, timeoutMs);
      }
    });
  }

  cancelWaitsForActor(actorId: string, reason = 'ACTOR_STOPPED'): void {
    for (const [corrId, wait] of [...this.pendingWaits.entries()]) {
      if (wait.actorId === actorId) {
        this.pendingWaits.delete(corrId);
        wait.reject(new Error(reason));
      }
    }
  }

  drainControl(sessionId: string): SessionEnvelope[] {
    const box = this.controlBoxes.get(sessionId);
    if (!box || box.length === 0) return [];
    const items = [...box];
    box.length = 0;
    return items;
  }

  drainReplies(sessionId: string): SessionEnvelope[] {
    const box = this.replyBoxes.get(sessionId);
    if (!box || box.length === 0) return [];
    const items = [...box];
    box.length = 0;
    return items;
  }

  drainOrdinary(sessionId: string): SessionEnvelope[] {
    const box = this.ordinaryBoxes.get(sessionId);
    if (!box || box.length === 0) return [];
    const items = [...box];
    box.length = 0;
    return items;
  }

  getOrdinaryDepth(sessionId: string): number {
    return this.ordinaryBoxes.get(sessionId)?.length ?? 0;
  }

  /** A scoped dispatcher must leave unrelated mail in its original order. */
  takeOrdinary(sessionId: string, id: string): SessionEnvelope | undefined {
    const box = this.ordinaryBoxes.get(sessionId);
    const index = box?.findIndex(message => message.id === id) ?? -1;
    return index < 0 ? undefined : box?.splice(index, 1)[0];
  }

  private getOrCreateBox(map: Map<string, SessionEnvelope[]>, id: string): SessionEnvelope[] {
    let box = map.get(id);
    if (!box) {
      box = [];
      map.set(id, box);
    }
    return box;
  }
}
