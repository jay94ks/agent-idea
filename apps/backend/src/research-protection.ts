import { randomUUID } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ProjectRuntime } from '@agent-idea/runtime';
import { assertPathWithinRoot } from '@agent-idea/workspace';

export interface ResearchHistory {
  projectId: string;
  sessionId: string;
  role: string;
  events: readonly { kind: string; title: string; detail?: unknown }[];
}

export function researchPath(path: string): boolean {
  return /\.(?:md|markdown|html?)$/i.test(path) &&
    path.split('/').every(p => p && !/^[. ]|[. ]$|[\\:\p{Cc}\p{Cf}]|^(?:node_modules|agents?(?:\..*)?\.md)$/iu.test(p));
}

// Protect the exclusively created file immediately, including while the journal
// ACK is pending or unknown. A failed commit may be retried by its live owner.
const pending = new WeakMap<ProjectRuntime, Set<string>>();
export async function recordResearchDocument(runtime: ProjectRuntime, path: string): Promise<void> {
  if (runtime.getState().researchDocumentPaths?.includes(path)) return;
  const paths = pending.get(runtime) ?? new Set<string>();
  pending.set(runtime, paths);
  paths.add(path);
  const ack = await runtime.commitDurableMutation(randomUUID(), 'research-document:' + path,
    'RESEARCH_DOCUMENT_AUTHORED', 'controller', { path });
  if (!ack.committed || !runtime.getState().researchDocumentPaths?.includes(path)) {
    throw new Error('RESEARCH_RECEIPT_FAILED: file saved, protection not confirmed. Check the file before retrying.');
  }
  paths.delete(path);
}

/** Legacy fallback only while this project's controller assignment still resolves
 * to its pinned, research-only generation. Replanned IDs and incomplete or redacted
 * history cannot reconstruct every past path. Handoff text is never evidence. */
function protectedPaths(runtime: ProjectRuntime, history: readonly ResearchHistory[]) {
  const state = runtime.getState();
  const paths = new Set(state.researchDocumentPaths ?? []);
  for (const path of pending.get(runtime) ?? []) paths.add(path);
  for (const session of history) {
    if (session.projectId !== runtime.projectId || session.role !== 'executor') continue;
    let investigation = false;
    for (const event of session.events ?? []) {
      if (event.kind === 'STATE' && event.title?.startsWith('Assigned Milestone ')) {
        const id = event.title.slice('Assigned Milestone '.length).replace(/ \(Reuse #\d+\)$/, '');
        const milestone = state.milestones[id];
        const targets = Object.entries(milestone?.targetChecklistGenerations ?? {});
        investigation = milestone?.assignedSessionId === session.sessionId &&
          targets.some(([key]) => state.checklists[key]?.activity === 'INVESTIGATE') &&
          targets.every(([key, generation]) => {
            const checklist = state.checklists[key];
            return checklist && checklist.generation === generation && !checklist.requiresSourceChange;
          });
      }
      if (!investigation || event.kind !== 'TOOL' || event.title !== 'Tool Call: workspace.write') continue;
      const detail = event.detail as { ok?: unknown; args?: { path?: unknown } } | undefined;
      const path = detail?.args?.path;
      if (detail?.ok === true && typeof path === 'string' && researchPath(path)) paths.add(path);
    }
  }
  return paths;
}

/** This is a denial check only. The gateway still validates every actual write. */
export function researchGuard(ctx: {
  workspaceRoot: string; projectId: string; runtime: ProjectRuntime; researchHistory?: readonly ResearchHistory[];
}): (target: string) => void {
  if (ctx.projectId !== ctx.runtime.projectId) throw new Error('PROJECT_SCOPE_MISMATCH');
  const paths = protectedPaths(ctx.runtime, ctx.researchHistory ?? []);
  if (!paths.size) return () => {};
  const root = realpathSync(ctx.workspaceRoot);
  const key = (file: string) => process.platform === 'win32' ? file.toLowerCase() : file;
  const protectedFiles = new Set([...paths].filter(researchPath).map(path => key(resolve(root, path))));
  const deny = () => { throw new Error('RESEARCH_DOCUMENT_PROTECTED: preserve the study and choose a new path for the guide.'); };
  return target => {
    const file = assertPathWithinRoot(root, target);
    if (protectedFiles.has(key(file))) deny();
    const stat = statSync(file, { throwIfNoEntry: false, bigint: true });
    if (!stat) return;
    if (protectedFiles.has(key(realpathSync(file)))) deny();
    if (stat.nlink > 1n && stat.isFile()) {
      for (const path of protectedFiles) {
        const other = statSync(assertPathWithinRoot(root, path), { throwIfNoEntry: false, bigint: true });
        if (other?.dev === stat.dev && other.ino === stat.ino) deny();
      }
    }
  };
}
