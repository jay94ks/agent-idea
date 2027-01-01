import type { Role } from '@agent-idea/contracts';

export type CapabilityKind = 'mcp-tool' | 'mcp-resource' | 'mcp-prompt' | 'skill' | 'builtin' | 'methodology';
export type CapabilityAvailability = 'available' | 'disabled' | 'offline' | 'needs-auth' | 'error';

export interface CapabilityDescriptor {
  id: string;
  kind: CapabilityKind;
  sourceId: string;
  name: string;
  description: string;
  revision: string;
  availability: CapabilityAvailability;
  inputSchema?: unknown;
  requiredCapabilities?: string[];
  effects: 'read' | 'write' | 'external' | 'unknown';
  policyRef: string;
  projectId?: string;
}

export class CapabilityRegistry {
  private entries = new Map<string, CapabilityDescriptor>();
  private catalogRevision = 0;

  register(desc: CapabilityDescriptor): void {
    this.entries.set(desc.id, { ...desc });
    this.catalogRevision += 1;
  }

  unregister(id: string): boolean {
    const removed = this.entries.delete(id);
    if (removed) this.catalogRevision += 1;
    return removed;
  }

  setAvailability(id: string, availability: CapabilityAvailability): void {
    const entry = this.entries.get(id);
    if (entry && entry.availability !== availability) {
      entry.availability = availability;
      this.catalogRevision += 1;
    }
  }

  setSourceAvailability(sourceId: string, availability: CapabilityAvailability): void {
    let changed = false;
    for (const entry of this.entries.values()) {
      if (entry.sourceId === sourceId && entry.availability !== availability) {
        entry.availability = availability;
        changed = true;
      }
    }
    if (changed) this.catalogRevision += 1;
  }

  list(projectId?: string): CapabilityDescriptor[] {
    return [...this.entries.values()]
      .filter((e) => !e.projectId || e.projectId === projectId)
      .map((e) => ({ ...e }));
  }

  search(query: string, projectId?: string): CapabilityDescriptor[] {
    const q = query.toLowerCase();
    return this.list(projectId).filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q) ||
        e.id.toLowerCase().includes(q),
    );
  }

  describe(id: string, projectId?: string): CapabilityDescriptor | undefined {
    const entry = this.entries.get(id);
    if (!entry) return undefined;
    if (projectId !== undefined && entry.projectId && entry.projectId !== projectId) {
      return undefined;
    }
    return { ...entry };
  }

  /**
   * Knowing a capability exists does NOT grant permission to invoke it (IMPLEMENTATION.md §8.4).
   */
  canInvoke(id: string, role: Role, grantedCapabilityIds: string[]): { allowed: boolean; reason?: string } {
    const entry = this.entries.get(id);
    if (!entry) return { allowed: false, reason: 'CAPABILITY_NOT_FOUND' };
    if (entry.availability !== 'available') {
      return { allowed: false, reason: `CAPABILITY_UNAVAILABLE:${entry.availability}` };
    }
    if (role === 'conversation' || role === 'coordinator') {
      if (entry.kind === 'mcp-tool' || entry.effects === 'write' || entry.effects === 'external') {
        return { allowed: false, reason: `ROLE_CANNOT_INVOKE_EFFECT:${role}` };
      }
    }
    if (!grantedCapabilityIds.includes(id)) {
      return { allowed: false, reason: `MISSING_EXPLICIT_GRANT:${id}` };
    }
    return { allowed: true };
  }

  getCatalogRevision(): number {
    return this.catalogRevision;
  }
}
