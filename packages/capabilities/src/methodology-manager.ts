import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, extname, isAbsolute, join, posix, relative, resolve } from 'node:path';
import type { CapabilityRegistry } from './registry.js';

export type MethodologyScope = 'builtin' | 'app' | 'project';

export interface MethodologyLinkEdge {
  fromPath: string;
  label: string;
  toPath: string;
  exists: boolean;
}

export interface MethodologyFileNode {
  relPath: string;
  kind: 'entry' | 'example-doc' | 'example-file';
  sizeBytes: number;
  outboundLinks: Array<{ label: string; targetPath: string; exists: boolean }>;
}

export interface MethodologyPackage {
  id: string;
  slug: string;
  name: string;
  title: string;
  description: string;
  tags: string[];
  recommendedRoles: string[];
  revision: string;
  rootDir: string;
  entryPath: string;
  body: string;
  scope: MethodologyScope;
  isBuiltin: boolean;
  projectId?: string;
  overridesApp?: boolean;
  files: MethodologyFileNode[];
  links: MethodologyLinkEdge[];
}

export interface MethodologyReadResult {
  methodologyId: string;
  relPath: string;
  kind: 'entry' | 'example-doc' | 'example-file';
  content: string;
  revision: string;
  scope: MethodologyScope;
  outboundLinks: Array<{ label: string; targetPath: string; exists: boolean }>;
  availableFiles: Array<{ relPath: string; kind: 'entry' | 'example-doc' | 'example-file' }>;
}

function makeStoreKey(scope: MethodologyScope, projectId: string | undefined, slug: string): string {
  return `${scope}:${scope === 'project' ? (projectId ?? '*') : '*'}:${slug}`;
}

function slugifyName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isExternalLink(href: string): boolean {
  const t = href.trim();
  if (!t || t.startsWith('#')) return true;
  return /^(?:https?:|mailto:|data:|blob:|javascript:|\/\/)/i.test(t);
}

function classifyMethodologyFile(relPath: string): 'entry' | 'example-doc' | 'example-file' {
  const norm = relPath.replace(/\\/g, '/');
  if (norm === 'METHODOLOGY.md') return 'entry';
  const ext = extname(norm).toLowerCase();
  if (ext === '.md' || ext === '.mdx' || ext === '.txt') return 'example-doc';
  return 'example-file';
}

