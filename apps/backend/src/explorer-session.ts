import { createHash } from 'node:crypto';
import type { ProjectRuntime } from '@agent-idea/runtime';
import type { ModelProvider } from '@agent-idea/model-openai';
import { z } from 'zod';
import { buildExplorerTurn, ExplorerInputSchema, parseExplorerResult } from './explorer-agent.js';

type Input = z.infer<typeof ExplorerInputSchema>;
type Usage = { inputTokens: number; outputTokens: number };
type Session = Pick<Input, 'modelId' | 'trigger' | 'focus'> & {
  origin?: 'coordinator' | 'automatic';
  requestId: string;
  timestamp: number;
  usage?: Usage;
  result: ReturnType<typeof parseExplorerResult>;
};
type Active = {
  automatic: boolean;
  requestId: string;
  controller: AbortController;
  current: () => boolean;
  abandon: () => void;
};
type Outcome = { error: string } | { data: ReturnType<ExplorerSessions['state']> };
export type Consultation = { modelId: string; current: () => boolean; used: boolean };

function revision(runtime: ProjectRuntime) {
  const s = runtime.getState();
  return JSON.stringify([s.runtimeEpoch, s.safetyEpoch, s.ownershipEpochs, s.revokedSessions, s.stoppedScopes,
    Object.values(s.checklists).map(c => [c.id, c.generation, c.reasonId, c.state]),
    Object.values(s.milestones).map(m => [m.id, m.revision, m.state])]);
}

// Results are intentionally session-local. Only the existing work reservation survives restart.
export class ExplorerSessions {
  private readonly permissions = new WeakMap<ProjectRuntime, { modelId: string }>();
  private readonly active = new Map<string, Active>();
  private readonly latest = new Map<string, { session: Session; revision: string }>();

  setCoordinator(projectId: string, runtime: ProjectRuntime, modelId: string | null) {
    if (modelId) this.permissions.set(runtime, { modelId });
    else this.permissions.delete(runtime);
    const job = this.active.get(projectId);
    if (job?.automatic) job.controller.abort('EXPLORER_CANCELLED');
  }

  // Share a single allowance across all planning passes. Re-enabling creates a
  // different grant even when the user selected the same model.
  beginPlanning(runtime: ProjectRuntime): Consultation | undefined {
    const grant = this.permissions.get(runtime);
    if (!grant) return;
    return { modelId: grant.modelId, used: false, current: () => this.permissions.get(runtime) === grant };
  }

  state(projectId: string, runtime: ProjectRuntime) {
    const previous = this.latest.get(projectId);
    if (previous && previous.revision !== revision(runtime)) this.latest.delete(projectId);
    const active = this.active.get(projectId);
    if (active && !active.current()) active.controller.abort('EXPLORER_STALE');
    return { running: !!active, requestId: active?.requestId, session: this.latest.get(projectId)?.session,
      coordinatorModelId: this.permissions.get(runtime)?.modelId };
  }

  cancel(projectId: string, requestId: string): boolean {
    const job = this.active.get(projectId);
    if (!job || job.requestId !== requestId) return false;
    job.controller.abort('EXPLORER_CANCELLED');
    return true;
  }

  resetGuidance(projectId: string) {
    this.latest.delete(projectId);
    this.active.get(projectId)?.controller.abort('EXPLORER_STALE');
  }

  invalidate(projectId?: string) {
    for (const [id, job] of this.active) {
      if ((!projectId || id === projectId) && !job.current()) job.controller.abort('EXPLORER_STALE');
    }
  }

  shutdown() {
    for (const job of this.active.values()) job.abandon();
    this.active.clear();
    this.latest.clear();
  }

  async run(projectId: string, runtime: ProjectRuntime, requestId: string, input: Input,
    provider: ModelProvider, allowed: () => boolean, notify: () => void, now: () => number, guidance?: string,
    origin?: Session['origin']): Promise<Outcome> {
    if (this.active.has(projectId)) return { error: 'EXPLORER_BUSY' };
    const initial = revision(runtime);
    const current = () => allowed() && !runtime.getState().stoppedScopes.includes('*') && revision(runtime) === initial;
    if (!current()) return { error: 'EXPLORER_STALE' };
    const turn = buildExplorerTurn(input);
    if (guidance) turn.input.unshift({ role: 'user', content: guidance });
    const reservationId = 'explorer-' + createHash('sha256').update(JSON.stringify([projectId, requestId])).digest('hex');
    if (runtime.budget.hasReservation(reservationId)) return { error: 'EXPLORER_DUPLICATE' };
    // Bytes conservatively cover the bounded prompt, plus framing and the capped response.
    const tokens = Buffer.byteLength(JSON.stringify(turn)) + 512 + 2048;
    const reservation = runtime.budget.reserve({ reservationId, projectId, lane: 'WORK', tokens,
      workGroupId: 'explorer-' + projectId, executionId: reservationId });
    if (!reservation.granted) return { error: 'EXPLORER_BUDGET' };
    const controller = new AbortController();
    const { signal } = controller;
    this.active.set(projectId, { requestId, controller, current, automatic: !!origin, abandon: () => {
      controller.abort('EXPLORER_CANCELLED');
      runtime.budget.settle(reservationId, undefined, false);
    } });
    this.latest.delete(projectId);
    let usage: Usage | undefined;
    const timeout = setTimeout(() => controller.abort('EXPLORER_TIMEOUT'), 60_000);
    timeout.unref();
    const cancelled = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    const read = async () => {
      for await (const event of provider.runTurn({ ...turn, disableRetries: true }, signal)) {
        signal.throwIfAborted();
        if (!current()) throw new Error('EXPLORER_STALE');
        if (event.type === 'usage') {
          const { inputTokens, outputTokens } = event;
          if (![inputTokens, outputTokens].every(x => Number.isSafeInteger(x) && x >= 0)) throw new Error();
          usage = { inputTokens, outputTokens };
        } else if (event.type === 'completed' && !event.toolCalls.length) {
          return parseExplorerResult(event.outputText);
        } else if (event.type === 'incomplete' && ['max_tokens', 'max_output_tokens', 'length'].includes(event.reason)) {
          throw new Error('EXPLORER_OUTPUT_LIMIT');
        } else if (event.type === 'error') {
          throw new Error('EXPLORER_PROVIDER_ERROR');
        } else if (event.type !== 'text_delta' && event.type !== 'text_done') {
          throw new Error('EXPLORER_FAILED');
        }
      }
      throw new Error('EXPLORER_FAILED');
    };
    try {
      notify();
      const result = await Promise.race([read(), cancelled]);
      signal.throwIfAborted();
      if (!current()) return { error: 'EXPLORER_STALE' };
      const { modelId, trigger, focus } = input;
      this.latest.set(projectId, { revision: initial,
        session: { requestId, timestamp: now(), modelId, trigger, focus, usage, result, origin } });
    } catch (err) {
      if (signal.aborted) return { error: String(signal.reason) };
      if (!current()) return { error: 'EXPLORER_STALE' };
      const safe = ['INVALID_EXPLORER_RESULT', 'EXPLORER_OUTPUT_LIMIT', 'EXPLORER_PROVIDER_ERROR'];
      return { error: err instanceof Error && safe.includes(err.message) ? err.message : 'EXPLORER_FAILED' };
    } finally {
      clearTimeout(timeout);
      if (this.active.delete(projectId)) {
        const actual = usage ? usage.inputTokens + usage.outputTokens : undefined;
        runtime.budget.settle(reservationId, actual, actual !== undefined);
        notify();
      }
    }
    return { data: this.state(projectId, runtime) };
  }
}
