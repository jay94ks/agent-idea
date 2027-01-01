import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface DeferredCleanupRecord {
  worktreePath: string;
  reason: string;
  attempts: number;
}

export class GitWorkspaceManager {
  private deferredCleanups: DeferredCleanupRecord[] = [];

  constructor(private readonly managedWorktreesRoot: string) {
    mkdirSync(managedWorktreesRoot, { recursive: true });
  }

  git(repoDir: string, args: string[], restricted = true): string {
    const prefixArgs = restricted
      ? ['-c', 'core.hooksPath=/dev/null', '-c', 'protocol.file.allow=never']
      : [];
    return execFileSync('git', [...prefixArgs, ...args], {
      cwd: repoDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  initManagedRepo(repoDir: string): string {
    mkdirSync(repoDir, { recursive: true });
    this.git(repoDir, ['init']);
    this.git(repoDir, ['config', 'user.email', 'runtime@agent-idea.local']);
    this.git(repoDir, ['config', 'user.name', 'AgentIdea Runtime']);
    this.git(repoDir, ['config', 'core.longpaths', 'true']);
    this.git(repoDir, ['commit', '--allow-empty', '-m', 'chore: managed baseline']);
    return this.getHead(repoDir);
  }

  /**
   * Non-destructive baseline import from an existing folder into a managed Git repository.
   */
  importFolderBaseline(sourceFolder: string, managedRepoDir: string): string {
    mkdirSync(managedRepoDir, { recursive: true });
    this.git(managedRepoDir, ['init']);
    this.git(managedRepoDir, ['config', 'user.email', 'runtime@agent-idea.local']);
    this.git(managedRepoDir, ['config', 'user.name', 'AgentIdea Runtime']);
    cpSync(resolve(sourceFolder), managedRepoDir, {
      recursive: true,
      filter: (src) => !src.includes('.git'),
    });
    this.git(managedRepoDir, ['add', '-A']);
    this.git(managedRepoDir, ['commit', '--allow-empty', '-m', 'chore: imported folder baseline']);
    return this.getHead(managedRepoDir);
  }

  getHead(repoDir: string, ref = 'HEAD'): string {
    return this.git(repoDir, ['rev-parse', ref]);
  }

  createWorktree(repoDir: string, name: string, baseCommit: string, branchName?: string): string {
    const wtPath = join(this.managedWorktreesRoot, name);
    if (existsSync(wtPath)) {
      this.removeWorktree(repoDir, wtPath);
    }
    if (branchName) {
      this.git(repoDir, ['worktree', 'add', '-b', branchName, wtPath, baseCommit]);
    } else {
      this.git(repoDir, ['worktree', 'add', '--detach', wtPath, baseCommit]);
    }
    return wtPath;
  }

  removeWorktree(repoDir: string, wtPath: string): { removed: boolean; deferred?: boolean } {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        this.git(repoDir, ['worktree', 'remove', '--force', wtPath]);
        return { removed: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (attempt === 3) {
          // Try direct rmSync if worktree metadata is stale; otherwise park deferred cleanup
          try {
            rmSync(wtPath, { recursive: true, force: true });
            this.git(repoDir, ['worktree', 'prune']);
            return { removed: true };
          } catch {
            this.deferredCleanups.push({ worktreePath: wtPath, reason: msg, attempts: attempt });
            return { removed: false, deferred: true };
          }
        }
      }
    }
    return { removed: false, deferred: true };
  }

  getDeferredCleanups(): DeferredCleanupRecord[] {
    return [...this.deferredCleanups];
  }

  /**
   * Compare-and-swap ref publication (INV-04). Fails if actual ref HEAD != expectedOldOid.
   */
  publishRefCAS(
    repoDir: string,
    targetRef: string,
    newOid: string,
    expectedOldOid: string,
  ): { published: boolean; reason?: string } {
    try {
      this.git(repoDir, ['update-ref', targetRef, newOid, expectedOldOid]);
      return { published: true };
    } catch (err) {
      return {
        published: false,
        reason: err instanceof Error ? err.message : 'GIT_CAS_FAILED',
      };
    }
  }
}
