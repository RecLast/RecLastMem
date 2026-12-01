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
    assert.deepEqual(calls[0], ['tool', 'install', '--force', 'graphifyy']);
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
