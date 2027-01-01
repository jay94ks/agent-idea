import { createHash, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ImmutableArtifactStore, assertPathWithinRoot, type ToolGateway, type ToolGatewayContext } from '@agent-idea/workspace';
import type { ChecklistRecord } from '@agent-idea/contracts';

export const BATCH_LIMIT = 16 * 1024 * 1024;
const GLB = 'model/gltf-binary';
const sha = (value: string | Buffer) => createHash('sha256').update(value).digest('hex');
const inputRoot = (root: string, project: string) => join(root, 'chat-inputs', sha(project));

interface SelectedFile { name: string; mimeType: string; dataUrl?: string }
export interface AttachmentManifest {
  name: string;
  mimeType: string;
  sizeBytes: number;
  // Earlier history only included the fields above.
  id?: string;
  sha256?: string;
  sourceMessageId?: string;
  scope?: 'REFERENCE' | 'EDITABLE_IMPORT';
}

export function captureBatch(root: string, project: string, message: string, files: SelectedFile[]) {
  if (files.length > 8) throw new Error('ATTACHMENT_COUNT_LIMIT');
  let remaining = BATCH_LIMIT;
  const decoded = files.map(({ name, mimeType, dataUrl }) => {
    if (!name || name.length > 255 || /[\\/\x00-\x1f]/.test(name)) throw new Error('INVALID_ATTACHMENT_NAME');
    if (!dataUrl || dataUrl.length > 128 + Math.ceil(remaining / 3) * 4) throw new Error('ATTACHMENT_MISSING_OR_TOO_LARGE');
    const header = /^data:([\w.+/-]*);base64,/i.exec(dataUrl);
    if (!header) throw new Error('INVALID_ATTACHMENT_DATA');
    const b64 = dataUrl.slice(header[0].length);
    const bytes = Buffer.from(b64, 'base64');
    remaining -= bytes.length;
    if (!bytes.length || remaining < 0 || bytes.toString('base64') !== b64) throw new Error('INVALID_ATTACHMENT_SIZE_OR_ENCODING');
    const model = /\.glb$/i.test(name);
    const magic = bytes.toString('latin1', 0, 4) === 'glTF';
    if (model) {
      if (!magic || bytes.length < 20 || bytes.readUInt32LE(4) !== 2 ||
          bytes.readUInt32LE(8) !== bytes.length || bytes.readUInt32LE(12) > bytes.length - 20 ||
          bytes.toString('ascii', 16, 20) !== 'JSON') throw new Error('INVALID_GLB_CONTAINER');
      mimeType = GLB;
    } else if (magic || !/^(image\/(png|jpeg|webp|gif)|application\/(pdf|json)|text\/(plain|markdown))$/.test(mimeType)
      || mimeType !== header[1]) {
      throw new Error('UNSUPPORTED_ATTACHMENT_TYPE');
    }
    return { name, mimeType, bytes, model, dataUrl };
  });
  const store = new ImmutableArtifactStore(inputRoot(root, project));
  return decoded.map(({ name, mimeType, bytes, model, dataUrl }) => {
    const rec = store.ingestBytes(randomUUID(), name, bytes, model ? 'EDITABLE_IMPORT' : 'REFERENCE', message, {
      classification: 'INTERNAL', retention: 'PROJECT', allowedRecipients: [project],
      allowedDestinations: model ? ['local'] : ['local', 'openai'],
    });
    const manifest: AttachmentManifest = { name, mimeType, id: rec.id, sizeBytes: rec.sizeBytes,
      sha256: rec.sha256, scope: rec.scope, sourceMessageId: message };
    const allowed = rec.policy.allowedDestinations.includes('openai');
    return { manifest, prompt: { id: rec.id, filename: name, mimeType, policyAllowedForOpenAI: allowed,
      ...(allowed ? { dataUrl } : {}) } };
  });
}

export function modelReader(root: string, project: string, targets: Record<string, number>,
  current: () => Record<string, ChecklistRecord>,
  history: ReadonlyArray<{ id: string; role: string; attachments?: AttachmentManifest[] }>) {
  const allowed = new Map<string, { item: AttachmentManifest; checklist: string; message: string }>();
  for (const c of Object.values(current())) {
    if (targets[c.id] !== c.generation) continue;
    const m = history.find(msg => msg.role === 'user' && msg.id === c.reasonId);
    for (const item of m?.attachments ?? []) {
      if (item.id && item.sourceMessageId === m?.id && item.mimeType === GLB && item.scope === 'EDITABLE_IMPORT')
        allowed.set(item.id, { item, checklist: c.id, message: c.reasonId });
    }
  }
  if (!allowed.size) return undefined;
  return (id: string) => {
    const grant = allowed.get(id);
    const c = grant && current()[grant.checklist];
    if (!grant || !c || c.reasonId !== grant.message || c.generation !== targets[c.id] ||
        ['DONE', 'ARCHIVED', 'CANCELLED'].includes(c.state)) throw new Error('MODEL_NOT_ASSIGNED');
    const { sha256, sizeBytes } = grant.item;
    if (!sha256 || !/^[0-9a-f]{64}$/.test(sha256) || sizeBytes > BATCH_LIMIT) throw new Error('INVALID_MANIFEST');
    const path = assertPathWithinRoot(inputRoot(root, project), join('blobs', sha256));
    if (!existsSync(path) || statSync(path).size !== sizeBytes) throw new Error('MODEL_MISSING_OR_CHANGED');
    const bytes = readFileSync(path);
    if (sha(bytes) !== sha256) throw new Error('MODEL_HASH_MISMATCH');
    return bytes;
  };
}

export function importModel(gw: ToolGateway, grant: ToolGatewayContext, bytes: Buffer, path: string, offline: boolean) {
  if (!/^assets\/[a-z0-9][a-z0-9_-]{0,79}\.glb$/.test(path)) throw new Error('MODEL_PATH_EXPECTED');
  const outputs = new Map([[path, bytes]]);
  if (offline) {
    outputs.set(path + '.js', Buffer.from('(globalThis.__agentModels??={})[' + JSON.stringify(path) + ']="'
      + bytes.toString('base64') + '";\n'));
    outputs.set('assets/agent-glb.js', readFileSync(new URL('../../desktop/dist-electron/agent-glb.js', import.meta.url)));
  }
  const missing = [...outputs].filter(([name, content]) => {
    if (!existsSync(assertPathWithinRoot(grant.workspaceRoot, name))) return true;
    if (!gw.readWorkspaceBytes(grant, name, content.length + 1).equals(content)) throw new Error('MODEL_TARGET_EXISTS:' + name);
    return false;
  });
  const created: string[] = [];
  try {
    for (const [name, content] of missing) {
      gw.createWorkspaceAsset(grant, name, content);
      created.push(name);
    }
  } catch (e) {
    for (const name of created.reverse()) gw.deleteWorkspaceFile(grant, name);
    throw e;
  }
  return { sha256: sha(bytes), sizeBytes: bytes.length, files: [...outputs.keys()], changed: created.length > 0,
    ...(offline ? { usage: 'Classic scripts assets/agent-glb.js + ' + path + '.js. await AgentGLB.load("' + path +
      '") returns {scene,animations} with Meshopt. AgentGLB exports Three WebGLRenderer, Scene, OrthographicCamera, PerspectiveCamera, Group, Box3, Vector3, HemisphereLight, DirectionalLight, AmbientLight, AnimationMixer. No CDN.' } : {}) };
}
