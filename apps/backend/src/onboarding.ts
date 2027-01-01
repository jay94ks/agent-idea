import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { GitWorkspaceManager } from '@agent-idea/workspace';

export type ProjectSourceKind = 'NEW' | 'LOCAL_GIT' | 'LOCAL_FOLDER';
export type OnboardingState = 'INITIALIZING' | 'DISCOVERING' | 'READY' | 'NEEDS_ATTENTION' | 'FAILED';

export interface ProjectSource {
  kind: ProjectSourceKind;
  canonicalIdentity: string;
  selectedBranch?: string;
  managedWorkspaceRef: string;
  baselineCommit: string;
  integrationHead: string;
}

export interface OnboardingRun {
  id: string;
  projectId: string;
  mode: 'NEW' | 'IMPORT' | 'REOPEN';
  ownerCoordinatorId: string;
  ownershipEpoch: number;
  pinnedBaseline: string;
  contextRevision: number;
  state: OnboardingState;
  error?: string;
}

export interface ContextObservation {
  id: string;
  kind: 'OBSERVED' | 'INFERRED' | 'UNKNOWN' | 'RECOMMENDATION';
  statement: string;
  sourceRefs: string[];
  verified: boolean;
}

export interface ManagedProjectRecord {
  projectId: string;
  name: string;
  source: ProjectSource;
  onboarding: OnboardingRun;
  observations: ContextObservation[];
  executionMode: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION';
  paused: boolean;
  dbPath: string;
}

export class OnboardingManager {
  private projects = new Map<string, ManagedProjectRecord>();
  private gitMgr: GitWorkspaceManager;
  private readonly registryPath: string;

  constructor(private readonly appDataRoot: string) {
    mkdirSync(appDataRoot, { recursive: true });
    this.gitMgr = new GitWorkspaceManager(join(appDataRoot, 'worktrees'));
    this.registryPath = join(appDataRoot, 'projects.json');
    this.loadRegistry();
  }

  private loadRegistry(): void {
    if (!existsSync(this.registryPath)) return;
    try {
      const raw = readFileSync(this.registryPath, 'utf8');
      const parsed = JSON.parse(raw) as ManagedProjectRecord[];
      if (Array.isArray(parsed)) {
        for (const rec of parsed) {
          if (rec?.projectId) {
            this.projects.set(rec.projectId, rec);
          }
        }
      }
    } catch {
      // Ignore corrupt registry on boot
    }
  }

  private saveRegistry(): void {
    try {
      mkdirSync(this.appDataRoot, { recursive: true });
      writeFileSync(this.registryPath, JSON.stringify([...this.projects.values()], null, 2), 'utf8');
    } catch {
      // Best-effort persistence
    }
  }

  createNewProject(projectId: string, name = 'Untitled Project', targetDir?: string): ManagedProjectRecord {
    const existing = this.projects.get(projectId);
    if (existing) return existing; // Idempotent provisioning

    if (!targetDir || !targetDir.trim()) {
      throw new Error('FOLDER_PATH_REQUIRED: A project cannot start without a folder path');
    }

    const managedRepo = resolve(targetDir.trim());
    if (existsSync(managedRepo) && readdirSync(managedRepo).length > 0) {
      throw new Error(`TARGET_DIR_NONEMPTY_USE_IMPORT:${managedRepo}`);
    }

    const baselineCommit = this.gitMgr.initManagedRepo(managedRepo);
    const record: ManagedProjectRecord = {
      projectId,
      name,
      source: {
        kind: 'NEW',
        canonicalIdentity: managedRepo,
        managedWorkspaceRef: managedRepo,
        baselineCommit,
        integrationHead: baselineCommit,
      },
      onboarding: {
        id: `onb-${projectId}-1`,
        projectId,
        mode: 'NEW',
        ownerCoordinatorId: `coord-${projectId}`,
        ownershipEpoch: 1,
        pinnedBaseline: baselineCommit,
        contextRevision: 1,
        state: 'READY',
      },
      observations: [],
      executionMode: 'RESTRICTED',
      paused: false,
      dbPath: join(this.appDataRoot, 'dbs', `${projectId}.db`),
    };
    mkdirSync(join(this.appDataRoot, 'dbs'), { recursive: true });
    this.projects.set(projectId, record);
    this.saveRegistry();
    return record;
  }

