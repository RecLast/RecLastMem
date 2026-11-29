import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';

const INSTRUCTIONS = [
  'RecLastMem is the user\'s persistent memory.',
  'Start with memory_index, then read only the department and project files you need.',
  'Write notes with memory_log. Never edit system/, departments/ or projects/ directly.',
  'If the user says "make it permanent", log it tagged permanent-candidate; distillation handles it later.',
  'Never store secrets.',
].join(' ');

function textResult(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return { content: [{ type: 'text', text }] };
}

function guarded(handler) {
  return async (args) => {
    try {
      return textResult(await handler(args ?? {}));
    } catch (error) {
      return {
        isError: true,
        content: [{ type: 'text', text: `${error.name ?? 'Error'}: ${error.message}` }],
      };
    }
  };
}

/**
 * Builds the MCP server with the tool set described in the plan.
 * Tool descriptions are kept short: every character here costs model context.
 */
export function createMcpServer({ service, version = '0.1.0', scanProject }) {
  const server = new McpServer({ name: 'reclastmem', version }, { instructions: INSTRUCTIONS });

  server.registerTool(
    'memory_index',
    {
      title: 'Memory index',
      description: 'Read the memory map and project list. Call this first.',
      inputSchema: {},
    },
    guarded(async () => {
      const index = await service.getIndex();
      const projects = index.projects.length
        ? index.projects.map((project) => `- ${project.slug}: ${project.title} (${project.status})`).join('\n')
        : '- none yet';
      return [
        `# RecLastMem index`,
        `Files: ${index.counts?.files ?? '?'} | Projects: ${index.counts?.projects ?? 0}`,
        index.agents,
        index.index,
        `## Manifest projects\n${projects}`,
      ].join('\n\n');
    }),
  );

  server.registerTool(
    'memory_list',
    {
      title: 'List memory files',
      description: 'List canonical memory files from the manifest, optionally filtered.',
      inputSchema: {
        scope: z.enum(['global', 'department', 'project']).optional(),
        project: z.string().optional().describe('Project slug'),
      },
    },
    guarded((args) => service.list(args)),
  );

  server.registerTool(
    'memory_read',
    {
      title: 'Read memory file',
      description: 'Read one canonical markdown file (system/, departments/ or projects/).',
      inputSchema: {
        path: z.string().describe('Relative path, for example projects/demo/decisions.md'),
      },
    },
    guarded((args) => service.read(args)),
  );

  server.registerTool(
    'memory_search',
    {
      title: 'Search memory',
      description: 'Case-insensitive text search across canonical memory files.',
      inputSchema: {
        query: z.string(),
        scope: z.string().optional().describe('Limit to a folder prefix such as projects'),
        limit: z.number().int().min(1).max(20).optional(),
      },
    },
    guarded((args) => service.search(args)),
  );

  server.registerTool(
    'memory_log',
    {
      title: 'Log a note',
      description:
        'Append a note to today\'s inbox. This is the only write path for agents. Distillation turns notes into permanent memory.',
      inputSchema: {
        agent: z.string().describe('opencode, cursor, antigravity, codex, claude or other'),
        project: z.string().optional().describe('Project slug, or none'),
        text: z.string().describe('One short fact per line. No secrets.'),
      },
    },
    guarded((args) => service.log(args)),
  );

  server.registerTool(
    'memory_inbox_pending',
    {
      title: 'Pending inbox',
      description: 'List daily notes waiting for distillation, open batches and existing proposals.',
      inputSchema: {},
    },
    guarded(() => service.inboxPending()),
  );

  server.registerTool(
    'memory_read_batch',
    {
      title: 'Read distillation batch',
      description: 'Read the raw content of one batch under inbox/processing/.',
      inputSchema: {
        file: z.string().describe('For example inbox/processing/2026-11-28-001.md'),
      },
    },
    guarded((args) => service.readProcessing(args)),
  );

  server.registerTool(
    'memory_propose',
    {
      title: 'Propose distilled changes',
      description:
        'Write distillation proposals for user confirmation. Does not touch canonical files. Conflicts must use the three fixed options.',
      inputSchema: {
        batch: z.string().optional().describe('Batch id YYYY-MM-DD-NNN; generated when omitted'),
        changes: z.array(
          z.object({
            action: z.enum(['append', 'replace_section', 'create', 'skip']),
            target: z.string().describe('Canonical .md path'),
            anchor: z.string().optional().describe('Heading the change applies to'),
            content: z.string(),
            reason: z.string().optional(),
            sources: z.array(z.string()).optional(),
            conflict: z
              .object({
                existing: z.string(),
                incoming: z.string(),
              })
              .nullable()
              .optional(),
          }),
        ),
      },
    },
    guarded((args) => service.propose(args)),
  );

  if (typeof scanProject === 'function') {
    server.registerTool(
      'project_scan',
      {
        title: 'Register and scan a project',
        description:
          'Register the current workspace folder as a project and run the first code-map scan. Use the absolute workspace root path.',
        inputSchema: {
          path: z.string().describe('Absolute path of the project folder'),
          name: z.string().optional(),
          goal: z.string().optional(),
          departments: z.array(z.string()).optional(),
          graphify: z.boolean().optional().describe('Run the code-map scan (default true)'),
        },
      },
      guarded((args) => scanProject(args)),
    );
  }

  server.registerTool(
    'graph_summary',
    {
      title: 'Graphify summary',
      description: 'Read the stored Graphify report and metadata for a project.',
      inputSchema: {
        project: z.string().describe('Project slug'),
      },
    },
    guarded((args) => service.graphSummary(args)),
  );

  return server;
}
