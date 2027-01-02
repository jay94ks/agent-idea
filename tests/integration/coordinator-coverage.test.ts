import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MilestoneRecord } from '@agent-idea/contracts';
import { OpenAIResponsesProvider, type ToolCallItem } from '@agent-idea/model-openai';
import type { ProjectRuntime } from '@agent-idea/runtime';
import { BackendIpcHandler } from '../../apps/backend/src/ipc-server.js';
import { requestDecision } from '../../apps/backend/src/desk-decisions.js';

const projectId = 'plan-coverage';
type Turn = { role: string; maxRounds: number; workingContext: string; latestTurn: string; planScope?: Set<string> };
type Backend = {
  credentials: { openai: string | null };
  runtimes: Map<string, { runtime: ProjectRuntime }>;
  projectMessages: Map<string, object[]>;
  runLiveProjectPipeline(id: string): Promise<void>;
  runLiveRoleSession(params: Turn): Promise<unknown>;
};
const cleanup: Array<() => void> = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
  vi.restoreAllMocks();
});
const tool = (name: string, callId: string, args: object): ToolCallItem =>
  ({ name, callId, argumentsJson: JSON.stringify(args), parsedArguments: args });

async function fixture(followup: ToolCallItem[] = []) {
  vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Network forbidden'));
  const dir = mkdtempSync(join(tmpdir(), 'plan-coverage-'));
  const targetDir = mkdtempSync(join(tmpdir(), 'plan-source-'));
  const h = new BackendIpcHandler(dir);
  const backend = h as unknown as Backend;
  cleanup.push(() => {
    backend.credentials.openai = null;
    h.shutdown();
    for (const path of [dir, targetDir]) rmSync(path, { recursive: true, force: true });
  });
  expect((await h.handle({ id: 'open', type: 'PROJECT_OPEN_FOLDER', projectId, name: projectId, targetDir })).ok).toBe(true);
  const runtime = backend.runtimes.get(projectId)!.runtime;
  const calls = vi.spyOn(backend, 'runLiveRoleSession');
  const messages: object[] = [];
  backend.projectMessages.set(projectId, messages);
  let planningTurns = 0;
  const responses: string[] = [];
  vi.spyOn(OpenAIResponsesProvider.prototype, 'runTurn').mockImplementation(async function* (request) {
    const offers = (name: string) => request.tools?.some(t => t.name === name);
    let toolCalls: ToolCallItem[] = [];
    if (offers('plan.propose')) {
      if (++planningTurns === 2) toolCalls = followup;
      for (const row of request.input) if ('type' in row && row.type === 'function_call_output') responses.push(row.output);
    } else if (offers('review.submit_verdict') && !request.input.some(row => 'type' in row)) {
      toolCalls = [tool('review.submit_verdict', 'verdict', { verdict: 'PASS', summary: 'Checked' })];
    }
    yield { type: 'completed' as const, responseId: 'fixture', outputText: 'fixture', toolCalls };
  });
  backend.credentials.openai = 'fixture-no-network';
  const checklist = async (id: string, generation = 1) => {
    const reasonId = 'source-' + id;
    messages.push({ id: reasonId, role: 'user', text: 'Request for ' + id, timestamp: generation });
    await runtime.commitDurableMutation('seed-' + id, id, 'CHECKLIST_COMMITTED', 'controller', {
      checklist: { id, subject: 'Check ' + id, generation, reasonId, state: generation > 1 ? 'REFORM' : 'NEW' },
    });
  };
  const milestone = (id: string, target: string, fields: Partial<MilestoneRecord> = {}) =>
    runtime.commitDurableMutation('seed-ms-' + id, id, 'MILESTONE_UPSERTED', 'controller', {
      milestone: { id, state: 'PLANNED', revision: 1, ownerCoordinatorId: 'coord-' + projectId, ownershipEpoch: 1,
        workGroupId: 'wg-main', targetChecklistGenerations: { [target]: 1 }, dependencyIds: [], ...fields },
    });
  return { runtime, checklist, milestone, responses, run: () => backend.runLiveProjectPipeline(projectId),
    turns: (role: string) => calls.mock.calls.map(([turn]) => turn).filter(t => t.role === role) };
}