  importLocalFolder(projectId: string, name: string, sourceFolder: string): ManagedProjectRecord {
    const canonical = resolve(sourceFolder);
    const managedRepo = join(this.appDataRoot, 'repos', projectId);
    const baselineCommit = this.gitMgr.importFolderBaseline(canonical, managedRepo);

    const record: ManagedProjectRecord = {
      projectId,
      name,
      source: {
        kind: 'LOCAL_FOLDER',
        canonicalIdentity: canonical,
        managedWorkspaceRef: managedRepo,
        baselineCommit,
        integrationHead: baselineCommit,
      },
      onboarding: {
        id: `onb-${projectId}-import`,
        projectId,
        mode: 'IMPORT',
        ownerCoordinatorId: `coord-${projectId}`,
        ownershipEpoch: 1,
        pinnedBaseline: baselineCommit,
        contextRevision: 1,
        state: 'DISCOVERING',
      },
      observations: [
        {
          id: 'obs-1',
          kind: 'OBSERVED',
          statement: `Imported folder baseline from ${canonical} at commit ${baselineCommit}`,
          sourceRefs: [`git:${baselineCommit}`],
          verified: true,
        },
      ],
      executionMode: 'RESTRICTED',
      paused: false,
      dbPath: join(this.appDataRoot, 'dbs', `${projectId}.db`),
    };
    mkdirSync(join(this.appDataRoot, 'dbs'), { recursive: true });
    this.projects.set(projectId, record);
    this.saveRegistry();
    return record;
  }

  /**
   * Non-destructive import of an existing Git repository: leaves original HEAD, index, worktree, and untracked files untouched.
   */
  importExistingGitRepo(projectId: string, name: string, sourceGitRepo: string): ManagedProjectRecord {
    const canonical = resolve(sourceGitRepo);
    const sourceHead = execFileSync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', 'rev-parse', 'HEAD'],
      { cwd: canonical, encoding: 'utf8' },
    ).trim();

