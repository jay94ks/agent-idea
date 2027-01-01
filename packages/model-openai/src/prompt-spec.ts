import type { Role } from '@agent-idea/contracts';

export const SYSTEM_PROMPT_SPEC_VERSION = '2.0';

export interface PromptSection {
  id: string;
  heading: string;
  body: string;
}

/**
 * Standardizes all system prompt sections into a deterministic, cache-friendly format:
 *   ## [01] HEADING
 *   <body>
 */
export function renderPromptSections(sections: PromptSection[]): string {
  return sections
    .filter((s) => s.body.trim().length > 0)
    .map((s) => `## [${s.id}] ${s.heading}\n${s.body.trim()}`)
    .join('\n\n');
}

export function buildToolingAndAccessRulesSection(input: {
  role: Role;
  toolNames: string[];
  hasSkills: boolean;
  hasMethodologies: boolean;
  hasDeliverableVerify: boolean;
  hasUiWidgets: boolean;
}): string {
  const families = new Set<string>();
  for (const name of input.toolNames) {
    const dot = name.indexOf('.');
    families.add(dot > 0 ? name.slice(0, dot) : name);
  }
  const rules: string[] = [
    `Spec Version: ${SYSTEM_PROMPT_SPEC_VERSION} | Role: ${input.role} | Active Tool Families: ${[...families].sort().join(', ') || 'none'}`,
    'Catalogs in section [08] are compact read-only indexes only. Knowing a capability, skill, or methodology exists never grants authority beyond your assigned role and ToolGateway fences.',
  ];
  if (input.hasSkills) {
    rules.push(
      'Read-Only Skills Filesystem: Skills live outside the writable workspace under approved read-only roots. Inspect SKILLS_CATALOG_READONLY and load full SKILL.md / companion docs on demand via `skills.read`.',
    );
  }
  if (input.hasMethodologies) {
    rules.push(
      'Read-Only Methodologies Filesystem: Problem-solving methodologies and their linked example documents/files live under approved read-only roots (never inlined into this prompt). Inspect METHODOLOGIES_CATALOG_READONLY, then call `methodology.list` / `methodology.read` (following relative Markdown links returned in `outboundLinks`) to load only what the current task needs.',
    );
  }
  if (input.hasDeliverableVerify) {
    rules.push(
      'Deliverable Verification: Use `deliverable.inspect` and `deliverable.verify` to check bundled assets, JS syntax, sandboxed tests (when enabled), and rendered DOM/errors/screenshots before claiming completion or issuing PASS.',
    );
  }
  if (input.hasUiWidgets) {
    rules.push(
      'Interactive Reporting: Use `ui.render_widget` (or fenced `agent-ui` / `interactive-html` blocks) when live previews, verification tables, or quick-action choices improve clarity.',
    );
  }
  return rules.map((r) => `- ${r}`).join('\n');
}
