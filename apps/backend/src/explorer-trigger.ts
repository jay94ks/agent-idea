import type { ChecklistRecord, MilestoneRecord } from '@agent-idea/contracts';
import type { ExplorerBrief } from './explorer-agent.js';
import { currentTargets, liveAttempts, LIVE_ATTEMPT_LIMIT } from './live-evidence.js';

type State = { checklists: Record<string, ChecklistRecord>; milestones: Record<string, MilestoneRecord> };
type Message = { role: string; id: string; text: string; attachments?: readonly unknown[] };

// Compare locally. Numbered report copies may differ, but changing an experimental
// parameter, attachment, code target or requested activity is a different task.
function requestKey(c: ChecklistRecord, messages: Map<string, Message>) {
  const source = messages.get(c.reasonId);
  if (!c.activity || (source && source.role !== 'user') || source?.attachments?.length) return;
  const text = (source?.text ?? c.subject).normalize('NFC').trim().replace(/\s+/g, ' ');
  if (text.length < 24 || !/\p{L}/u.test(text)) return;
  const key = c.activity === 'INVESTIGATE'
    ? text.replace(/\b(reaudit|audit|report)-\d+(?=(?:-[a-z]{2})?\.md\b)/gi, '$1') : text;
  return JSON.stringify([c.activity, source ? 'request' : 'subject', key]);
}

function unresolved(m: MilestoneRecord): ExplorerBrief | undefined {
  if ((m.state !== 'BLOCKED' && m.state !== 'FAILED') || liveAttempts(m) < LIVE_ATTEMPT_LIMIT ||
      (m.reviewVerdict !== 'FAIL' && m.reviewVerdict !== 'PARTIAL')) return;
  const review = m.reviewSummary?.split('## Controller evidence')[0]?.trim();
  if (!review || /outage|credentials?|rate.limit|truncat|timed? out|timeout|서비스 장애|인증 오류|시간 초과/i.test(review)) return;
  // Distinguish an unresolved method or provenance problem from merely waiting
  // for access, an unsupported PASS or missing evidence on a single attempt.
  const method = /provenance|chronology|reproducib|retained evidence|traceability|이력|재현성|추적성/i.test(review);
  const defect = /mismatch|incorrect|contradic|inconsisten|regression|defect|discrepancy|불일치|오류|모순|결함/i.test(review);
  if (!method && !defect && (m.reviewVerdict === 'PARTIAL' ||
      /missing|unavailable|unverified|not (?:run|tested|verified)|미확인|미실행|누락/i.test(review))) return;
  return {
    trigger: method || defect ? 'review' : 'failure',
    focus: method ? 'measurement' : 'framing',
    question: method
      ? 'How can a repeated investigation preserve the chain from each claim to its independent check, including across bounded context windows?'
      : 'Which shared assumption might keep a corrective attempt from resolving an independent review finding? Propose a discriminating test.',
    evidence: 'A matching prior request exhausted its corrective attempt allowance. The final independent review returned ' +
      m.reviewVerdict + '. ' + (method ? 'It discussed verification method or evidence lineage.'
        : defect ? 'It described a possible discrepancy.' : 'The cause is unresolved.') +
      ' Preserve the criteria and permissions. The cause and applicability to the new request are uncertain.',
  };
}

// A reference in a new user request must name the exact earlier checklist and
// ask to revisit it. Never infer authorization from a model-generated subject.
function revisitIds(message: Message | undefined) {
  if (!message || message.role !== 'user' || message.attachments?.length) return [];
  const text = message.text;
  if (/\b(?:not|never|don't|except|exclude)\b|하지\s*마|제외|금지/i.test(text)) return [];
  const direct = /\b(?:revisit|retry|recheck|reaudit|resume)\s+(?:checklist\s+)?(chk-\d+-\d+)(?![\w-])|\b(chk-\d+-\d+)(?:을|를|의)?\s*(?:재검토|재시도|재감사|다시\s*검토)/gi;
  return Array.from(text.matchAll(direct), m => m[1] ?? m[2]!);
}

/** Match the newest corresponding request only. Never send prior prose or identifiers. */
export function automaticBrief(targets: readonly ChecklistRecord[], state: State, history: readonly Message[],
  eligible: (id: string) => boolean): ExplorerBrief | undefined {
  const messages = new Map(history.map(m => [m.id, m]));
  const scope = new Set(targets.map(c => c.id));
  const keys = new Set<string>();
  const revisits = new Map<string, ChecklistRecord['activity']>();
  for (const c of targets) {
    if (!eligible(c.id) || state.checklists[c.id]?.generation !== c.generation ||
        state.checklists[c.id]?.reasonId !== c.reasonId || !['NEW', 'REFORM'].includes(c.state)) continue;
    const key = requestKey(c, messages);
    if (key) keys.add(key);
    if (c.activity) for (const id of revisitIds(messages.get(c.reasonId))) revisits.set(id, c.activity);
  }
  if (!keys.size && !revisits.size) return;
  for (const prior of Object.values(state.checklists).reverse()) {
    if (scope.has(prior.id)) continue;
    const key = requestKey(prior, messages);
    const match = (key && keys.delete(key)) || (prior.activity && revisits.get(prior.id) === prior.activity);
    if (!match || !eligible(prior.id) ||
        ['DONE', 'ARCHIVED', 'CANCELLED'].includes(prior.state)) continue;
    for (const m of Object.values(state.milestones)) {
      if (m.targetChecklistGenerations[prior.id] !== prior.generation || !currentTargets(m, state.checklists) ||
          !eligible(m.id) || !eligible(m.workGroupId) || !eligible(m.ownerCoordinatorId)) continue;
      const brief = unresolved(m);
      if (brief) return brief;
    }
  }
}
