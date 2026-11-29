import fs from 'node:fs';
import path from 'node:path';
import { atomicWrite, readIfExists } from './atomic.js';
import { parseJson } from './json.js';

const LIMIT = 50;

/**
 * Records which MCP clients connected, so the dashboard can show real usage
 * instead of guessing. Only client name/version and timestamps are stored.
 */
export function createClientRegistry({ file, now = () => new Date() }) {
  let cache = null;
  // Serialises read-modify-write cycles: record() and list() must not race.
  let queue = Promise.resolve();

  function run(task) {
    const result = queue.then(task);
    queue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  async function load() {
    if (cache) {
      return cache;
    }
    const raw = await readIfExists(file);
    if (!raw) {
      cache = { clients: [] };
      return cache;
    }
    try {
      const parsed = parseJson(raw, file);
      cache = { clients: Array.isArray(parsed.clients) ? parsed.clients : [] };
    } catch {
      cache = { clients: [] };
    }
    return cache;
  }

  async function save() {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    await atomicWrite(file, `${JSON.stringify(cache, null, 2)}\n`);
  }

  return {
    record({ name, version, tool }) {
      return run(async () => {
      const data = await load();
      const label = String(name ?? 'unknown').slice(0, 64);
      const stamp = now().toISOString();
      const key = `${label}@${version ?? ''}`;
      const existing = data.clients.find((client) => client.key === key);

      if (existing) {
        existing.lastSeen = stamp;
        existing.calls = (existing.calls ?? 0) + 1;
        if (tool) {
          existing.lastTool = String(tool).slice(0, 64);
        }
      } else {
        data.clients.push({
          key,
          name: label,
          version: version ? String(version).slice(0, 32) : null,
          firstSeen: stamp,
          lastSeen: stamp,
          calls: 1,
          lastTool: tool ? String(tool).slice(0, 64) : null,
        });
      }

      data.clients.sort((a, b) => String(b.lastSeen).localeCompare(String(a.lastSeen)));
      data.clients = data.clients.slice(0, LIMIT);
      await save();
      });
    },

    list() {
      return run(async () => {
        const data = await load();
        return data.clients;
      });
    },
  };
}