describe('Coordinator coverage after recovery (D-4.64)', () => {
  it('fills the uncovered REFORM generation despite an unrelated runnable FAILED retry and rejects reused IDs', async () => {
    const { checklist, milestone, runtime, run, turns, responses } = await fixture([
      tool('plan.propose', 'collision', { proposal: { milestones: [{ id: 'retry', checklistIds: ['revised'] }] } }),
      tool('plan.propose', 'outside', { proposal: { id: 'replace', checklistIds: ['unrelated'] } }),
      tool('plan.propose', 'current', { proposal: { id: 'fresh', checklistIds: ['revised'] } }),
    ]);
    await checklist('unrelated');
    await checklist('revised', 17);
    await milestone('retry', 'unrelated', { state: 'FAILED', liveAttemptCount: 1, reviewVerdict: 'PARTIAL' });
    await milestone('previous', 'revised', { state: 'SUCCEEDED', targetChecklistGenerations: { revised: 16 } });
    await run();
    const plans = turns('coordinator');
    expect(plans).toHaveLength(2);
    expect(plans[1]!.maxRounds).toBe(4);
    expect([...plans[1]!.planScope!]).toEqual(['revised']);
    expect(plans[1]!.latestTurn).toContain('revised (gen=17');
    expect(plans[1]!.latestTurn).not.toContain('unrelated');
    expect(plans[1]!.workingContext).toContain('Request for revised');
    expect(plans[1]!.workingContext).not.toContain('Request for unrelated');
    expect(responses.join(' ')).toContain('PLAN_REQUIRES_NEW_MILESTONE_IDS');
    expect(responses.join(' ')).toContain('DESK_DECISION_REQUIRED');
    const state = runtime.getState();
    expect(state.milestones.replace).toBeUndefined();
    expect(state.milestones.previous?.targetChecklistGenerations).toEqual({ revised: 16 });
    expect(state.milestones.retry).toMatchObject({ targetChecklistGenerations: { unrelated: 1 }, liveAttemptCount: 2 });
    expect(state.milestones.fresh).toMatchObject({ targetChecklistGenerations: { revised: 17 }, state: 'SUCCEEDED' });
    expect(state.checklists.revised?.state).toBe('DONE');
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });

  it('charges no follow-up for a current plan waiting on its dependency', async () => {
    const { checklist, milestone, runtime, run, turns } = await fixture();
    await checklist('first');
    await checklist('second', 17);
    await milestone('root', 'first');
    await milestone('downstream', 'second', { targetChecklistGenerations: { second: 17 }, dependencyIds: ['root'] });
    await run();
    expect(turns('coordinator')).toHaveLength(1);
    expect(runtime.getState().milestones.downstream?.state).toBe('SUCCEEDED');
  });

  it('keeps the one all-missing fallback, excludes held, stopped and exhausted targets and reports remaining gaps', async () => {
    const { checklist, milestone, runtime, run, turns } = await fixture();
    for (const id of ['first', 'second', 'held', 'protected', 'paused', 'spent']) await checklist(id);
    await milestone('hold', 'protected');
    await milestone('terminal', 'spent', { state: 'FAILED', liveAttemptCount: 2 });
    await requestDecision(runtime, runtime.getState(), 'source-held', {
      kind: 'approval', title: 'Continue?', targets: [{ kind: 'checklist', id: 'held' }, { kind: 'milestone', id: 'hold' }],
    }, 1);
    await runtime.admitStopControl('paused');
    await run();
    const plans = turns('coordinator');
    expect(plans).toHaveLength(2);
    expect([...plans[1]!.planScope!]).toEqual(['first', 'second']);
    expect(turns('executor')).toHaveLength(0);
    expect(turns('reporter')[0]!.workingContext).toContain('Missing current plan: first gen=1, second gen=1');
    expect(runtime.getState().milestones.hold?.state).toBe('PLANNED');
    expect(runtime.getState().milestones.terminal?.liveAttemptCount).toBe(2);
  });
});
