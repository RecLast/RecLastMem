const TOKEN_META = 'meta[name="reclastmem-token"]';

/** The token is injected into index.html by the service. It is read on every request. */
export function currentToken() {
  return document.querySelector(TOKEN_META)?.getAttribute('content') ?? '';
}

/** Replaces the token after rotation so the open dashboard keeps working. */
export function updateToken(value) {
  document.querySelector(TOKEN_META)?.setAttribute('content', value);
}

export class ApiError extends Error {
  constructor(message, code, payload) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.payload = payload;
  }
}

async function request(path, { method = 'GET', body } = {}) {
  const headers = { 'x-reclastmem-token': currentToken() };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }

  const response = await fetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  if (!response.ok) {
    throw new ApiError(payload?.message ?? `HTTP ${response.status}`, payload?.error ?? 'http-error', payload);
  }
  return payload;
}

export async function loadSession() {
  const data = await request('/api/session');
  return data;
}

export const api = {
  tree: () => request('/api/tree'),
  file: (path) => request(`/api/file?path=${encodeURIComponent(path)}`),
  saveFile: (path, content, mtimeMs) =>
    request('/api/file', { method: 'PUT', body: { path, content, mtimeMs } }),
  search: (query) => request(`/api/search?q=${encodeURIComponent(query)}`),
  inboxToday: () => request('/api/inbox/today'),
  pending: () => request('/api/inbox/pending'),
  distillStart: () => request('/api/distill/start', { method: 'POST', body: {} }),
  batch: (batch) => request(`/api/distill/${encodeURIComponent(batch)}`),
  apply: (batch, decisions) =>
    request(`/api/distill/${encodeURIComponent(batch)}/apply`, { method: 'POST', body: { decisions } }),
  cancelBatch: (batch) =>
    request(`/api/distill/${encodeURIComponent(batch)}/cancel`, { method: 'POST', body: {} }),
  settings: () => request('/api/settings'),
  saveSettings: (settings) => request('/api/settings', { method: 'PUT', body: { settings } }),
  updateGeneral: (patch) => request('/api/settings/general', { method: 'PATCH', body: patch }),
  machineConfig: () => request('/api/machine-config'),
  saveMachineConfig: (config) => request('/api/machine-config', { method: 'PUT', body: { config } }),
  gitStatus: () => request('/api/git/status'),
  gitDiff: () => request('/api/git/diff'),
  gitPush: () => request('/api/git/push', { method: 'POST', body: {} }),
  checkup: () => request('/api/health/checkup', { method: 'POST', body: {} }),
  clients: () => request('/api/clients'),
  updateCheck: (force = false) => request(`/api/update/check${force ? '?force=1' : ''}`),
  testMcp: () => request('/api/mcp/test', { method: 'POST', body: {} }),
  openClientFolder: (client) => request('/api/system/open-client', { method: 'POST', body: { client } }),
  obsidian: () => request('/api/obsidian'),
  graphifyStatus: () => request('/api/graphify/status'),
  graphifyUpdate: (slug) => request('/api/graphify/update', { method: 'POST', body: { slug } }),
  graphifyRestore: (slug) => request('/api/graphify/restore', { method: 'POST', body: { slug } }),
  routines: () => request('/api/routines'),
  secrets: () => request('/api/secrets'),
  saveSecret: (name, value) => request('/api/secrets', { method: 'PUT', body: { name, value } }),
  deleteSecret: (name) => request(`/api/secrets/${encodeURIComponent(name)}`, { method: 'DELETE' }),
  rotateToken: () => request('/api/security/rotate-token', { method: 'POST', body: {} }),
  departments: () => request('/api/departments'),
  createDepartment: (body) => request('/api/departments', { method: 'POST', body }),
  updateDepartment: (id, body) => request(`/api/departments/${encodeURIComponent(id)}`, { method: 'PUT', body }),
  archiveDepartment: (id) => request(`/api/departments/${encodeURIComponent(id)}/archive`, { method: 'POST', body: {} }),
  restoreDepartment: (id) => request(`/api/departments/${encodeURIComponent(id)}/restore`, { method: 'POST', body: {} }),
  projects: () => request('/api/projects'),
  scanProject: (body) => request('/api/projects/scan', { method: 'POST', body }),
  createProject: (body) => request('/api/projects', { method: 'POST', body }),
  updateProject: (slug, body) => request(`/api/projects/${encodeURIComponent(slug)}`, { method: 'PUT', body }),
  archiveProject: (slug) => request(`/api/projects/${encodeURIComponent(slug)}/archive`, { method: 'POST', body: {} }),
  restoreProject: (slug) => request(`/api/projects/${encodeURIComponent(slug)}/restore`, { method: 'POST', body: {} }),
  reset: (mode, confirm, force) =>
    request(`/api/reset/${mode}`, { method: 'POST', body: { confirm, force } }),
  relocate: (target, mode) => request('/api/memory/relocate', { method: 'POST', body: { target, mode } }),
  restart: () => request('/api/service/restart', { method: 'POST', body: {} }),
  openFolder: (target = 'memory') => request('/api/system/open', { method: 'POST', body: { target } }),
};