export function parseMarkdownLinks(
  markdown: string,
  currentRelPath: string,
  existingSet: Set<string>,
): Array<{ label: string; targetPath: string; exists: boolean }> {
  const out: Array<{ label: string; targetPath: string; exists: boolean }> = [];
  const seen = new Set<string>();
  const linkRe = /(?<!!)\[([^\]]+)\]\(([^)\s]+)(?:\s+["'][^"']*["'])?\)/g;
  const curDir = posix.dirname(currentRelPath.replace(/\\/g, '/'));
  let m: RegExpExecArray | null;
  while ((m = linkRe.exec(markdown)) !== null) {
    const label = (m[1] ?? '').trim();
    const rawHref = (m[2] ?? '').trim().replace(/^<|>$/g, '');
    if (isExternalLink(rawHref)) continue;
    const cleanHref = rawHref.split('#')[0]!.split('?')[0]!;
    if (!cleanHref) continue;
    const normalized = cleanHref.startsWith('/')
      ? posix.normalize(cleanHref.replace(/^\/+/, ''))
      : posix.normalize(curDir === '.' ? cleanHref : posix.join(curDir, cleanHref));
    if (normalized.startsWith('..') || normalized === '' || posix.isAbsolute(normalized)) {
      continue;
    }
    const key = `${label}=>${normalized}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      label,
      targetPath: normalized,
      exists: existingSet.has(normalized),
    });
  }
  return out;
}

function parseListField(val: string | undefined): string[] {
  if (!val) return [];
  const trimmed = val.trim();
  if (!trimmed) return [];
  const inner = trimmed.startsWith('[') && trimmed.endsWith(']')
    ? trimmed.slice(1, -1)
    : trimmed;
  return inner
    .split(',')
    .map((s) => s.trim().replace(/^['"]|['"]$/g, ''))
    .filter(Boolean);
}

function parseMethodologyFrontmatter(raw: string): {
  name: string;
  title: string;
  description: string;
  tags: string[];
  recommendedRoles: string[];
  body: string;
} | null {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/);
  if (!match) return null;
  const fm = match[1] ?? '';
  const body = (match[2] ?? '').trim();
  const getField = (key: string): string | undefined => {
    const re = new RegExp(`^${key}:\\s*(.+)$`, 'm');
    return fm.match(re)?.[1]?.trim().replace(/^['"]|['"]$/g, '');
  };
  const name = getField('name');
  const description = getField('description');
  if (!name || !description) return null;
  const title = getField('title') || name;
  const tags = parseListField(fm.match(/^tags:\s*(.+)$/m)?.[1]);
  const recommendedRoles = parseListField(fm.match(/^recommendedRoles:\s*(.+)$/m)?.[1]);
  return { name, title, description, tags, recommendedRoles, body };
}

function formatMethodologyMd(input: {
  name: string;
  title?: string;
  description: string;
  tags?: string[];
  recommendedRoles?: string[];
  body: string;
}): string {
  const lines = [
    '---',
    `name: ${input.name}`,
    `title: ${(input.title?.trim() || input.name).replace(/\r?\n/g, ' ')}`,
    `description: ${input.description.trim().replace(/\r?\n/g, ' ')}`,
  ];
  if (input.tags && input.tags.length > 0) {
    lines.push(`tags: [${input.tags.map((t) => t.trim()).filter(Boolean).join(', ')}]`);
  }
  if (input.recommendedRoles && input.recommendedRoles.length > 0) {
    lines.push(`recommendedRoles: [${input.recommendedRoles.map((r) => r.trim()).filter(Boolean).join(', ')}]`);
  }
  lines.push('---', '', input.body.trim(), '');
  return lines.join('\n');
}

function assertSafeRelPath(relPath: string): string {
  const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const norm = posix.normalize(clean);
  if (!norm || norm === '.' || norm.startsWith('..') || posix.isAbsolute(norm)) {
    throw new Error(`METHODOLOGY_PATH_TRAVERSAL_BLOCKED:${relPath}`);
  }
  return norm;
}

export class MethodologyManager {
  private packages = new Map<string, MethodologyPackage>();

  constructor(private readonly registry: CapabilityRegistry) {}

  private indexPackageDir(
    realRoot: string,
    realDir: string,
    scope: MethodologyScope,
    isBuiltin: boolean,
    projectId?: string,
  ): MethodologyPackage | null {
    const entryPath = join(realDir, 'METHODOLOGY.md');
    if (!existsSync(entryPath)) return null;
    const realEntry = realpathSync(entryPath);
    const relEntry = relative(realRoot, realEntry);
    if (relEntry.startsWith('..') || isAbsolute(relEntry)) {
      return null;
    }

    const entryRaw = readFileSync(realEntry, 'utf8');
    const parsed = parseMethodologyFrontmatter(entryRaw);
    if (!parsed) return null;

    const slug = slugifyName(parsed.name);
    if (!slug) return null;

    // Collect all files safely inside realDir (rejecting symlink escapes)
    const relPaths: string[] = [];
    const walk = (dir: string) => {
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        if (ent.name === '.git' || ent.name === 'node_modules') continue;
        const full = join(dir, ent.name);
        let realFull: string;
        try {
          realFull = realpathSync(full);
        } catch {
          continue;
        }
        const relToPkg = relative(realDir, realFull);
        if (relToPkg.startsWith('..') || isAbsolute(relToPkg)) {
          continue; // Reject symlink escape outside package dir
        }
        if (ent.isDirectory()) {
          walk(realFull);
        } else {
          relPaths.push(relToPkg.replace(/\\/g, '/'));
        }
      }
    };
    walk(realDir);
    relPaths.sort();

    const existingSet = new Set(relPaths);
    const hasher = createHash('sha256');
    const files: MethodologyFileNode[] = [];
    const links: MethodologyLinkEdge[] = [];

    for (const relPath of relPaths) {
      const absPath = join(realDir, relPath);
      const buf = readFileSync(absPath);
      hasher.update(relPath);
      hasher.update(buf);
      const kind = classifyMethodologyFile(relPath);
      const outboundLinks =
        kind === 'entry' || kind === 'example-doc'
          ? parseMarkdownLinks(buf.toString('utf8'), relPath, existingSet)
          : [];
      for (const l of outboundLinks) {
        links.push({ fromPath: relPath, label: l.label, toPath: l.targetPath, exists: l.exists });
      }
      files.push({
        relPath,
        kind,
        sizeBytes: statSync(absPath).size,
        outboundLinks,
      });
    }

    const revision = hasher.digest('hex').slice(0, 12);
    const id = `methodology.${slug}`;
    return {
      id,
      slug,
      name: slug,
      title: parsed.title,
      description: parsed.description,
      tags: parsed.tags,
      recommendedRoles: parsed.recommendedRoles,
      revision,
      rootDir: realDir,
      entryPath: realEntry,
      body: parsed.body,
      scope,
      isBuiltin,
      projectId,
      files,
      links,
    };
  }

  private syncRegistryForId(id: string, projectId?: string): void {
    const effective = this.resolvePackage(id, projectId);
    if (!effective) {
      this.registry.unregister(id);
      return;
    }
    this.registry.register({
      id: effective.id,
      kind: 'methodology',
      sourceId: effective.rootDir,
      name: effective.title,
      description: effective.description,
      revision: effective.revision,
      availability: 'available',
      effects: 'read',
      policyRef: effective.isBuiltin ? 'methodology:builtin' : `methodology:${effective.scope}`,
      projectId: effective.scope === 'project' ? effective.projectId : undefined,
    });
  }

  scanRoot(
    approvedRootDir: string,
    projectId?: string,
    options: { scope?: MethodologyScope; isBuiltin?: boolean } = {},
  ): MethodologyPackage[] {
    const resolvedRoot = resolve(approvedRootDir);
    if (!existsSync(resolvedRoot)) return [];
    const realRoot = realpathSync(resolvedRoot);
    const scope: MethodologyScope = options.scope ?? (projectId ? 'project' : 'builtin');
    const isBuiltin = options.isBuiltin ?? scope === 'builtin';
    const discovered: MethodologyPackage[] = [];

    for (const entry of readdirSync(realRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      let realDir: string;
      try {
        realDir = realpathSync(resolve(realRoot, entry.name));
      } catch {
        continue;
      }
      const rel = relative(realRoot, realDir);
      if (rel.startsWith('..') || isAbsolute(rel)) {
        continue; // Reject symlink escape outside approved root
      }
      const pkg = this.indexPackageDir(realRoot, realDir, scope, isBuiltin, projectId);
      if (!pkg) continue;
      this.packages.set(makeStoreKey(scope, projectId, pkg.slug), pkg);
      this.syncRegistryForId(pkg.id, projectId);
      discovered.push({ ...pkg });
    }

    return discovered;
  }

  /**
   * Lists effective methodologies:
   * - Without projectId: builtin + app (app overrides non-builtin only).
   * - With projectId: inherits builtin + app, with project-scoped packages overriding matching slugs.
   */
  listMethodologies(projectId?: string): MethodologyPackage[] {
    const effective = new Map<string, MethodologyPackage>();
    const inheritedSlugs = new Set<string>();

    // Layer 1: builtin
    for (const pkg of this.packages.values()) {
      if (pkg.scope === 'builtin') {
        effective.set(pkg.slug, { ...pkg, overridesApp: false });
        inheritedSlugs.add(pkg.slug);
      }
    }
    // Layer 2: app (cannot silently overwrite builtin)
    for (const pkg of this.packages.values()) {
      if (pkg.scope === 'app') {
        const existing = effective.get(pkg.slug);
        if (!existing || !existing.isBuiltin) {
          effective.set(pkg.slug, { ...pkg, overridesApp: false });
          inheritedSlugs.add(pkg.slug);
        }
      }
    }
    // Layer 3: project-specific overrides & additions
    if (projectId) {
      for (const pkg of this.packages.values()) {
        if (pkg.scope === 'project' && pkg.projectId === projectId) {
          effective.set(pkg.slug, {
            ...pkg,
            overridesApp: inheritedSlugs.has(pkg.slug),
          });
        }
      }
    }

    return [...effective.values()].sort((a, b) => a.id.localeCompare(b.id));
  }

  resolvePackage(methodologyId: string, projectId?: string): MethodologyPackage | undefined {
    const slug = slugifyName(methodologyId.replace(/^methodology\./, ''));
    if (!slug) return undefined;
    if (projectId) {
      const proj = this.packages.get(makeStoreKey('project', projectId, slug));
      if (proj) {
        const hasInherited =
          this.packages.has(makeStoreKey('app', undefined, slug)) ||
          this.packages.has(makeStoreKey('builtin', undefined, slug));
        return { ...proj, overridesApp: hasInherited };
      }
    }
    const app = this.packages.get(makeStoreKey('app', undefined, slug));
    if (app) return { ...app, overridesApp: false };
    const builtin = this.packages.get(makeStoreKey('builtin', undefined, slug));
    return builtin ? { ...builtin, overridesApp: false } : undefined;
  }

  private getScopedPackage(
    methodologyId: string,
    options: { scope: 'app' | 'project'; projectId?: string },
  ): MethodologyPackage | undefined {
    const slug = slugifyName(methodologyId.replace(/^methodology\./, ''));
    if (!slug) return undefined;
    return this.packages.get(makeStoreKey(options.scope, options.projectId, slug));
  }

  upsertMethodology(
    targetRootDir: string,
    input: {
      name: string;
      title?: string;
      description: string;
      tags?: string[];
      recommendedRoles?: string[];
      body: string;
      linkedFiles?: Array<{ relPath: string; content: string }>;
    },
    options: { scope: 'app' | 'project'; projectId?: string },
  ): MethodologyPackage {
    const slug = slugifyName(input.name);
    if (!slug) throw new Error('INVALID_METHODOLOGY_NAME');
    if (options.scope === 'app' && this.packages.has(makeStoreKey('builtin', undefined, slug))) {
      throw new Error(`BUILTIN_METHODOLOGY_READONLY:methodology.${slug}`);
    }

    mkdirSync(targetRootDir, { recursive: true });
    const realRoot = realpathSync(resolve(targetRootDir));
    const pkgDir = join(realRoot, slug);
    mkdirSync(pkgDir, { recursive: true });

    const md = formatMethodologyMd({
      name: slug,
      title: input.title,
      description: input.description,
      tags: input.tags,
      recommendedRoles: input.recommendedRoles,
      body: input.body,
    });
    writeFileSync(join(pkgDir, 'METHODOLOGY.md'), md, 'utf8');

    if (Array.isArray(input.linkedFiles)) {
      for (const f of input.linkedFiles) {
        const safeRel = assertSafeRelPath(f.relPath);
        if (safeRel === 'METHODOLOGY.md') continue;
        const absFile = join(pkgDir, safeRel);
        mkdirSync(dirname(absFile), { recursive: true });
        writeFileSync(absFile, f.content, 'utf8');
      }
    }

    const indexed = this.indexPackageDir(realRoot, pkgDir, options.scope, false, options.projectId);
    if (!indexed) throw new Error(`METHODOLOGY_INDEX_FAILED:methodology.${slug}`);
    this.packages.set(makeStoreKey(options.scope, options.projectId, slug), indexed);
    this.syncRegistryForId(indexed.id, options.projectId);
    return this.resolvePackage(indexed.id, options.projectId)!;
  }

  upsertLinkedFile(
    methodologyId: string,
    relPath: string,
    content: string,
    options: { scope: 'app' | 'project'; projectId?: string },
  ): MethodologyPackage {
    const safeRel = assertSafeRelPath(relPath);
    if (safeRel === 'METHODOLOGY.md') {
      throw new Error('USE_UPSERT_METHODOLOGY_FOR_ENTRY');
    }
    const pkg = this.getScopedPackage(methodologyId, options);
    if (!pkg) {
      throw new Error(`SCOPED_METHODOLOGY_NOT_FOUND:${options.scope}:${methodologyId}`);
    }
    if (pkg.isBuiltin) {
      throw new Error(`BUILTIN_METHODOLOGY_READONLY:${methodologyId}`);
    }

    const realPkgDir = realpathSync(resolve(pkg.rootDir));
    const targetAbs = resolve(realPkgDir, safeRel);
    const rel = relative(realPkgDir, targetAbs);
    if (rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error(`METHODOLOGY_PATH_TRAVERSAL_BLOCKED:${relPath}`);
    }
    mkdirSync(dirname(targetAbs), { recursive: true });
    writeFileSync(targetAbs, content, 'utf8');

    const parentRoot = dirname(realPkgDir);
    const reindexed = this.indexPackageDir(parentRoot, realPkgDir, options.scope, false, options.projectId);
    if (!reindexed) throw new Error(`METHODOLOGY_REINDEX_FAILED:${methodologyId}`);
    this.packages.set(makeStoreKey(options.scope, options.projectId, pkg.slug), reindexed);
    this.syncRegistryForId(reindexed.id, options.projectId);
    return this.resolvePackage(reindexed.id, options.projectId)!;
  }

  removeLinkedFile(
    methodologyId: string,
    relPath: string,
    options: { scope: 'app' | 'project'; projectId?: string },
  ): MethodologyPackage {
    const safeRel = assertSafeRelPath(relPath);
    if (safeRel === 'METHODOLOGY.md') {
      throw new Error('CANNOT_REMOVE_METHODOLOGY_ENTRY');
    }
    const pkg = this.getScopedPackage(methodologyId, options);
    if (!pkg) {
      throw new Error(`SCOPED_METHODOLOGY_NOT_FOUND:${options.scope}:${methodologyId}`);
    }
    if (pkg.isBuiltin) {
      throw new Error(`BUILTIN_METHODOLOGY_READONLY:${methodologyId}`);
    }
    const realPkgDir = realpathSync(resolve(pkg.rootDir));
    const targetAbs = resolve(realPkgDir, safeRel);
    const rel = relative(realPkgDir, targetAbs);
    if (rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error(`METHODOLOGY_PATH_TRAVERSAL_BLOCKED:${relPath}`);
    }
    if (existsSync(targetAbs)) {
      rmSync(targetAbs, { force: true });
    }
    const reindexed = this.indexPackageDir(dirname(realPkgDir), realPkgDir, options.scope, false, options.projectId);
    if (!reindexed) throw new Error(`METHODOLOGY_REINDEX_FAILED:${methodologyId}`);
    this.packages.set(makeStoreKey(options.scope, options.projectId, pkg.slug), reindexed);
    this.syncRegistryForId(reindexed.id, options.projectId);
    return this.resolvePackage(reindexed.id, options.projectId)!;
  }

  installFromFolder(
    sourceFolder: string,
    targetRootDir: string,
    options: { scope: 'app' | 'project'; projectId?: string },
  ): MethodologyPackage {
    const resolvedSrc = resolve(sourceFolder);
    const entry = join(resolvedSrc, 'METHODOLOGY.md');
    if (!existsSync(entry)) {
      throw new Error(`METHODOLOGY_MD_NOT_FOUND:${resolvedSrc}`);
    }
    const raw = readFileSync(entry, 'utf8');
    const parsed = parseMethodologyFrontmatter(raw);
    if (!parsed) {
      throw new Error(`INVALID_METHODOLOGY_FRONTMATTER:${entry}`);
    }
    const slug = slugifyName(parsed.name);
    if (options.scope === 'app' && this.packages.has(makeStoreKey('builtin', undefined, slug))) {
      throw new Error(`BUILTIN_METHODOLOGY_READONLY:methodology.${slug}`);
    }

    mkdirSync(targetRootDir, { recursive: true });
    const realRoot = realpathSync(resolve(targetRootDir));
    const destDir = join(realRoot, slug);
    if (existsSync(destDir)) {
      rmSync(destDir, { recursive: true, force: true });
    }
    cpSync(resolvedSrc, destDir, { recursive: true, dereference: false });

    const scanned = this.scanRoot(realRoot, options.projectId, {
      scope: options.scope,
      isBuiltin: false,
    });
    const installed = scanned.find((m) => m.slug === slug);
    if (!installed) {
      throw new Error(`METHODOLOGY_INSTALL_FAILED:methodology.${slug}`);
    }
    return this.resolvePackage(installed.id, options.projectId)!;
  }

  removeMethodology(
    methodologyId: string,
    options: { scope: 'app' | 'project'; projectId?: string },
  ): boolean {
    const slug = slugifyName(methodologyId.replace(/^methodology\./, ''));
    if (!slug) return false;
    const key = makeStoreKey(options.scope, options.projectId, slug);
    const pkg = this.packages.get(key);
    if (!pkg) {
      if (this.packages.has(makeStoreKey('builtin', undefined, slug))) {
        throw new Error(`BUILTIN_METHODOLOGY_CANNOT_BE_REMOVED:methodology.${slug}`);
      }
      return false;
    }
    if (existsSync(pkg.rootDir)) {
      rmSync(pkg.rootDir, { recursive: true, force: true });
    }
    this.packages.delete(key);
    // Re-sync registry so removing a project override restores the inherited app/builtin descriptor
    this.syncRegistryForId(`methodology.${slug}`, options.projectId);
    return true;
  }

  readDocument(methodologyId: string, relPath = 'METHODOLOGY.md', projectId?: string): MethodologyReadResult {
    const pkg = this.resolvePackage(methodologyId, projectId);
    if (!pkg) {
      throw new Error(`METHODOLOGY_NOT_FOUND:${methodologyId}`);
    }
    const safeRel = assertSafeRelPath(relPath);
    const realRoot = realpathSync(resolve(pkg.rootDir));
    const targetAbs = resolve(realRoot, safeRel);
    if (!existsSync(targetAbs)) {
      throw new Error(`METHODOLOGY_DOCUMENT_NOT_FOUND:${methodologyId}:${safeRel}`);
    }
    const realTarget = realpathSync(targetAbs);
    const rel = relative(realRoot, realTarget);
    if (rel.startsWith('..') || isAbsolute(rel)) {
      throw new Error(`METHODOLOGY_PATH_TRAVERSAL_BLOCKED:${relPath}`);
    }
    const content = readFileSync(realTarget, 'utf8');
    const fileNode = pkg.files.find((f) => f.relPath === safeRel);
    return {
      methodologyId: pkg.id,
      relPath: safeRel,
      kind: fileNode?.kind ?? classifyMethodologyFile(safeRel),
      content,
      revision: pkg.revision,
      scope: pkg.scope,
      outboundLinks: fileNode?.outboundLinks ?? [],
      availableFiles: pkg.files.map((f) => ({ relPath: f.relPath, kind: f.kind })),
    };
  }

  getApprovedMethodologyRoots(projectId?: string): string[] {
    return this.listMethodologies(projectId).map((p) => p.rootDir);
  }
}
