#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ensureMemoryRoot } from './bootstrap.js';
import { loadMachineConfig, loadMemorySettings, resolveDirs, saveMachineConfig } from './config.js';
import { createMcpServer } from './mcp.js';
import { createMemoryService } from './memory-tools.js';
import { createProjectsService } from './projects.js';
import { assertLocation } from './projects-location.js';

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

  const projectsService = createProjectsService({
    memoryRoot: config.memoryRoot,
    templateDir: path.join(repoRoot, 'base', 'projects', '_template'),
  });

  const projectInfo = async ({ slug } = {}) => {
    const list = await projectsService.list({ codePaths: config.projectPaths ?? {} });
    const projects = list.active.map((project) => ({
      slug: project.slug,
      name: project.name,
      repo: project.repo || null,
      codePath: project.codePath ?? null,
      cloned: Boolean(project.codePath),
    }));
    return { projects: slug ? projects.filter((item) => item.slug === slug) : projects };
  };

  const relocateProject = async ({ slug, path: target }) => {
    const resolved = await assertLocation({ slug, target });
    const next = {
      ...config,
      projectPaths: { ...(config.projectPaths ?? {}), [slug]: resolved },
    };
    saveMachineConfig(dirs, next);
    Object.assign(config, next);
    return { saved: true, slug, path: resolved };
  };

  const server = createMcpServer({
    service,
    version: readVersion(),
    projectInfo,
    relocateProject,
  });
  await server.connect(new StdioServerTransport());

  console.error(`RecLastMem MCP (stdio) ready at ${config.memoryRoot}`);
}

main().catch((error) => {
  console.error(`RecLastMem MCP failed: ${error.stack || error.message}`);
  process.exit(1);
});
