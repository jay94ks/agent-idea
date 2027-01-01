import {
  closeSync, constants, fstatSync, lstatSync, openSync, opendirSync, readSync, realpathSync, type BigIntStats,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from 'node:path';
import { TextDecoder } from 'node:util';
import { redactSecrets } from './information-flow.js';

export interface ReferenceGrant {
  readonly projectId: string;
  readonly alias: string;
  readonly path: string;
}

// Keep authority local to the original object. A serialized grant or another project's alias has no authority.
const grants = new WeakMap<ReferenceGrant, {
  workspace: string; identity: BigIntStats; workspaceIdentity: BigIntStats;
}>();
const textLimit = 1024 * 1024;
const pageBytes = 8192;
const pageEntries = 100;
const directoryLimit = 10_000;
const guidance = /^AGENT(?:\.(?:CNV|CRD|EXE|REV|RPT|EXP|INS))?\.md$/;
const unsafeChars = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/;
const sensitiveName = /(?:^|[._ -])(?:private|secrets?|credentials?|passwords?|passwd|auth|oauth|tokens?|api[-_]?keys?|keys?|settings|id_(?:rsa|dsa|ed25519|ecdsa)|node_modules)(?:$|[._ -])/i;
const textName = /^(?:readme|license|makefile|dockerfile|.+\.(?:txt|md|markdown|rst|adoc|csv|tsv|jsonc?|ya?ml|toml|ini|xml|html?|svg|css|scss|jsx?|[cm]js|tsx?|[cm]ts|vue|svelte|[ch]|[ch]pp|cc|hpp|hxx|cxx|cs|glsl|frag|vert|wgsl|hlsl|cmake|py|go|rs|swift|java|kt|lua|rb|gd|gdshader|godot|tscn|tres|sh|ps1|sql))$/i;

function requireSafe(condition: unknown): asserts condition {
  if (!condition) throw new Error('REFERENCE_ACCESS_DENIED');
}

function safeComponent(name: string): boolean {
  return !!name && !/^AGENTS?(?:\..+)?\.md$/i.test(name) && !/^[. ]|[. ]$|[\\/:<>|"?*\t\n\r]/.test(name) && !unsafeChars.test(name) &&
    !/^(?:con|aux|prn|nul|com\d|lpt\d)(?:\.|$)/i.test(name) &&
    !sensitiveName.test(name) && redactSecrets(name) === name;
}

function noLink(path: string): BigIntStats {
  const st = lstatSync(path, { bigint: true });
  requireSafe(!st.isSymbolicLink());
  return st;
}

function sameFile(a: BigIntStats, b: BigIntStats): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;
}

function checkedDirectory(path: string): BigIntStats {
  const st = noLink(path);
  requireSafe(st.isDirectory());
  for (let p = dirname(path); p !== dirname(p); p = dirname(p)) {
    requireSafe(noLink(p).isDirectory());
  }
  requireSafe(relative(path, realpathSync(path)) === '');
  return st;
}

function contains(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return rel !== '..' && !rel.startsWith('..' + sep) && !isAbsolute(rel);
}

function validateRoot(path: string): string {
  requireSafe(isAbsolute(path) && !/^[/\\]{2}/.test(path) && !path.split(/[/\\]/).includes('..'));
  const root = resolve(path);
  const parts = root.slice(parse(root).root.length).split(sep);
  requireSafe(parts.every(safeComponent) && !contains(root, homedir()));
  // Also recognize Windows system paths as mounted from WSL.
  const normalized = root.replace(/\\/g, '/').replace(/^(?:[a-z]:|\/mnt\/[a-z])(?=\/|$)/i, '');
  requireSafe(!!normalized && !/^\/(?:proc|sys|dev|etc|run|boot|bin|sbin|lib(?:32|64)?|usr|var|windows|system32|program files(?: \(x86\))?|programdata|\$recycle\.bin|system volume information)(?:\/|$)/i.test(normalized));
  requireSafe(!/^\/(?:tmp|mnt|home|users(?:\/[^/]+)?)$/i.test(normalized));
  return root;
}

export function grantReference(projectId: string, workspaceRoot: string, alias: string, path: string): ReferenceGrant {
  try {
    requireSafe(projectId && /^[a-z][a-z0-9_-]{0,31}$/i.test(alias) && redactSecrets(alias) === alias);
    const workspace = resolve(workspaceRoot);
    const root = validateRoot(path);
    requireSafe(!contains(workspace, root) && !contains(root, workspace));
    const identity = checkedDirectory(root);
    const workspaceIdentity = checkedDirectory(workspace);
    requireSafe(!sameFile(identity, workspaceIdentity));
    const grant = Object.freeze({ projectId, alias, path: root });
    grants.set(grant, { workspace, identity, workspaceIdentity });
    return grant;
  } catch {
    throw new Error('INVALID_REFERENCE_ROOT');
  }
}

function checkedText(path: string, limit: number, roots: string[]): Buffer {
  const before = noLink(path);
  requireSafe(before.isFile() && before.nlink === 1n && before.size <= limit);
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
  try {
    const opened = fstatSync(fd, { bigint: true });
    requireSafe(sameFile(before, opened) && opened.isFile() && opened.nlink === 1n && opened.size <= limit);
    const bytes = Buffer.alloc(Number(opened.size));
    for (let at = 0; at < bytes.length;) {
      const n = readSync(fd, bytes, at, bytes.length - at, at);
      requireSafe(n > 0);
      at += n;
    }
    const after = fstatSync(fd, { bigint: true });
    requireSafe(after.ctimeNs === opened.ctimeNs && after.size === opened.size && sameFile(after, noLink(path)));
    // Inspect the entire bounded file, even when the caller starts in the middle of a credential.
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    requireSafe(!unsafeChars.test(text) && redactSecrets(text) === text &&
      !/-----BEGIN [^-\n]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|AKIA)[\w-]{12,}/i.test(text) &&
      !/\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|authorization|private[_-]?key|secret|token)["']?[ \t]*[:=][ \t]*["']?\S/i.test(text));
    const normalized = text.replace(/\\+/g, '/').toLowerCase();
    requireSafe(roots.every(root => !normalized.includes(root.replace(/\\/g, '/').toLowerCase())));
    return bytes;
  } finally {
    closeSync(fd);
  }
}

export function readGuidance(root: string, name: string): string | undefined {
  try {
    if (!guidance.test(name) || !isAbsolute(root) || !lstatSync(join(root, name), { throwIfNoEntry: false })?.isFile()) return undefined;
    const identity = checkedDirectory(root);
    const content = checkedText(join(root, name), 4096, [root]).toString('utf8').trim();
    if (!content || !sameFile(identity, checkedDirectory(root))) return undefined;
    return content;
  } catch {
    return undefined;
  }
}

function listDirectory(path: string, offset: number) {
  requireSafe(offset < directoryLimit);
  const entries: Array<{ name: string; type: 'directory' | 'text' }> = [];
  const dir = opendirSync(path);
  try {
    let index = 0;
    // The cursor counts scanned entries, so a run of hidden files cannot cause an unbounded scan.
    while (index < offset + pageEntries && index < directoryLimit) {
      const entry = dir.readSync();
      if (!entry) return { type: 'directory' as const, entries };
      if (index++ < offset || !safeComponent(entry.name)) continue;
      const st = lstatSync(join(path, entry.name), { bigint: true, throwIfNoEntry: false });
      if (st?.isDirectory()) entries.push({ name: entry.name, type: 'directory' });
      else if (st?.isFile() && st.nlink === 1n && st.size <= textLimit && textName.test(entry.name)) {
        entries.push({ name: entry.name, type: 'text' });
      }
    }
    const more = !!dir.readSync();
    return { type: 'directory' as const, entries, ...(more && index < directoryLimit ? { nextOffset: index } : {}),
      ...(more && index === directoryLimit ? { truncated: true } : {}) };
  } finally {
    dir.closeSync();
  }
}

function textPage(bytes: Buffer, offset: number) {
  const boundary = (at: number) => at === bytes.length || (bytes[at]! & 0xc0) !== 0x80;
  requireSafe(offset <= bytes.length && boundary(offset));
  let end = Math.min(offset + pageBytes, bytes.length);
  while (!boundary(end)) end--;
  return { type: 'text' as const, content: bytes.toString('utf8', offset, end), byteLength: bytes.length,
    ...(end < bytes.length ? { nextOffset: end } : {}) };
}

export function readReference(projectId: string | undefined, workspaceRoot: string, grant: ReferenceGrant, path: string, offset: number) {
  try {
    const issued = grants.get(grant);
    requireSafe(issued && grant.projectId === projectId && issued.workspace === resolve(workspaceRoot));
    requireSafe(sameFile(issued.identity, checkedDirectory(grant.path)) &&
      sameFile(issued.workspaceIdentity, checkedDirectory(issued.workspace)));
    requireSafe(typeof path === 'string' && path.length <= 512 && Number.isSafeInteger(offset) && offset >= 0);
    const parts = path === '.' ? [] : path.split('/');
    requireSafe(parts.length <= 32 && parts.every(safeComponent));
    let target = grant.path;
    let st = issued.identity;
    for (const part of parts) {
      requireSafe(st.isDirectory());
      target = join(target, part);
      st = noLink(target);
    }
    requireSafe(contains(grant.path, realpathSync(target)));
    requireSafe(st.isDirectory() || textName.test(parts.at(-1)!));
    const page = st.isDirectory() ? listDirectory(target, offset)
      : textPage(checkedText(target, textLimit, [grant.path, issued.workspace]), offset);
    requireSafe(sameFile(st, noLink(target)) && sameFile(issued.identity, checkedDirectory(grant.path)) &&
      contains(grant.path, realpathSync(target)));
    return { alias: grant.alias, path, offset, untrusted: true as const, ...page };
  } catch {
    throw new Error('REFERENCE_ACCESS_DENIED');
  }
}
