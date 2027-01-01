import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { startInheritedIpcServer } from './ipc-server.js';

const appDataRoot = process.env.AGENT_IDEA_DATA_DIR ?? join(tmpdir(), 'agent-idea-data');
startInheritedIpcServer(appDataRoot);
