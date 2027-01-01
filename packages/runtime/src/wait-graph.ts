export type ResourceKind =
  | 'model_permit'
  | 'mcp_permit'
  | 'process_slot'
  | 'worktree'
  | 'integration'
  | 'mailbox_reply'
  | 'budget';

export interface WaitEdge {
  actorId: string;
  resourceId: string;
  kind: ResourceKind;
  relation: 'HOLDS' | 'WAITS_FOR';
}

export class ResourceWaitGraph {
  private heldBy = new Map<string, string>(); // resourceId -> actorId
  private waitingFor = new Map<string, Set<string>>(); // actorId -> Set<resourceId>
  private resourceKinds = new Map<string, ResourceKind>();

  acquire(actorId: string, resourceId: string, kind: ResourceKind): boolean {
    this.resourceKinds.set(resourceId, kind);
    const holder = this.heldBy.get(resourceId);
    if (holder === undefined || holder === actorId) {
      this.heldBy.set(resourceId, actorId);
      this.waitingFor.get(actorId)?.delete(resourceId);
      return true;
    }
    let set = this.waitingFor.get(actorId);
    if (!set) {
      set = new Set();
      this.waitingFor.set(actorId, set);
    }
    set.add(resourceId);
    return false;
  }

  release(actorId: string, resourceId: string): void {
    if (this.heldBy.get(resourceId) === actorId) {
      this.heldBy.delete(resourceId);
    }
  }

  releaseAllHeldBy(actorId: string): string[] {
    const released: string[] = [];
    for (const [resId, holder] of this.heldBy.entries()) {
      if (holder === actorId) {
        this.heldBy.delete(resId);
        released.push(resId);
      }
    }
    this.waitingFor.delete(actorId);
    return released;
  }

  cancelWait(actorId: string, resourceId: string): void {
    this.waitingFor.get(actorId)?.delete(resourceId);
  }

  getHolder(resourceId: string): string | undefined {
    return this.heldBy.get(resourceId);
  }

  /**
   * Detects actor wait-for cycles: actor A waits for resource held by B -> ... -> A (INV-06).
   * Returns the cycle of actor IDs if found, or null.
   */
  detectCycle(): string[] | null {
    const visited = new Set<string>();
    const onStack = new Set<string>();
    const stack: string[] = [];

    const dfs = (actor: string): string[] | null => {
      visited.add(actor);
      onStack.add(actor);
      stack.push(actor);

      const waitedResources = this.waitingFor.get(actor);
      if (waitedResources) {
        for (const resId of waitedResources) {
          const holder = this.heldBy.get(resId);
          if (!holder) continue;
          if (!visited.has(holder)) {
            const cycle = dfs(holder);
            if (cycle) return cycle;
          } else if (onStack.has(holder)) {
            const idx = stack.indexOf(holder);
            return stack.slice(idx);
          }
        }
      }

      stack.pop();
      onStack.delete(actor);
      return null;
    };

    for (const actor of this.waitingFor.keys()) {
      if (!visited.has(actor)) {
        const cycle = dfs(actor);
        if (cycle) return cycle;
      }
    }
    return null;
  }
}
