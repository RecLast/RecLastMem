import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createProjectsService } from '../projects.js';

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-card-'));
  fs.mkdirSync(path.join(root, 'projects'), { recursive: true });
  const template = path.join(root, 'template');
  fs.mkdirSync(template, { recursive: true });
  fs.writeFileSync(path.join(template, 'index.md'), '# Project\n', 'utf8');
  fs.writeFileSync(
    path.join(template, 'tasks.md'),
    '---\ntype: tasks\nscope: project\nowner: project-slug\nstatus: active\nupdated: 2026-11-28\n---\n\n# Open Tasks\n',
    'utf8',
  );
  return {
    root,
    service: createProjectsService({
      memoryRoot: root,
      templateDir: template,
      now: () => new Date('2026-12-01T10:00:00'),
    }),
    close() {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}

test('creating a project writes a short card with the repository', async () => {
  const ctx = setup();
  try {
    await ctx.service.create({
      slug: 'demo',
      name: 'Demo',
      goal: 'Keep memory small',
      departments: ['software'],
      repo: 'acme/demo',
    });

    const index = fs.readFileSync(path.join(ctx.root, 'projects', 'demo', 'index.md'), 'utf8');
    assert.match(index, /^# Demo$/m);
    assert.match(index, /Keep memory small/);

    const tasks = fs.readFileSync(path.join(ctx.root, 'projects', 'demo', 'tasks.md'), 'utf8');
    assert.match(tasks, /owner: demo/);
    assert.match(tasks, /updated: 2026-12-01/);

    const card = fs.readFileSync(path.join(ctx.root, 'projects', 'demo', 'card.md'), 'utf8');
    assert.match(card, /owner: demo/);
    assert.match(card, /# Demo/);
    assert.match(card, /Repository: acme\/demo/);
    assert.ok(card.split(/\r?\n/).length <= 40, 'card must stay small');
  } finally {
    ctx.close();
  }
});

test('updating a project refreshes the card and keeps the repository', async () => {
  const ctx = setup();
  try {
    await ctx.service.create({ slug: 'demo', name: 'Demo', repo: 'acme/demo' });
    await ctx.service.update('demo', { goal: 'New goal', repo: 'acme/renamed' });

    const card = fs.readFileSync(path.join(ctx.root, 'projects', 'demo', 'card.md'), 'utf8');
    assert.match(card, /Goal: New goal/);
    assert.match(card, /Repository: acme\/renamed/);
  } finally {
    ctx.close();
  }
});

test('the project list exposes the repository and the code path', async () => {
  const ctx = setup();
  try {
    await ctx.service.create({ slug: 'demo', name: 'Demo', repo: 'acme/demo' });
    const list = await ctx.service.list({ codePaths: { demo: 'C:\\work\\demo' } });
    assert.equal(list.active[0].repo, 'acme/demo');
    assert.equal(list.active[0].codePath, 'C:\\work\\demo');
  } finally {
    ctx.close();
  }
});