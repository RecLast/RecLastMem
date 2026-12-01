import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../mcp.js';
import { createMemoryService } from '../memory-tools.js';
import { createDataService } from '../data/service.js';
import { createIngestService } from '../ingest.js';

test('the agent can list staged imports and read text files but not quarantined ones', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'reclastmem-ingest-mcp-'));
  const source = path.join(root, 'source');
  const memoryRoot = path.join(root, 'memory');
  fs.mkdirSync(source, { recursive: true });
  fs.mkdirSync(memoryRoot, { recursive: true });
  fs.writeFileSync(path.join(source, 'README.md'), '# Imported\n');
  fs.writeFileSync(
    path.join(source, 'secret.md'),
    'token: ghp_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA\n',
  );

  const dataService = createDataService({
    memoryRoot,
    backupsDir: path.join(root, 'backups'),
  });
  const ingestService = createIngestService({ memoryRoot, dataService });
  const scan = await ingestService.scan({ sourcePath: source, name: 'sample' });
  const service = createMemoryService({ memoryRoot });

  const server = createMcpServer({ service, dataService, ingestService, version: '0.1.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  await client.connect(clientTransport);

  try {
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);
    assert.ok(names.includes('import_list'));
    assert.ok(names.includes('import_read_manifest'));

    const list = await client.callTool({ name: 'import_list', arguments: {} });
    assert.equal(list.isError, undefined);
    assert.match(list.content[0].text, new RegExp(scan.batch));

    const manifest = await client.callTool({
      name: 'import_read_manifest',
      arguments: { batch: scan.batch },
    });
    assert.equal(manifest.isError, undefined);
    const parsed = JSON.parse(manifest.content[0].text);
    assert.deepEqual(parsed.files.map((file) => file.path), ['README.md']);

    const read = await client.callTool({
      name: 'memory_read',
      arguments: { path: `_import/${scan.batch}/README.md` },
    });
    assert.equal(read.isError, undefined);
    assert.match(read.content[0].text, /Imported/);

    const blocked = await client.callTool({
      name: 'memory_read',
      arguments: { path: `_import/${scan.batch}/secret.md` },
    });
    assert.equal(blocked.isError, true);
    assert.match(blocked.content[0].text, /secret-like content/);
  } finally {
    await client.close();
    await server.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
