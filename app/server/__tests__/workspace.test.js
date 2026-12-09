import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ensureMemoryRoot } from '../bootstrap.js';
import { DepartmentError, createDepartmentsService } from '../departments.js';
import { createDistillEngine } from '../distill.js';
import { runHealthCheck } from '../health.js';
import { writeManifest } from '../manifest.js';
import { createMemoryService } from '../memory-tools.js';
import { ProjectError, createProjectsService } from '../projects.js';
import { migrateLegacyProjects } from '../migrate-projects.js';

const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..');
const baseDir = path.join(repoRoot, 'base');
const templateDir = path.join(baseDir, 'projects', '_template');

async function setup() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-ws-'));
  const root = path.join(parent, 'memory');
  await ensureMemoryRoot({ root, baseDir });
  return { parent, root };
}

test('a department is created with a complete frontmatter', async () => {
  const { parent, root } = await setup();
  try {
    const departments = createDepartmentsService({ memoryRoot: root });
    await departments.create({
      id: 'video',
      name: 'Video',
      description: 'Video production',
      whenToUse: 'Any video work',
    });

    const file = path.join(root, 'departments', 'video', '_base.md');
    assert.equal(fs.existsSync(file), true);
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /owner: video/);
    assert.match(text, /name: Video/);
    assert.match(text, /status: active/);

    const health = runHealthCheck(root);
    assert.equal(health.summary.errors, 0);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('department ids are validated and reserved names are refused', async () => {
  const { parent, root } = await setup();
  try {
    const departments = createDepartmentsService({ memoryRoot: root });
    await assert.rejects(() => departments.create({ id: 'Bad Id', name: 'x' }), DepartmentError);
    await assert.rejects(() => departments.create({ id: 'system', name: 'x' }), DepartmentError);
    await assert.rejects(() => departments.create({ id: 'video' }), DepartmentError);
    await departments.create({ id: 'video', name: 'Video' });
    await assert.rejects(() => departments.create({ id: 'video', name: 'Video' }), DepartmentError);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('department and project ids cannot escape the memory root', async () => {
  const { parent, root } = await setup();
  try {
    const departments = createDepartmentsService({ memoryRoot: root });
    await departments.create({ id: 'video', name: 'Video' });
    await assert.rejects(() => departments.update('../escape', {}), DepartmentError);
    await assert.rejects(() => departments.archive('../escape'), DepartmentError);
    await assert.rejects(() => departments.restore('../escape'), DepartmentError);

    const projects = createProjectsService({ memoryRoot: root, templateDir });
    await projects.create({ slug: 'demo', name: 'Demo' });
    await assert.rejects(() => projects.update('../escape', {}), ProjectError);
    await assert.rejects(() => projects.archive('../escape'), ProjectError);
    await assert.rejects(() => projects.restore('../escape'), ProjectError);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('archiving a department moves it and keeps it restorable', async () => {
  const { parent, root } = await setup();
  try {
    const departments = createDepartmentsService({ memoryRoot: root });
    await departments.create({ id: 'video', name: 'Video' });

    const result = await departments.archive('video');
    assert.deepEqual(result.references, []);
    assert.equal(fs.existsSync(path.join(root, 'departments', 'video')), false);
    assert.equal(fs.existsSync(path.join(root, 'departments', '_archived', 'video', '_base.md')), true);

    const archivedText = fs.readFileSync(
      path.join(root, 'departments', '_archived', 'video', '_base.md'),
      'utf8',
    );
    assert.match(archivedText, /status: archived/);
    assert.match(archivedText, /archivedFrom: departments\/video/);

    await departments.restore('video');
    assert.equal(fs.existsSync(path.join(root, 'departments', 'video', '_base.md')), true);
    assert.match(
      fs.readFileSync(path.join(root, 'departments', 'video', '_base.md'), 'utf8'),
      /status: active/,
    );
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('references reports the projects that use a department', async () => {
  const { parent, root } = await setup();
  try {
    const departments = createDepartmentsService({ memoryRoot: root });
    const projects = createProjectsService({ memoryRoot: root, templateDir });
    await departments.create({ id: 'video', name: 'Video' });
    await projects.create({ slug: 'demo', name: 'Demo', departments: ['video'] });

    const references = departments.references('video');
    assert.equal(references.length, 1);
    assert.equal(references[0].slug, 'demo');
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('a project is created from the template with departments', async () => {
  const { parent, root } = await setup();
  try {
    const projects = createProjectsService({ memoryRoot: root, templateDir });
    await projects.create({ slug: 'demo', name: 'Demo', goal: 'Ship it', departments: ['software'] });

    const index = fs.readFileSync(path.join(root, 'projects', 'demo', 'index.md'), 'utf8');
    assert.match(index, /owner: demo/);
    assert.match(index, /name: Demo/);
    assert.match(index, /departments: \[software\]/);
    assert.match(index, /department: software/);
    assert.match(index, /also: \[\]/);
    assert.match(index, /status: active/);
    assert.equal(fs.existsSync(path.join(root, 'projects', 'demo', 'decisions.md')), true);

    const health = runHealthCheck(root);
    assert.equal(health.summary.errors, 0);
    assert.equal(
      health.issues.some((issue) => issue.code === 'missing-department'),
      false,
      'a project with a department must not warn',
    );
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('health ignores example links inside code spans but still reports real broken links', async () => {
  const { parent, root } = await setup();
  try {
    const clean = runHealthCheck(root);
    assert.equal(
      clean.issues.some((issue) => issue.code === 'broken-wikilink'),
      false,
      'schema examples inside backticks are documentation, not links',
    );

    fs.appendFileSync(path.join(root, 'system', 'rules.md'), '\nSee [[MissingPage]].\n');
    const broken = runHealthCheck(root);
    assert.equal(
      broken.issues.some(
        (issue) => issue.code === 'broken-wikilink' && issue.file === 'system/rules.md',
      ),
      true,
    );
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('health warns when a project has no primary department', async () => {
  const { parent, root } = await setup();
  try {
    const projects = createProjectsService({ memoryRoot: root, templateDir });
    await projects.create({ slug: 'lonely', name: 'Lonely' });
    const health = runHealthCheck(root);
    const issue = health.issues.find((entry) => entry.code === 'missing-department');
    assert.ok(issue, 'missing department must be reported');
    assert.equal(issue.file, 'projects/lonely/index.md');
    assert.equal(issue.severity, 'warning');
    assert.equal(health.summary.errors, 0);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('project slugs are validated and archived projects can be restored', async () => {
  const { parent, root } = await setup();
  try {
    const projects = createProjectsService({ memoryRoot: root, templateDir });
    await assert.rejects(() => projects.create({ slug: 'Bad Slug', name: 'x' }), ProjectError);
    await assert.rejects(() => projects.create({ slug: '_template', name: 'x' }), ProjectError);

    await projects.create({ slug: 'demo', name: 'Demo' });
    await projects.archive('demo');
    assert.equal(fs.existsSync(path.join(root, 'projects', '_archived', 'demo', 'index.md')), true);

    const list = await projects.list();
    assert.equal(list.active.length, 0);
    assert.equal(list.archived.length, 1);
    assert.equal(list.archived[0].status, 'archived');

    await projects.restore('demo');
    const after = await projects.list();
    assert.equal(after.active.length, 1);
    assert.equal(after.active[0].status, 'active');
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('archived content is hidden from the manifest and search but checked by health', async () => {
  const { parent, root } = await setup();
  try {
    const departments = createDepartmentsService({ memoryRoot: root });
    await departments.create({ id: 'video', name: 'Video' });
    await departments.archive('video');
    await writeManifest(root);
    assert.equal(
      fs.existsSync(path.join(root, 'system', 'map.json')),
      true,
      'manifest rebuild must refresh the memory map',
    );

    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
    assert.equal(
      manifest.files.some((file) => file.path.includes('_archived')),
      false,
      'manifest must not include archived files',
    );

    const service = createMemoryService({ memoryRoot: root });
    const search = await service.search({ query: 'Video' });
    assert.equal(search.results.some((hit) => hit.path.includes('_archived')), false);

    // Health reads the archive: a broken link inside it must be reported.
    const archivedFile = path.join(root, 'departments', '_archived', 'video', '_base.md');
    fs.appendFileSync(archivedFile, '\nSee [[MissingPage]].\n');
    const health = runHealthCheck(root);
    assert.equal(health.issues.some((issue) => issue.file.includes('_archived')), true);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('distillation keeps an archived target pending instead of writing', async () => {
  const { parent, root } = await setup();
  try {
    const departments = createDepartmentsService({ memoryRoot: root });
    await departments.create({ id: 'video', name: 'Video' });
    await departments.archive('video');

    fs.writeFileSync(path.join(root, 'inbox', '2026-11-27.md'), '### 10:00 | cursor | demo\n- x\n');
    const engine = createDistillEngine({ memoryRoot: root, settings: { distill: { autoApply: 'conflicts-only' } } });
    const started = await engine.start();
    const batch = started.batches[0].batch;

    fs.writeFileSync(
      path.join(root, 'proposals', `${batch}.json`),
      JSON.stringify({
        batch,
        status: 'pending',
        changes: [
          {
            action: 'append',
            target: 'departments/_archived/video/_base.md',
            anchor: '## Principles',
            content: '- nope',
          },
        ],
      }),
    );

    const result = await engine.apply({ batch });
    assert.equal(result.applied, 0);
    assert.equal(result.complete, false);
    assert.equal(result.pending[0].reason, 'target-archived');
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test('legacy settings.projects are migrated once', async () => {
  const { parent, root } = await setup();
  try {
    let settings = {
      projects: [{ slug: 'legacy', codePath: 'D:\\work\\legacy' }],
    };
    let config = { port: 47831, host: '127.0.0.1' };

    const result = await migrateLegacyProjects({
      memoryRoot: root,
      settings,
      config,
      templateDir,
      saveSettings: (next) => {
        settings = next;
      },
      saveConfig: (next) => {
        config = next;
      },
    });

    assert.equal(result.migrated, 1);
    assert.deepEqual(settings.projects, []);
    assert.equal(config.projectPaths.legacy, 'D:\\work\\legacy');
    assert.equal(fs.existsSync(path.join(root, 'projects', 'legacy', 'index.md')), true);

    const second = await migrateLegacyProjects({
      memoryRoot: root,
      settings,
      config,
      templateDir,
      saveSettings: () => {},
      saveConfig: () => {},
    });
    assert.equal(second.migrated, 0);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});