    const managedRepo = join(this.appDataRoot, 'repos', projectId);
    mkdirSync(managedRepo, { recursive: true });
    execFileSync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', 'clone', '--no-hardlinks', canonical, managedRepo],
      { encoding: 'utf8' },
    );

    const record: ManagedProjectRecord = {
      projectId,
      name,
      source: {
        kind: 'LOCAL_GIT',
        canonicalIdentity: canonical,
        managedWorkspaceRef: managedRepo,
        baselineCommit: sourceHead,
        integrationHead: sourceHead,
      },
      onboarding: {
        id: `onb-${projectId}-git`,
        projectId,
        mode: 'IMPORT',
        ownerCoordinatorId: `coord-${projectId}`,
        ownershipEpoch: 1,
        pinnedBaseline: sourceHead,
        contextRevision: 1,
        state: 'DISCOVERING',
      },
      observations: [
        {
          id: 'obs-git-1',
          kind: 'OBSERVED',
          statement: `Cloned read-only baseline HEAD ${sourceHead} without modifying original worktree`,
          sourceRefs: [`git:${sourceHead}`],
          verified: true,
        },
      ],
      executionMode: 'RESTRICTED',
      paused: false,
      dbPath: join(this.appDataRoot, 'dbs', `${projectId}.db`),
    };
    mkdirSync(join(this.appDataRoot, 'dbs'), { recursive: true });
    this.projects.set(projectId, record);
    this.saveRegistry();
    return record;
  }

  reopenProject(projectId: string): ManagedProjectRecord {
    const rec = this.projects.get(projectId);
    if (!rec) throw new Error(`PROJECT_NOT_FOUND:${projectId}`);
    rec.onboarding.mode = 'REOPEN';
    rec.onboarding.ownershipEpoch += 1;
    this.saveRegistry();
    return rec;
  }

  /**
   * Unified entry point: inspects folder read-only.
   * - Empty (or new) folder -> initializes NEW project.
   * - Non-empty folder -> Front Desk decides & runs non-destructive IMPORT (LOCAL_GIT or LOCAL_FOLDER).
   */
  openProjectFolder(
    projectId: string,
    name: string,
    targetDir: string,
  ): {
    project: ManagedProjectRecord;
    action: 'NEW' | 'IMPORT_GIT' | 'IMPORT_FOLDER';
    detectedEntries: string[];
    deskSummary: string;
  } {
    if (!targetDir || !targetDir.trim()) {
      throw new Error('FOLDER_PATH_REQUIRED: A project cannot start without a folder path');
    }
    const canonical = resolve(targetDir.trim());
    const entries = existsSync(canonical) ? readdirSync(canonical) : [];

    if (entries.length === 0) {
      const project = this.createNewProject(projectId, name, canonical);
      return {
        project,
        action: 'NEW',
        detectedEntries: [],
        deskSummary: `Initialized empty project folder at ${canonical}. Ready for your goals.`,
      };
    }

    const hasGit = entries.includes('.git');
    if (hasGit) {
      const project = this.importExistingGitRepo(projectId, name, canonical);
      return {
        project,
        action: 'IMPORT_GIT',
        detectedEntries: entries.slice(0, 12),
        deskSummary: `Detected existing Git repository (${entries.length} top-level entries). Created non-destructive baseline at ${project.source.baselineCommit.slice(0, 8)} and started progressive familiarization.`,
      };
    }

    const project = this.importLocalFolder(projectId, name, canonical);
    return {
      project,
      action: 'IMPORT_FOLDER',
      detectedEntries: entries.slice(0, 12),
      deskSummary: `Detected non-empty folder (${entries.length} entries: ${entries.slice(0, 5).join(', ')}). Imported read-only baseline and started progressive familiarization.`,
    };
  }

  /**
   * Phase 2 authorized remote Git clone onboarding (tested with local bare/file fixtures).
   */
  importRemoteGitRepo(projectId: string, name: string, remoteUrl: string): ManagedProjectRecord {
    const managedRepo = join(this.appDataRoot, 'repos', projectId);
    mkdirSync(managedRepo, { recursive: true });
    execFileSync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', 'clone', remoteUrl, managedRepo],
      { encoding: 'utf8' },
    );
    const baselineCommit = execFileSync(
      'git',
      ['-c', 'core.hooksPath=/dev/null', 'rev-parse', 'HEAD'],
      { cwd: managedRepo, encoding: 'utf8' },
    ).trim();

    const record: ManagedProjectRecord = {
      projectId,
      name,
      source: {
        kind: 'LOCAL_GIT',
        canonicalIdentity: remoteUrl,
        managedWorkspaceRef: managedRepo,
        baselineCommit,
        integrationHead: baselineCommit,
      },
      onboarding: {
        id: `onb-${projectId}-remote`,
        projectId,
        mode: 'IMPORT',
        ownerCoordinatorId: `coord-${projectId}`,
        ownershipEpoch: 1,
        pinnedBaseline: baselineCommit,
        contextRevision: 1,
        state: 'DISCOVERING',
      },
      observations: [
        {
          id: 'obs-remote-1',
          kind: 'OBSERVED',
          statement: `Cloned authorized remote ${remoteUrl} at ${baselineCommit}`,
          sourceRefs: [`git:${baselineCommit}`],
          verified: true,
        },
      ],
      executionMode: 'RESTRICTED',
      paused: false,
      dbPath: join(this.appDataRoot, 'dbs', `${projectId}.db`),
    };
    mkdirSync(join(this.appDataRoot, 'dbs'), { recursive: true });
    this.projects.set(projectId, record);
    this.saveRegistry();
    return record;
  }

  getProject(projectId: string): ManagedProjectRecord | undefined {
    return this.projects.get(projectId);
  }

  listProjects(): ManagedProjectRecord[] {
    return [...this.projects.values()];
  }

  setExecutionMode(
    projectId: string,
    mode: 'RESTRICTED' | 'TRUSTED_HOST_EXECUTION',
  ): ManagedProjectRecord {
    const rec = this.projects.get(projectId);
    if (!rec) throw new Error(`PROJECT_NOT_FOUND:${projectId}`);
    rec.executionMode = mode;
    this.saveRegistry();
    return rec;
  }
}
