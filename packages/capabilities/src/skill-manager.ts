import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import type { CapabilityRegistry } from './registry.js';

export type SkillScope = 'builtin' | 'app' | 'project';

export interface SkillPackage {
  id: string;
  name: string;
  description: string;
  revision: string;
  rootDir: string;
  skillMdPath: string;
  instructionsBody: string;
  scope: SkillScope;
  isBuiltin: boolean;
  projectId?: string;
}

export class SkillManager {
  private packages = new Map<string, SkillPackage>();

  constructor(private readonly registry: CapabilityRegistry) {}

  scanRoot(
    approvedRootDir: string,
    projectId?: string,
    options: { scope?: SkillScope; isBuiltin?: boolean } = {},
  ): SkillPackage[] {
    const resolvedRoot = resolve(approvedRootDir);
    if (!existsSync(resolvedRoot)) return [];
    const realRoot = realpathSync(resolvedRoot);
    const scope: SkillScope = options.scope ?? (projectId ? 'project' : 'builtin');
    const isBuiltin = options.isBuiltin ?? scope === 'builtin';
    const discovered: SkillPackage[] = [];

    for (const entry of readdirSync(realRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dirPath = resolve(realRoot, entry.name);
      const realDir = realpathSync(dirPath);
      const rel = relative(realRoot, realDir);
      if (rel.startsWith('..') || isAbsolute(rel)) {
        continue; // Reject symlink escape outside approved root
      }

      const skillMdPath = join(realDir, 'SKILL.md');
      if (!existsSync(skillMdPath)) continue;
      const realSkillMd = realpathSync(skillMdPath);
      const relMd = relative(realRoot, realSkillMd);
      if (relMd.startsWith('..') || isAbsolute(relMd)) {
        continue; // Reject symlink escape
      }

      const raw = readFileSync(realSkillMd, 'utf8');
      const parsed = parseSkillFrontmatter(raw);
      if (!parsed) continue;

      const revision = createHash('sha256').update(raw).digest('hex').slice(0, 12);
      const id = `skill.${parsed.name}`;
      const pkg: SkillPackage = {
        id,
        name: parsed.name,
        description: parsed.description,
        revision,
        rootDir: realDir,
        skillMdPath: realSkillMd,
        instructionsBody: parsed.body,
        scope,
        isBuiltin,
        projectId,
      };
      this.packages.set(id, pkg);
      this.registry.register({
        id,
        kind: 'skill',
        sourceId: realRoot,
        name: pkg.name,
        description: pkg.description,
        revision,
        availability: 'available',
        effects: 'read',
        policyRef: isBuiltin ? 'skill:builtin' : `skill:${scope}`,
        projectId,
      });
      discovered.push(pkg);
    }

    return discovered;
  }

  upsertSkill(
    targetRootDir: string,
    input: { name: string; description: string; instructionsBody: string },
    options: { scope: 'app' | 'project'; projectId?: string },
  ): SkillPackage {
    const cleanName = input.name
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!cleanName) {
      throw new Error('INVALID_SKILL_NAME');
    }
    const id = `skill.${cleanName}`;
    const existing = this.packages.get(id);
    if (existing?.isBuiltin) {
      throw new Error(`BUILTIN_SKILL_READONLY:${id}`);
    }

    mkdirSync(targetRootDir, { recursive: true });
    const realRoot = realpathSync(resolve(targetRootDir));
    const skillDir = join(realRoot, cleanName);
    mkdirSync(skillDir, { recursive: true });

    const content = `---\nname: ${cleanName}\ndescription: ${input.description.trim()}\n---\n\n${input.instructionsBody.trim()}\n`;
    const skillMdPath = join(skillDir, 'SKILL.md');
    writeFileSync(skillMdPath, content, 'utf8');

    const revision = createHash('sha256').update(content).digest('hex').slice(0, 12);
    const pkg: SkillPackage = {
      id,
      name: cleanName,
      description: input.description.trim(),
      revision,
      rootDir: skillDir,
      skillMdPath,
      instructionsBody: input.instructionsBody.trim(),
      scope: options.scope,
      isBuiltin: false,
      projectId: options.projectId,
    };
    this.packages.set(id, pkg);
    this.registry.register({
      id,
      kind: 'skill',
      sourceId: realRoot,
      name: pkg.name,
      description: pkg.description,
      revision,
      availability: 'available',
      effects: 'read',
      policyRef: `skill:${options.scope}`,
      projectId: options.projectId,
    });
    return pkg;
  }

