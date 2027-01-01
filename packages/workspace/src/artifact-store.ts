import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import type { InfoPolicy } from './information-flow.js';

export interface InputManifestRecord {
  id: string;
  originalName: string;
  sizeBytes: number;
  sha256: string;
  scope: 'REFERENCE' | 'EDITABLE_IMPORT';
  sourceMessageId: string;
  blobPath: string;
  policy: InfoPolicy;
  replacesId?: string;
}

export function assertPathWithinRoot(rootDir: string, targetPath: string): string {
  const realRoot = realpathSync(resolve(rootDir));
  const candidate = isAbsolute(targetPath) ? resolve(targetPath) : resolve(realRoot, targetPath);

  // Check existing parent/target realpath to prevent symlink/junction traversal
  let checkPath = candidate;
  while (!existsSync(checkPath)) {
    const parent = dirname(checkPath);
    if (parent === checkPath) break;
    checkPath = parent;
  }
  const realCheck = existsSync(checkPath) ? realpathSync(checkPath) : checkPath;
  const rel = relative(realRoot, realCheck);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`PATH_TRAVERSAL_BLOCKED:${targetPath}`);
  }
  const relCandidate = relative(realRoot, candidate);
  if (relCandidate.startsWith('..') || isAbsolute(relCandidate)) {
    throw new Error(`PATH_ESCAPE_BLOCKED:${targetPath}`);
  }
  return candidate;
}

export class ImmutableArtifactStore {
  private readonly blobsDir: string;
  private manifests = new Map<string, InputManifestRecord>();

  constructor(private readonly storeRoot: string) {
    this.blobsDir = join(storeRoot, 'blobs');
    mkdirSync(this.blobsDir, { recursive: true });
  }

  ingestBytes(
    id: string,
    originalName: string,
    bytes: Buffer,
    scope: 'REFERENCE' | 'EDITABLE_IMPORT',
    sourceMessageId: string,
    policy: InfoPolicy,
    replacesId?: string,
  ): InputManifestRecord {
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const blobPath = join(this.blobsDir, sha256);
    if (!existsSync(blobPath)) {
      writeFileSync(blobPath, bytes);
    }
    const record: InputManifestRecord = {
      id,
      originalName,
      sizeBytes: bytes.length,
      sha256,
      scope,
      sourceMessageId,
      blobPath,
      policy,
      replacesId,
    };
    this.manifests.set(id, record);
    return record;
  }

  readBytes(id: string): Buffer {
    const m = this.manifests.get(id);
    if (!m) throw new Error(`Artifact ${id} not found`);
    return readFileSync(m.blobPath);
  }

  getManifest(id: string): InputManifestRecord | undefined {
    return this.manifests.get(id);
  }
}
