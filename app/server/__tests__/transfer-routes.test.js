import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createApp } from '../app.js';
import { memoryCredentials, testClient } from './helpers.js';

const config = { port: 47831, host: '127.0.0.1' };

function dirs(root) {
  const configDir = path.join(root, 'config');
  return {
    configDir,
    configFile: path.join(configDir, 'config.json'),
    logsDir: path.join(configDir, 'logs'),
    secretsFile: path.join(configDir, 'secrets.json'),
    lockFile: path.join(configDir, 'instance.lock'),
    backupsDir: path.join(configDir, 'backups'),
  };
}

function seed(root) {
  fs.mkdirSync(path.join(root, 'system'), { recursive: true });
  fs.writeFileSync(path.join(root, 'system', 'rules.md'), '# Rules\n');
  fs.writeFileSync(path.join(root, 'AGENTS.md'), '# Agents\n');
}

function multipart(zipPath) {
  const boundary = '----reclastmemtest';
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="backup.zip"\r\nContent-Type: application/zip\r\n\r\n`,
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return {
    boundary,
    payload: Buffer.concat([head, fs.readFileSync(zipPath), tail]),
  };
}

test('export status, upload, dry-run and restore work over HTTP routes', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-transfer-routes-'));
  const source = path.join(root, 'source');
  const destination = path.join(root, 'destination');
  const machine = dirs(root);
  fs.mkdirSync(source, { recursive: true });
  fs.mkdirSync(destination, { recursive: true });
  seed(source);

  const common = {
    config,
    settings: { general: { language: 'en' } },
    version: '1.0.0',
    dirs: machine,
    credentials: memoryCredentials(),
    apiToken: 'test-token',
  };
  const sourceApp = createApp({ memoryRoot: source, ...common });
  const client = testClient(sourceApp, { token: 'test-token', port: config.port });
  let zipPath;
  let upload;

  try {
    const status = await client.inject({ method: 'GET', url: '/api/transfer/status' });
    assert.equal(status.statusCode, 200);
    assert.equal(status.json().git.connected, false);

    const exported = await client.inject({ method: 'POST', url: '/api/transfer/export', payload: {} });
    assert.equal(exported.statusCode, 200);
    zipPath = exported.json().path;
    assert.ok(fs.existsSync(zipPath));

    upload = multipart(zipPath);
    const uploaded = await client.inject({
      method: 'POST',
      url: '/api/transfer/upload',
      payload: upload.payload,
      headers: { 'content-type': `multipart/form-data; boundary=${upload.boundary}` },
    });
    assert.equal(uploaded.statusCode, 200);
    assert.ok(uploaded.json().zipPath.startsWith(machine.backupsDir));
  } finally {
    await sourceApp.close();
  }

  const destinationApp = createApp({ memoryRoot: destination, ...common });
  const destinationClient = testClient(destinationApp, { token: 'test-token', port: config.port });
  try {
    const uploaded = await destinationClient.inject({
      method: 'POST',
      url: '/api/transfer/upload',
      payload: upload.payload,
      headers: {
        'content-type': `multipart/form-data; boundary=${upload.boundary}`,
      },
    });
    const dry = await destinationClient.inject({
      method: 'POST',
      url: '/api/transfer/import/dry-run',
      payload: { zipPath: uploaded.json().zipPath },
    });
    assert.equal(dry.statusCode, 200);
    assert.ok(dry.json().counts.added > 0);

    const restored = await destinationClient.inject({
      method: 'POST',
      url: '/api/transfer/import',
      payload: { zipPath: uploaded.json().zipPath, confirmText: 'RESTORE' },
    });
    assert.equal(restored.statusCode, 200);
    assert.ok(restored.json().counts.added > 0);
    assert.equal(
      fs.readFileSync(path.join(destination, 'system', 'rules.md'), 'utf8'),
      '# Rules\n',
    );
  } finally {
    await destinationApp.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