  installFromFolder(
    sourceFolder: string,
    targetRootDir: string,
    options: { scope: 'app' | 'project'; projectId?: string },
  ): SkillPackage {
    const resolvedSrc = resolve(sourceFolder);
    const skillMd = join(resolvedSrc, 'SKILL.md');
    if (!existsSync(skillMd)) {
      throw new Error(`SKILL_MD_NOT_FOUND:${resolvedSrc}`);
    }
    const raw = readFileSync(skillMd, 'utf8');
    const parsed = parseSkillFrontmatter(raw);
    if (!parsed) {
      throw new Error(`INVALID_SKILL_FRONTMATTER:${skillMd}`);
    }
    const id = `skill.${parsed.name}`;
    const existing = this.packages.get(id);
    if (existing?.isBuiltin) {
      throw new Error(`BUILTIN_SKILL_READONLY:${id}`);
    }

    mkdirSync(targetRootDir, { recursive: true });
    const realRoot = realpathSync(resolve(targetRootDir));
    const destDir = join(realRoot, parsed.name);
    if (existsSync(destDir)) {
      rmSync(destDir, { recursive: true, force: true });
    }
    cpSync(resolvedSrc, destDir, { recursive: true, dereference: false });

    const scanned = this.scanRoot(realRoot, options.projectId, {
      scope: options.scope,
      isBuiltin: false,
    });
    const installed = scanned.find((s) => s.id === id);
    if (!installed) {
      throw new Error(`SKILL_INSTALL_FAILED:${id}`);
    }
    return installed;
  }

  removeSkill(skillId: string): boolean {
    const pkg = this.packages.get(skillId);
    if (!pkg) return false;
    if (pkg.isBuiltin) {
      throw new Error(`BUILTIN_SKILL_CANNOT_BE_REMOVED:${skillId}`);
    }
    if (existsSync(pkg.rootDir)) {
      rmSync(pkg.rootDir, { recursive: true, force: true });
    }
    this.packages.delete(skillId);
    this.registry.unregister(skillId);
    return true;
  }

  listSkills(projectId?: string): SkillPackage[] {
    return [...this.packages.values()]
      .filter((p) => !p.projectId || p.projectId === projectId)
      .map((p) => ({ ...p }));
  }

  getApprovedSkillRoots(projectId?: string): string[] {
    const roots = new Set<string>();
    for (const pkg of this.packages.values()) {
      if (!pkg.projectId || pkg.projectId === projectId) {
        roots.add(pkg.rootDir);
      }
    }
    return [...roots];
  }

  /**
   * Reads skill instructions or companion files directly from the filesystem
   * (enforcing containment inside the skill's rootDir and optional revision pinning).
   */
  readSkillDocument(skillId: string, relPath = 'SKILL.md', expectedRevision?: string): string {
    const pkg = this.packages.get(skillId);
    if (!pkg) throw new Error(`SKILL_NOT_FOUND:${skillId}`);
    const realRoot = realpathSync(resolve(pkg.rootDir));
    const targetPath = resolve(realRoot, relPath);
    if (!existsSync(targetPath)) {
      throw new Error(`SKILL_DOCUMENT_NOT_FOUND:${skillId}:${relPath}`);
    }
    const realTarget = realpathSync(targetPath);
    const rel = relative(realRoot, realTarget);
    if (rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error(`SKILL_PATH_TRAVERSAL_BLOCKED:${relPath}`);
    }
    const raw = readFileSync(realTarget, 'utf8');
    if (relPath === 'SKILL.md') {
      const actualRevision = createHash('sha256').update(raw).digest('hex').slice(0, 12);
      if (expectedRevision && actualRevision !== expectedRevision) {
        throw new Error(`SKILL_REVISION_MISMATCH:${actualRevision}!=${expectedRevision}`);
      }
      const parsed = parseSkillFrontmatter(raw);
      return parsed ? parsed.body : raw;
    }
    return raw;
  }

  loadInstructions(skillId: string, expectedRevision?: string): string {
    return this.readSkillDocument(skillId, 'SKILL.md', expectedRevision);
  }
}

function parseSkillFrontmatter(
  raw: string,
): { name: string; description: string; body: string } | null {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) return null;
  const fm = match[1] ?? '';
  const body = (match[2] ?? '').trim();
  const nameMatch = fm.match(/^name:\s*(.+)$/m);
  const descMatch = fm.match(/^description:\s*(.+)$/m);
  if (!nameMatch?.[1] || !descMatch?.[1]) return null;
  return {
    name: nameMatch[1].trim().replace(/^['"]|['"]$/g, ''),
    description: descMatch[1].trim().replace(/^['"]|['"]$/g, ''),
    body,
  };
}
