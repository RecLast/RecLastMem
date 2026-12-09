import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createGraphify } from '../graphify.js';

test('install runs uv and refreshes detection', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-graphify-'));
  try {
    const calls = [];
    const service = createGraphify({
      memoryRoot: root,
      managedCommand: null,
      candidateCommands: ['graphify'],
      uvCommands: ['uv'],
      runCommand: async (command, args) => {
        if (command === 'uv' && args?.[0] === '--version') {
          return { stdout: 'uv 1.0.0\n', stderr: '' };
        }
        if (command === 'uv' && args?.[0] === 'tool') {
          calls.push(args);
          return { stdout: 'installed\n', stderr: '' };
        }
        if (command === 'graphify') {
          return { stdout: 'graphify 9.9.9\n', stderr: '' };
        }
        const error = new Error('not found');
        error.code = 'ENOENT';
        throw error;
      },
    });

    const result = await service.install();
    assert.equal(result.installed, true);
    assert.equal(result.detection.available, true);
    assert.deepEqual(calls[0], [
      'tool',
      'install',
      '--force',
      '--python',
      'python',
      'graphifyy==0.9.124',
    ]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('update repairs a missing runtime and retries once', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-graphify-'));
  const project = path.join(root, 'project');
  fs.mkdirSync(path.join(project, 'graphify-out'), { recursive: true });
  fs.writeFileSync(
    path.join(project, 'graphify-out', 'graph.json'),
    JSON.stringify({ nodes: [], links: [] }),
    'utf8',
  );
  fs.writeFileSync(path.join(project, 'graphify-out', 'GRAPH_REPORT.md'), '# Report\n', 'utf8');
  try {
    let updateCalls = 0;
    let installCalls = 0;
    const service = createGraphify({
      memoryRoot: root,
      managedCommand: null,
      projectPaths: { demo: project },
      candidateCommands: ['graphify'],
      uvCommands: ['uv'],
      runCommand: async (command, args) => {
        if (command === 'graphify' && args?.[0] === '--version') {
          return { stdout: 'graphify 9.9.9\n', stderr: '' };
        }
        if (command === 'graphify' && args?.[0] === 'update') {
          updateCalls += 1;
          if (updateCalls === 1) {
            throw new Error(
              'did not find executable at C:\\Users\\tester\\uv\\python\\cpython-3.13\\python.exe',
            );
          }
          return { stdout: 'ok\n', stderr: '' };
        }
        if (command === 'uv' && args?.[0] === '--version') {
          return { stdout: 'uv 1.0.0\n', stderr: '' };
        }
        if (command === 'uv' && (args?.[0] === 'python' || args?.[0] === 'tool')) {
          installCalls += 1;
          return { stdout: 'ok\n', stderr: '' };
        }
        if (command === 'git') {
          return { stdout: 'abc123\n', stderr: '' };
        }
        const error = new Error('not found');
        error.code = 'ENOENT';
        throw error;
      },
    });

    const meta = await service.update({ slug: 'demo' });
    assert.equal(updateCalls, 2);
    assert.equal(installCalls, 1);
    assert.equal(meta.nodes, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('detect falls back when graphify is not on PATH', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-graphify-'));
  try {
    const calls = [];
    const service = createGraphify({
      memoryRoot: root,
      managedCommand: null,
      candidateCommands: ['graphify', 'C:/tools/graphify.exe'],
      runCommand: async (command) => {
        calls.push(command);
        if (command === 'graphify') {
          const error = new Error('not found');
          error.code = 'ENOENT';
          throw error;
        }
        return { stdout: 'graphify 9.9.9\n', stderr: '' };
      },
    });

    const detection = await service.detect();
    assert.equal(detection.available, true);
    assert.equal(detection.graphify, 'graphify 9.9.9');
    assert.ok(calls.includes('C:/tools/graphify.exe'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
