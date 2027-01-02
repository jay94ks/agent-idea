import { createHash } from 'node:crypto';
import { lstatSync } from 'node:fs';
import { posix } from 'node:path';
import { assertPathWithinRoot, type ToolGateway, type ToolGatewayContext } from '@agent-idea/workspace';

export const isGodotProject = (path: string) => /(?:^|\/)project\.godot$/i.test(path);

export interface GodotSourceEvidence {
  projectPath: string;
  projectSha256?: string;
  mainScenePath?: string;
  mainSceneSha256?: string;
  sourceStatus: 'FOUND' | 'INVALID' | 'UNRESOLVED';
  runtime: 'NOT_RUN';
  reason?: string;
}

// Keep res:// relative to the selected project. A path in a sibling project
// can be inside the managed workspace and still be outside this resource root.
function safeParts(path: string) {
  return path.split('/').every(part => part && !/[\\:\0-\x1f]/.test(part) &&
    !/[. ]$/.test(part) && !/^(?:\.git|\.godot|\.agent-idea|node_modules)$/i.test(part));
}

function sourceBytes(gw: ToolGateway, grant: ToolGatewayContext, path: string, limit: number) {
  if (!grant.fenceValid || !safeParts(path)) throw new Error('GODOT_SOURCE_DENIED');
  let rel = '';
  for (const part of path.split('/')) {
    rel = rel ? rel + '/' + part : part;
    const stat = lstatSync(assertPathWithinRoot(grant.workspaceRoot, rel));
    if (rel === path ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory()) {
      throw new Error('GODOT_SOURCE_DENIED');
    }
  }
  const bytes = gw.readWorkspaceBytes(grant, path, limit + 1);
  return bytes.length > limit ? undefined : bytes;
}

/** A project and a scene are source evidence only. No engine, scripts or imports run here. */
export function inspectGodotSource(gw: ToolGateway, grant: ToolGatewayContext, projectPath: string) {
  const evidence: GodotSourceEvidence = { projectPath, sourceStatus: 'INVALID', runtime: 'NOT_RUN' };
  const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
  const result = (status: GodotSourceEvidence['sourceStatus'], reason?: string) => {
    evidence.sourceStatus = status;
    if (reason) evidence.reason = reason;
    return evidence;
  };
  try {
    const bytes = sourceBytes(gw, grant, projectPath, 256 * 1024);
    if (!bytes) return result('UNRESOLVED', 'GODOT_PROJECT_TOO_LARGE');
    evidence.projectSha256 = digest(bytes);
    let application = false;
    let scene: string | undefined;
    for (const line of bytes.toString('utf8').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.startsWith('[')) application = /^\[application\]\s*(?:;.*)?$/.test(trimmed);
      if (application && /^run\/main_scene\s*=/.test(trimmed)) {
        scene = trimmed.match(/^run\/main_scene\s*=\s*"([^"]+)"\s*(?:;.*)?$/)?.[1];
      }
    }
    if (!scene) return result('INVALID', 'GODOT_MAIN_SCENE_MISSING');
    if (scene.startsWith('uid://')) return result('UNRESOLVED', 'GODOT_SCENE_UID_REQUIRES_IMPORT');
    const local = scene.startsWith('res://') ? scene.slice(6) : '';
    if (!safeParts(local) || !/\.(?:tscn|scn)$/i.test(local)) return result('INVALID', 'GODOT_SCENE_PATH_INVALID');
    evidence.mainScenePath = posix.join(posix.dirname(projectPath), local);
    const resource = sourceBytes(gw, grant, evidence.mainScenePath, 512_000);
    if (!resource) return result('UNRESOLVED', 'GODOT_SCENE_TOO_LARGE');
    evidence.mainSceneSha256 = digest(resource);
    if (!resource.length || (/\.tscn$/i.test(local) && !/^\s*\[gd_scene(?:\s|\])/.test(resource.toString('utf8')))) {
      return result('INVALID', 'GODOT_SCENE_FORMAT_INVALID');
    }
    return result('FOUND');
  } catch {
    return result('INVALID', evidence.mainScenePath ? 'GODOT_SCENE_UNREADABLE' : 'GODOT_PROJECT_UNREADABLE');
  }
}
