import type { DeskRequest, DeskTarget } from '@agent-idea/contracts';
import type { ProjectDomainState } from './project-runtime.js';

export function deskTargetCurrent(state: ProjectDomainState, target: DeskTarget): boolean {
  const entries = Object.entries(target.generations);
  if (!entries.length || entries.some(([id, gen]) => {
    const c = state.checklists[id];
    return !c || c.generation !== gen || ['CANCELLED', 'ARCHIVED'].includes(c.state);
  })) return false;
  if (target.kind === 'checklist') return true;
  const m = state.milestones[target.id];
  return !!m && m.revision === target.revision && m.ownershipEpoch === target.ownershipEpoch &&
    !['CANCELLED', 'SUPERSEDED'].includes(m.state) &&
    Object.keys(m.targetChecklistGenerations).length === entries.length &&
    entries.every(([id, gen]) => m.targetChecklistGenerations[id] === gen);
}

export function deskApproved(request: DeskRequest): boolean {
  return request.response?.decision === 'answer' || request.response?.decision === 'approve';
}

export type DeskHold = { pendingDecisionIds?: string[]; rejectedDecisionIds?: string[] };

/** Conditions decorate the current generation. They never overwrite a workflow state or review verdict. */
export function deskConditions(state: ProjectDomainState) {
  const checklists = new Map<string, DeskHold>();
  const milestones = new Map<string, DeskHold>();
  // Exclude protected plans from automatic replacement, even under fresh milestone IDs.
  const protectedPlans = new Set<string>();
  function add(map: Map<string, DeskHold>, id: string, request: DeskRequest) {
    const hold = map.get(id) ?? {};
    const ids = request.response ? 'rejectedDecisionIds' : 'pendingDecisionIds';
    const conditions = hold[ids] ??= [];
    if (!conditions.includes(request.id)) conditions.push(request.id);
    map.set(id, hold);
  }
  for (const request of Object.values(state.deskRequests ?? {})) {
    if (deskApproved(request)) continue;
    for (const target of request.targets) {
      if (!deskTargetCurrent(state, target)) continue;
      for (const id of Object.keys(target.generations)) protectedPlans.add(id);
      if (target.kind === 'milestone') {
        add(milestones, target.id, request);
      } else {
        add(checklists, target.id, request);
        for (const ms of Object.values(state.milestones)) {
          if (ms.targetChecklistGenerations[target.id] !== target.generations[target.id] ||
              ['SUPERSEDED', 'SUCCEEDED', 'CANCELLED'].includes(ms.state)) continue;
          add(milestones, ms.id, request);
          for (const id of Object.keys(ms.targetChecklistGenerations)) protectedPlans.add(id);
        }
      }
    }
  }
  return { checklists, milestones, protectedPlans };
}
