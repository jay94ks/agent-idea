import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface WindowsSandboxConfigOptions {
  projectId: string;
  workspaceRoot: string;
  writable: boolean;
  readOnlyMounts?: string[];
  allowNetwork?: boolean;
  startupCommand?: string;
}

export function resolveWinAppContainerBinary(): string | null {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [
    resolve(here, '../native/bin/agent-idea-win-sandbox.exe'),
    resolve(here, '../../native/bin/agent-idea-win-sandbox.exe'),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return c;
  }
  return null;
}

function escapeXml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Generates a Windows Sandbox (.wsb) Hyper-V configuration per project.
 * Workspace is mapped rw/ro; skill folders are always mapped ReadOnly=true.
 */
export function generateWindowsSandboxWsb(options: WindowsSandboxConfigOptions): string {
  const ws = escapeXml(resolve(options.workspaceRoot));
  const roSkills = (options.readOnlyMounts ?? []).map((p) => escapeXml(resolve(p)));
  const folders = [
    `    <MappedFolder>\n      <HostFolder>${ws}</HostFolder>\n      <ReadOnly>${options.writable ? 'false' : 'true'}</ReadOnly>\n    </MappedFolder>`,
    ...roSkills.map(
      (dir) =>
        `    <MappedFolder>\n      <HostFolder>${dir}</HostFolder>\n      <ReadOnly>true</ReadOnly>\n    </MappedFolder>`,
    ),
  ].join('\n');

  const logonBlock = options.startupCommand
    ? `\n  <LogonCommand>\n    <Command>${escapeXml(options.startupCommand)}</Command>\n  </LogonCommand>`
    : '';

  return `<Configuration>
  <VGpu>Disable</VGpu>
  <Networking>${options.allowNetwork ? 'Enable' : 'Disable'}</Networking>
  <ClipboardRedirection>Disable</ClipboardRedirection>
  <PrinterRedirection>Disable</PrinterRedirection>
  <AudioInput>Disable</AudioInput>
  <VideoInput>Disable</VideoInput>
  <ProtectedClient>Enable</ProtectedClient>
  <MappedFolders>
${folders}
  </MappedFolders>${logonBlock}
</Configuration>
`;
}

/**
 * Generates a Sandboxie-Plus (GPLv3 open-source Windows sandbox) per-project box section.
 */
export function generateSandboxieIniSection(options: WindowsSandboxConfigOptions): string {
  const boxName = `agent_idea_${options.projectId.replace(/[^a-zA-Z0-9_]/g, '_')}`;
  const ws = resolve(options.workspaceRoot);
  const lines = [
    `[${boxName}]`,
    'Enabled=y',
    'ConfigLevel=9',
    'AutoDelete=y',
    'DropAdminRights=y',
    `BlockNetworkFiles=${options.allowNetwork ? 'n' : 'y'}`,
    options.writable ? `OpenFilePath=${ws}\\*` : `ReadFilePath=${ws}\\*`,
  ];
  for (const ro of options.readOnlyMounts ?? []) {
    lines.push(`ReadFilePath=${resolve(ro)}\\*`);
  }
  return `${lines.join('\n')}\n`;
}

export function getSandboxieBoxName(projectId: string): string {
  return `agent_idea_${projectId.replace(/[^a-zA-Z0-9_]/g, '_')}`;
}
