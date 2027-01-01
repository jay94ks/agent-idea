import { createHash } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Role } from '@agent-idea/contracts';
import type { CapabilityRegistry } from './registry.js';

export interface McpServerConfig {
  serverId: string;
  displayName: string;
  command: string;
  args: string[];
  cwd?: string;
  enabled: boolean;
  projectId?: string;
}

export interface McpHttpServerConfig {
  serverId: string;
  displayName: string;
  url: string;
  enabled: boolean;
  projectId?: string;
  headers?: Record<string, string>;
}

export class McpClientManager {
  private clients = new Map<
    string,
    {
      client: Client;
      transport: StdioClientTransport | StreamableHTTPClientTransport;
      config: McpServerConfig | McpHttpServerConfig;
    }
  >();

  constructor(private readonly registry: CapabilityRegistry) {}

  async connectStdio(config: McpServerConfig): Promise<void> {
    if (!config.enabled) {
      this.registry.setSourceAvailability(config.serverId, 'disabled');
      return;
    }

    const transport = new StdioClientTransport({
      command: config.command,
      args: config.args,
      cwd: config.cwd,
    });
    const client = new Client(
      { name: 'agent-idea-runtime', version: '0.1.0' },
      { capabilities: {} },
    );

    await client.connect(transport);
    this.clients.set(config.serverId, { client, transport, config });
    await this.registerToolsFromClient(client, config.serverId, config.projectId);
  }

  async connectStreamableHttp(config: McpHttpServerConfig): Promise<void> {
    if (!config.enabled) {
      this.registry.setSourceAvailability(config.serverId, 'disabled');
      return;
    }
    const transport = new StreamableHTTPClientTransport(new URL(config.url), {
      requestInit: config.headers ? { headers: config.headers } : undefined,
    });
    const client = new Client(
      { name: 'agent-idea-runtime', version: '0.1.0' },
      { capabilities: {} },
    );
    await client.connect(transport);
    this.clients.set(config.serverId, { client, transport, config });
    await this.registerToolsFromClient(client, config.serverId, config.projectId);
  }

  private async registerToolsFromClient(
    client: Client,
    serverId: string,
    projectId?: string,
  ): Promise<void> {
    const { tools } = await client.listTools();
    for (const tool of tools) {
      const namespacedId = `mcp.${serverId}.${tool.name}`;
      const rev = createHash('sha256')
        .update(JSON.stringify(tool.inputSchema ?? {}))
        .digest('hex')
        .slice(0, 12);

      this.registry.register({
        id: namespacedId,
        kind: 'mcp-tool',
        sourceId: serverId,
        name: tool.name,
        description: tool.description ?? '',
        revision: rev,
        availability: 'available',
        inputSchema: tool.inputSchema,
        effects: tool.annotations?.readOnlyHint ? 'read' : 'external',
        policyRef: `mcp:${serverId}`,
        projectId,
      });
    }
  }

  async disableServer(serverId: string): Promise<void> {
    this.registry.setSourceAvailability(serverId, 'disabled');
    const conn = this.clients.get(serverId);
    if (conn) {
      await conn.client.close();
      this.clients.delete(serverId);
    }
  }

  async callTool(
    namespacedId: string,
    args: Record<string, unknown>,
    role: Role,
    grantedCapabilityIds: string[],
    projectId?: string,
  ): Promise<unknown> {
    const perm = this.registry.canInvoke(namespacedId, role, grantedCapabilityIds);
    if (!perm.allowed) {
      throw new Error(`MCP_CALL_DENIED:${perm.reason}`);
    }

    const desc = this.registry.describe(namespacedId, projectId);
    if (!desc) throw new Error(`MCP_TOOL_NOT_FOUND:${namespacedId}`);

    const conn = this.clients.get(desc.sourceId);
    if (!conn) throw new Error(`MCP_SERVER_OFFLINE:${desc.sourceId}`);

    return conn.client.callTool({ name: desc.name, arguments: args });
  }

  async closeAll(): Promise<void> {
    for (const serverId of [...this.clients.keys()]) {
      await this.disableServer(serverId);
    }
  }
}
