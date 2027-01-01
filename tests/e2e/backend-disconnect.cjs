// Run after pnpm build. A live handle must not keep a disconnected backend running.
const assert = require('node:assert/strict');
const { fork } = require('node:child_process');
const { once } = require('node:events');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');

if (process.argv[2] === 'child') {
  import(pathToFileURL(join(__dirname, '../../apps/backend/dist/cli.js')).href).then(() => {
    setInterval(() => {}, 60_000);
    process.send('ready');
  });
} else (async () => {
  const root = mkdtempSync(join(tmpdir(), 'agent-idea-disconnect-'));
  const env = { ...process.env, AGENT_IDEA_DATA_DIR: root };
  delete env.OPENAI_API_KEY;
  const child = fork(__filename, ['child'], { env });
  const stopped = once(child, 'exit');
  let expired=false;
  const deadline = setTimeout(() => { expired=true; child.kill('SIGTERM'); }, 45_000);
  try {
    const ready = await Promise.race([once(child, 'message'), stopped]);
    assert.equal(ready[0], 'ready');
    child.disconnect();
    assert.deepEqual(await stopped, [0, null]);
    assert(!expired, 'backend waited for signal instead of exiting on disconnect');
    console.log('IPC disconnect closed the backend with a referenced timer');
  } finally {
    clearTimeout(deadline);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await stopped;
    rmSync(root, {recursive:true, force:true});
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
