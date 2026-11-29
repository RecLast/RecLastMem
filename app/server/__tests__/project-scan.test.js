import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ensureMemoryRoot } from '../bootstrap.js';
import { createProjectsService } from '../projects.js';
import { ScanError, countFiles, detectStack, scanProject, slugify } from '../project-scan.js';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
const baseDir = path.join(repoRoot, 'base');
const templateDir = path.join(baseDir, 'projects', '_template');

async function setup() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-scan-'));
  const memoryRoot = path.join(parent, 'memory');
  await ensureMemoryRoot({ root: memoryRoot, baseDir });

  const projectDir = path.join(parent, 'my-app');
  fs.mkdirSync(path.join(projectDir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, 'package.json'),
    JSON.stringify({ name: '@acme/my-app', description: 'Demo app', scripts: { dev: 'vite' } }),
    'utf8',
  );
  fs.writeFileSync(path.join(projectDir, 'tsconfig.json'), '{}', 'utf8');
  fs.writeFileSync(path.join(projectDir, 'src', 'index.ts'), 'export const a = 1;\n', 'utf8');

  return { parent, memoryRoot, projectDir };
}

function services(memoryRoot) {
  const saved = {};
  const graphifyCalls = [];
  return {
    saved,
    graphifyCalls,
    projects: createProjectsService({ memoryRoot, templateDir }),
    graphify: {
      async detect() {
        return { available: true };
      },
      async update({ slug }) {
        graphifyCalls.push(slug);
        return { nodes: 3, edges: 2 };
      },
    },
    saveProjectPath: async (slug, codePath) => {
      saved[slug] = codePath;
    },
  };
}

test('slugify normalises package names', () => {
  assert.equal(slugify('@acme/my-app'), 'my-app');
  assert.equal(slugify('My App!'), 'my-app');
});

test('detectStack finds node and typescript', async () => {
  const { parent, projectDir } = await setup();
  try {
    const stack = detectStack(projectDir);
    assert.equal(stack.includes('node'), true);
    assert.equal(stack.includes('typescript'), true);
    assert.equal(countFiles(projectDir) >= 3, true);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('scanProject registers the folder and saves the code path', async () => {
  const { parent, memoryRoot, projectDir } = await setup();
  try {
    const s = services(memoryRoot);
    const result = await scanProject({
      memoryRoot,
      targetPath: projectDir,
      projects: s.projects,
      graphify: s.graphify,
      saveProjectPath: s.saveProjectPath,
      runGraphify: true,
    });

    assert.equal(result.slug, 'my-app');
    assert.equal(result.name, '@acme/my-app');
    assert.equal(result.stack.includes('node'), true);
    assert.equal(result.graphify.ok, true);

    assert.equal(fs.existsSync(path.join(memoryRoot, 'projects', 'my-app', 'index.md')), true);
    assert.equal(s.saved['my-app'], projectDir);

    const index = fs.readFileSync(path.join(memoryRoot, 'projects', 'my-app', 'index.md'), 'utf8');
    assert.match(index, /departments: \[software\]/);
    assert.equal(s.graphifyCalls[0], 'my-app');
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('a duplicate folder name gets a numbered slug', async () => {
  const { parent, memoryRoot, projectDir } = await setup();
  try {
    const s = services(memoryRoot);
    const first = await scanProject({
      memoryRoot,
      targetPath: projectDir,
      projects: s.projects,
      graphify: s.graphify,
      saveProjectPath: s.saveProjectPath,
    });
    const second = await scanProject({
      memoryRoot,
      targetPath: projectDir,
      projects: s.projects,
      graphify: s.graphify,
      saveProjectPath: s.saveProjectPath,
    });
    assert.equal(first.slug, 'my-app');
    assert.equal(second.slug, 'my-app-2');
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('scanning inside the memory folder is refused', async () => {
  const { parent, memoryRoot } = await setup();
  try {
    const s = services(memoryRoot);
    await assert.rejects(
      () =>
        scanProject({
          memoryRoot,
          targetPath: path.join(memoryRoot, 'system'),
          projects: s.projects,
          graphify: s.graphify,
          saveProjectPath: s.saveProjectPath,
        }),
      (error) => error instanceof ScanError && error.code === 'invalid-path',
    );
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('graphify can be skipped explicitly', async () => {
  const { parent, memoryRoot, projectDir } = await setup();
  try {
    const s = services(memoryRoot);
    const result = await scanProject({
      memoryRoot,
      targetPath: projectDir,
      projects: s.projects,
      graphify: s.graphify,
      saveProjectPath: s.saveProjectPath,
      runGraphify: false,
    });
    assert.equal(result.graphify.skipped, true);
    assert.equal(s.graphifyCalls.length, 0);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
