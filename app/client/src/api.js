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

// Short-lived GET cache: moving between tabs must not refetch everything.
// Any write clears it, so a refresh after a change always sees fresh data.
const CACHE_TTL = 8000;
const cache = new Map();

export function invalidateCache() {
  cache.clear();
}

async function request(path, { method = 'GET', body, cache: cacheable = true } = {}) {
  const key = `${method} ${path}`;
  if (method === 'GET' && cacheable) {
    const hit = cache.get(key);
    if (hit && hit.expires > Date.now()) {
      return hit.data;
    }
  } else if (method !== 'GET') {
    cache.clear();
  }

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

  if (method === 'GET' && cacheable) {
    cache.set(key, { expires: Date.now() + CACHE_TTL, data: payload });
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
  distillAuto: () => request('/api/distill/auto', { method: 'POST', body: {} }),
  distillAgent: () => request('/api/distill/agent', { method: 'POST', body: {} }),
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
  gitRemote: () => request('/api/git/remote'),
  gitLog: (limit = 20) => request(`/api/git/log?limit=${limit}`),
  gitShow: (hash) => request(`/api/git/show?hash=${encodeURIComponent(hash)}`),
  gitDiff: () => request('/api/git/diff'),
  gitPush: (confirm = false) => request('/api/git/push', { method: 'POST', body: { confirm } }),
  gitCommit: (message) => request('/api/git/commit', { method: 'POST', body: { message } }),
  transferStatus: () => request('/api/transfer/status'),
  exportBackup: () => request('/api/transfer/export', { method: 'POST', body: {} }),
  uploadBackup: async (file) => {
    const form = new FormData();
    form.append('file', file);
    const response = await fetch('/api/transfer/upload', {
      method: 'POST',
      headers: { 'x-reclastmem-token': currentToken() },
      body: form,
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
  },
  importDryRun: (zipPath) =>
    request('/api/transfer/import/dry-run', { method: 'POST', body: { zipPath } }),
  importBackup: (zipPath, confirmText) =>
    request('/api/transfer/import', { method: 'POST', body: { zipPath, confirmText } }),
  dataList: () => request('/api/data'),
  dataSchema: (id) => request(`/api/data/${encodeURIComponent(id)}/schema`),
  dataRows: (id, { offset = 0, limit = 100, q = '' } = {}) =>
    request(
      `/api/data/${encodeURIComponent(id)}/rows?offset=${offset}&limit=${limit}&q=${encodeURIComponent(q)}`,
    ),
  dataAddRow: (id, values) =>
    request(`/api/data/${encodeURIComponent(id)}/rows`, { method: 'POST', body: { values } }),
  dataUpdateRow: (id, index, values) =>
    request(`/api/data/${encodeURIComponent(id)}/rows/${index}`, {
      method: 'PATCH',
      body: { values },
    }),
  dataDeleteRow: (id, index) =>
    request(`/api/data/${encodeURIComponent(id)}/rows/${index}`, { method: 'DELETE' }),
  dataDeleted: (id) => request(`/api/data/${encodeURIComponent(id)}/deleted`),
  dataRestoreRow: (id, index) =>
    request(`/api/data/${encodeURIComponent(id)}/restore/${index}`, { method: 'POST', body: {} }),
  dataProposals: () => request('/api/data/proposals'),
  dataApplyProposal: (id) =>
    request(`/api/data/proposals/${encodeURIComponent(id)}/apply`, { method: 'POST', body: {} }),
  dataDiscardProposal: (id) =>
    request(`/api/data/proposals/${encodeURIComponent(id)}/discard`, { method: 'POST', body: {} }),
  ingestList: () => request('/api/ingest'),
  ingestScan: (path, name) =>
    request('/api/ingest/scan', { method: 'POST', body: { path, name } }),
  ingestManifest: (batch) => request(`/api/ingest/${encodeURIComponent(batch)}`),
  ingestData: (batch, file, id) =>
    request(`/api/ingest/${encodeURIComponent(batch)}/data`, {
      method: 'POST',
      body: { file, id },
    }),
  ingestPlace: (batch, file, target) =>
    request(`/api/ingest/${encodeURIComponent(batch)}/place`, {
      method: 'POST',
      body: { file, target },
    }),
  ingestClear: (batch) =>
    request(`/api/ingest/${encodeURIComponent(batch)}/clear`, { method: 'POST', body: {} }),
  startIngestAgent: (batch) =>
    request(`/api/ingest/${encodeURIComponent(batch)}/agent`, { method: 'POST', body: {} }),
  agentJob: (id, since = 0) =>
    request(`/api/agent-jobs/${encodeURIComponent(id)}?since=${since}`, { cache: false }),
  activeAgentJob: (since = null) =>
    request(
      `/api/agent-jobs/active${since == null ? '' : `?since=${since}`}`,
      { cache: false },
    ),
  latestAgentJob: (batch) =>
    request(`/api/agent-jobs/latest?batch=${encodeURIComponent(batch)}`, { cache: false }),
  stopAgentJob: (id) =>
    request(`/api/agent-jobs/${encodeURIComponent(id)}/stop`, { method: 'POST', body: {} }),
  notifications: (unreadOnly = false) =>
    request(`/api/notifications${unreadOnly ? '?unread=1' : ''}`),
  readNotification: (id) =>
    request(`/api/notifications/${encodeURIComponent(id)}/read`, { method: 'POST', body: {} }),
  readAllNotifications: () => request('/api/notifications/read-all', { method: 'POST', body: {} }),
  notificationSettings: () => request('/api/notifications/settings'),
  updateNotificationSettings: (patch) =>
    request('/api/notifications/settings', { method: 'PATCH', body: patch }),
  quickNotes: () => request('/api/quick'),
  addQuickNote: (body) => request('/api/quick', { method: 'POST', body }),
  uploadCanvasImage: (body) => request('/api/canvas/image', { method: 'POST', body }),
  mapMemory: () => request('/api/map/memory'),
  mapCode: (slug) => request(`/api/map/code?slug=${encodeURIComponent(slug)}`),
  memoryLoad: () => request('/api/memory/load'),
  githubStatus: () => request('/api/github/status'),
  githubConnect: (token) => request('/api/github/connect', { method: 'POST', body: { token } }),
  githubDisconnect: () => request('/api/github/disconnect', { method: 'POST', body: {} }),
  githubRepos: () => request('/api/github/repos'),
  githubCheckMemory: (repo) =>
    request('/api/github/memory/check', { method: 'POST', body: { repo } }),
  githubCloneMemory: (body) => request('/api/github/memory/clone', { method: 'POST', body }),
  projectRoots: () => request('/api/project-roots'),
  saveProjectRoots: (roots) => request('/api/project-roots', { method: 'PUT', body: { roots } }),
  discoverLocations: () => request('/api/projects/locations/discover', { method: 'POST', body: {} }),
  setProjectLocation: (slug, path) =>
    request(`/api/projects/${encodeURIComponent(slug)}/location`, { method: 'PUT', body: { path } }),
  clientHooks: () => request('/api/clients/hooks'),
  installClientHook: (target) =>
    request(`/api/clients/hooks/${encodeURIComponent(target)}/install`, {
      method: 'POST',
      body: {},
    }),
  removeClientHook: (target) =>
    request(`/api/clients/hooks/${encodeURIComponent(target)}/remove`, {
      method: 'POST',
      body: {},
    }),
  agents: () => request('/api/agents'),
  detectAgents: () => request('/api/agents/detect', { method: 'POST', body: {} }),
  agentLogin: (key) => request(`/api/agents/${encodeURIComponent(key)}/login`, { method: 'POST', body: {} }),
  agentVerify: (key) => request(`/api/agents/${encodeURIComponent(key)}/verify`, { method: 'POST', body: {} }),
  saveAgentOrder: (order, defaultKey) =>
    request('/api/agents/order', { method: 'PUT', body: { order, defaultKey } }),
  archiveQuickNote: (id) =>
    request(`/api/quick/${encodeURIComponent(id)}/archive`, { method: 'POST', body: {} }),
  deleteQuickNote: (id) =>
    request(`/api/quick/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  updateQuickNote: (id, patch) =>
    request(`/api/quick/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch }),
  markQuickConverted: (id, target) =>
    request(`/api/quick/${encodeURIComponent(id)}/converted`, {
      method: 'POST',
      body: { target },
    }),
  board: () => request('/api/board'),
  boardToday: () => request('/api/board/today'),
  calendar: (from, to) =>
    request(`/api/calendar?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`),
  createCard: (body) => request('/api/board/cards', { method: 'POST', body }),
  updateCard: (id, body) => request(`/api/board/cards/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  archiveCard: (id) => request(`/api/board/cards/${encodeURIComponent(id)}/archive`, { method: 'POST', body: {} }),
  deleteCard: (id) => request(`/api/board/cards/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  routines: () => request('/api/routines'),
  boardRoutines: () => request('/api/board/routines'),
  createRoutine: (body) => request('/api/board/routines', { method: 'POST', body }),
  updateRoutine: (id, body) =>
    request(`/api/board/routines/${encodeURIComponent(id)}`, { method: 'PATCH', body }),
  routineDone: (id) =>
    request(`/api/board/routines/${encodeURIComponent(id)}/done`, { method: 'POST', body: {} }),
  archiveRoutine: (id) =>
    request(`/api/board/routines/${encodeURIComponent(id)}/archive`, { method: 'POST', body: {} }),
  deleteRoutine: (id) =>
    request(`/api/board/routines/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  dataAssets: () => request('/api/data/assets'),
  dataAssetBlob: async (path) => {
    const response = await fetch(`/api/data/asset?path=${encodeURIComponent(path)}`, {
      headers: { 'x-reclastmem-token': currentToken() },
    });
    if (!response.ok) {
      throw new ApiError(`HTTP ${response.status}`, 'asset-fetch-failed');
    }
    return response.blob();
  },
  dataUpload: async (file, fields = {}) => {
    const form = new FormData();
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined && value !== null && value !== '') {
        form.append(key, value);
      }
    }
    form.append('file', file);
    const response = await fetch('/api/data/upload', {
      method: 'POST',
      headers: { 'x-reclastmem-token': currentToken() },
      body: form,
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
  },
  checkup: () => request('/api/health/checkup', { method: 'POST', body: {} }),
  logs: (level = 'warn', limit = 200) =>
    request(`/api/logs?level=${encodeURIComponent(level)}&limit=${limit}`, { cache: false }),
  clients: () => request('/api/clients'),
  updateCheck: (force = false) => request(`/api/update/check${force ? '?force=1' : ''}`),
  updateInstall: () => request('/api/update/install', { method: 'POST', body: {} }),
  testMcp: () => request('/api/mcp/test', { method: 'POST', body: {} }),
  openClientFolder: (client) => request('/api/system/open-client', { method: 'POST', body: { client } }),
  obsidian: () => request('/api/obsidian'),
  graphifyStatus: () => request('/api/graphify/status'),
  graphifyInstall: () => request('/api/graphify/install', { method: 'POST', body: {} }),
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
  pickFolder: (title) => request('/api/system/pick-folder', { method: 'POST', body: { title } }),
  openUrl: (url) => request('/api/system/open-url', { method: 'POST', body: { url } }),
};
