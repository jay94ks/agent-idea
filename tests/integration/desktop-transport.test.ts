import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { BackendSupervisor } from '../../apps/desktop/src-electron/main.js';

it('resolves simultaneous renderer commands with equal caller IDs even in reverse reply order', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-transport-'));
  const script = join(dir, 'echo.cjs');
  writeFileSync(script, `
    let first;
    process.on('message', request => {
      if (!first) first = request;
      else { process.send(request); process.send(first); }
    });
  `);
  const supervisor = new BackendSupervisor(script, dir);
  try {
    const commands = ['A', 'B'].map(type => ({ id: 'snap-42', type }));
    expect(await Promise.all(commands.map(c => supervisor.request(c)))).toEqual(commands);
  } finally {
    supervisor.stop();
    rmSync(dir, { recursive: true, force: true });
  }
});
