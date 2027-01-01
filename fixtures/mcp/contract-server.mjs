import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const server = new McpServer({
  name: 'contract-lookup-fixture',
  version: '1.0.0',
});

server.tool(
  'lookup_contract',
  'Read-only lookup of versioned API contract specifications',
  { contractId: z.string() },
  async ({ contractId }) => {
    const contracts = {
      'user-list': {
        version: 'v2',
        endpoint: 'GET /api/users',
        pagination: { defaultLimit: 20, maxLimit: 100 },
      },
      'status-toggle': {
        version: 'v1',
        endpoint: 'POST /api/status',
        fields: ['enabled'],
      },
    };
    const data = contracts[contractId] ?? { error: 'NOT_FOUND', contractId };
    return {
      content: [{ type: 'text', text: JSON.stringify(data) }],
    };
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
