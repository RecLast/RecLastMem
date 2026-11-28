#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ensureMemoryRoot } from './bootstrap.js';
import { loadMachineConfig, loadMemorySettings, resolveDirs } from './config.js';
import { createMcpServer } from './mcp.js';
import { createMemoryService } from './memory-tools.js';

// stdout belongs to the MCP protocol. Anything printed must go to stderr.
console.log = (...args) => console.error(...args);
console.info = (...args) => console.error(...args);

const repoRoot = path.resolve(import.meta.dirname, '..', '..');

function readVersion() {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
    return pkg.version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

async function main() {
  const dirs = resolveDirs();
  const { config } = loadMachineConfig({ repoRoot, dirs });

  await ensureMemoryRoot({
    root: config.memoryRoot,
    baseDir: path.join(repoRoot, 'base'),
  });

  loadMemorySettings(config.memoryRoot);

  const service = createMemoryService({ memoryRoot: config.memoryRoot });
  const server = createMcpServer({ service, version: readVersion() });
  await server.connect(new StdioServerTransport());

  console.error(`RecLastMem MCP (stdio) ready at ${config.memoryRoot}`);
}

main().catch((error) => {
  console.error(`RecLastMem MCP failed: ${error.stack || error.message}`);
  process.exit(1);
});
