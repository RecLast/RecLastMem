import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Known MCP client configuration locations. Only these keys are accepted, so a
 * request can never point the opener at an arbitrary path.
 */
export const CLIENT_PATHS = {
  opencode: { dir: '.config/opencode', file: 'opencode.jsonc' },
  cursor: { dir: '.cursor', file: 'mcp.json' },
  antigravity: { dir: '.gemini/config', file: 'mcp_config.json' },
  codex: { dir: '.codex', file: 'config.toml' },
  claude: { dir: '.claude', file: 'mcp.json' },
};

export class ClientPathError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ClientPathError';
    this.code = code;
  }
}

export function resolveClientFolder({ client, home = os.homedir() }) {
  const entry = CLIENT_PATHS[client];
  if (!entry) {
    throw new ClientPathError('unknown-client', `unknown client: ${client}`);
  }
  const folder = path.join(home, entry.dir);
  return { folder, file: path.join(folder, entry.file) };
}

/** Creates the folder when missing so "Open folder" always works. */
export function ensureClientFolder({ client, home = os.homedir() }) {
  const { folder, file } = resolveClientFolder({ client, home });
  fs.mkdirSync(folder, { recursive: true });
  return { folder, file, exists: fs.existsSync(file) };
}
