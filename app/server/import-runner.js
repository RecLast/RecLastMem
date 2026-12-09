import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite } from './atomic.js';
import { AGENT_CATALOGUE, AgentError, isLimitError } from './agents.js';
import { runAgentOnce } from './agent-process.js';
import {
  dedupeImportedText,
  filterImportedText,
  hasKnowledge,
  readCanonicalLines,
} from './import-classify.js';
import { CANONICAL_DIRS } from './manifest.js';

const MAX_BATCH_FILES = 6;
const MAX_BATCH_LINES = 1200;
const MAX_BASE_LINES = 4000;
const MAX_EXISTING_SLUGS = 60;
const MAX_EXISTING_FILES = 250;
const MAX_EXISTING_ROUTINES = 80;
const PLAN_TIMEOUT = 10 * 60_000;
// Two planners run at once; applying their output stays serialized. The env
// override exists so the import benchmark can compare lane counts.
const IMPORT_LANES = 2;

function importLanes() {
  const value = Number(process.env.RECLASTMEM_IMPORT_LANES);
  if (!Number.isFinite(value) || value < 1) {
    return IMPORT_LANES;
  }
  return Math.min(4, Math.floor(value));
}

function localDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function localTime(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function listSlugs(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .filter((name) => !name.startsWith('_'))
      .sort()
      .slice(0, MAX_EXISTING_SLUGS);
  } catch {
    return [];
  }
}

function listCanonicalFiles(memoryRoot) {
  const files = [];
  const walk = (relative) => {
    if (files.length >= MAX_EXISTING_FILES) {
      return;
    }
    const absolute = path.join(memoryRoot, relative);
    let entries;
    try {
      entries = fs.readdirSync(absolute, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= MAX_EXISTING_FILES) {
        return;
      }
      const next = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (entry.name.startsWith('_') || entry.name === 'graphify') {
          continue;
        }
        walk(next);
      } else if (entry.name.endsWith('.md')) {
        files.push(next);
      }
    }
  };
  for (const dir of ['projects', 'departments', 'system', 'personal']) {
    walk(dir);
  }
  return files;
}

function proposalNames(memoryRoot) {
  try {
    return fs
      .readdirSync(path.join(memoryRoot, 'proposals'))
      .filter((name) => name.endsWith('.json'));
  } catch {
    return [];
  }
}

function readProposal(memoryRoot, name) {
  try {
    return JSON.parse(fs.readFileSync(path.join(memoryRoot, 'proposals', name), 'utf8'));
  } catch {
    return null;
  }
}

/**
 * Reads proposals once and indexes them by staged source path. The import loop
 * used to re-read every proposal for every pending file, which is O(files ×
 * proposals) synchronous JSON parsing.
 */
function buildProposalIndex(memoryRoot, batch) {
  const index = new Map();
  const prefix = `_import/${batch}/`;
  for (const name of proposalNames(memoryRoot)) {
    const proposal = readProposal(memoryRoot, name);
    if (!proposal || !Array.isArray(proposal.changes)) {
      continue;
    }
    for (const change of proposal.changes) {
      for (const source of Array.isArray(change.sources) ? change.sources : []) {
        const text = String(source);
        const position = text.indexOf(prefix);
        if (position === -1 || !change.target) {
          continue;
        }
        const filePath = text.slice(position + prefix.length).split('#')[0];
        const existing = index.get(filePath) ?? { name, targets: new Set() };
        existing.targets.add(change.target);
        index.set(filePath, existing);
      }
    }
  }
  return index;
}

function canonicalSectionIndex(memoryRoot, files) {
  const rows = [];
  for (const relative of files.slice(0, 150)) {
    try {
      const text = fs.readFileSync(path.join(memoryRoot, relative), 'utf8');
      const headings = text
        .split(/\r?\n/)
        .filter((line) => /^##\s/.test(line))
        .map((line) => line.trim())
        .slice(0, 20);
      if (headings.length > 0) {
        rows.push(`${relative}: ${headings.join(' | ')}`);
      }
    } catch {
      // Ignore files that vanished between listing and reading.
    }
  }
  return rows;
}

function departmentIndex(memoryRoot) {
  return listSlugs(path.join(memoryRoot, 'departments')).map((slug) => {
    try {
      const text = fs.readFileSync(
        path.join(memoryRoot, 'departments', slug, '_base.md'),
        'utf8',
      );
      const heading = text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? '';
      const scope = text.match(/^scope:\s*(.+)$/m)?.[1]?.trim() ?? '';
      return `${slug} — ${heading || slug}${scope ? ` (${scope})` : ''}`;
    } catch {
      return slug;
    }
  });
}

function routineIndex(memoryRoot) {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(memoryRoot, 'system', 'routines.json'), 'utf8'));
    return (parsed.routines ?? [])
      .filter((routine) => !routine.archivedAt && routine.active !== false)
      .slice(0, MAX_EXISTING_ROUTINES)
      .map((routine) => {
        const schedule = routine.schedule ?? {};
        const when = [schedule.type, schedule.time, (schedule.days ?? []).join(','), schedule.onDate]
          .filter(Boolean)
          .join(' ');
        return `${routine.title} [${when}]`;
      });
  } catch {
    return [];
  }
}

function readBaseContext(memoryRoot) {
  const files = [
    'AGENTS.md',
    'system/rules.md',
    'system/schema.md',
    'system/distill-protocol.md',
    'system/INDEX.md',
    'personal/profile.md',
    'personal/preferences.md',
    'system/map.json',
  ];
  const blocks = [];
  for (const relative of files) {
    try {
      let content = fs.readFileSync(path.join(memoryRoot, relative), 'utf8');
      const lines = content.split(/\r?\n/);
      if (lines.length > MAX_BASE_LINES) {
        content = lines.slice(0, MAX_BASE_LINES).join('\n');
      }
      blocks.push(`=== ${relative} ===\n${content}`);
    } catch {
      // Base guides are optional.
    }
  }
  return blocks.join('\n\n');
}

function buildBatchPrompt({
  batch,
  items,
  baseContext,
  departments,
  projects,
  routines,
  existingFiles,
  sectionIndex,
  assets,
}) {
  const files = items
    .map(
      (item) =>
        `=== STAGED FILE: ${item.file.path} (${item.lineCount} lines${
          item.file.personal ? ', PERSONAL PROFILE' : ''
        }${item.notes ? `, ${item.notes}` : ''}) ===\n${item.content}\n=== END: ${item.file.path} ===`,
    )
    .join('\n\n');

  return [
    'You are importing a batch of staged memory files into RecLastMem.',
    'Do NOT call any tools. Do not use memory_read, memory_propose, routine_add, routine_list or search.',
    'Return exactly ONE JSON object and nothing else. No markdown fences, no explanation before or after the JSON.',
    '',
    'Rules:',
    '- Write all canonical memory content, notes and routine text in English. The user interface stays Turkish.',
    '- Choose destinations under departments/<slug>/, projects/<slug>/, system/ or personal/.',
    '- Memory levels: system/ = global rules; departments/<slug>/ = shared domain knowledge; projects/<slug>/ = one actual product or codebase; personal/profile.md = one short personal profile.',
    '- CEO, GünlükBot, MailBot, İçerikBot, VideoBot and similar bots are not memory owners and are not projects. Do not create agent files, bot-named headings or bot-named targets. Extract only lasting knowledge and place it under the department or topic it belongs to. A backup policy belongs in a topic file such as departments/admin-management/backups.md; a schedule becomes a global routine with no bot name in the title.',
    '- Projects are actual products/codebases (for example RecLast Panel, RecAI), not assistants.',
    '- Routines are global. Never create one routine per bot. If an equivalent routine exists, reuse its title and schedule and put short source names in the note.',
    '- If a target would exceed 4000 lines, split it into linked part files (index.md, index-part2.md, ...).',
    '- Only link to files that already exist in the existing files list or that you create in this same plan; never invent link targets.',
    '- Never include exact addresses, exact birth dates, account numbers, tokens, private IDs or passwords.',
    '- Personal files must stay short. Use personal/profile.md for identity and personal/preferences.md for working style; never put personal memory under projects/.',
    '- Do not invent files; every staged path must appear exactly once in the "files" array.',
    '- If a file has nothing worth keeping, use status "no_change" and an empty changes array. Never emit a change with action "skip".',
    '- Set possible_duplicate true when an existing file likely already states the same fact; keep the change so the user can decide.',
    '- Set scope_question only when the right destination is genuinely unclear; never guess silently.',
    '- CSV, JSON and JSONL files are handled by the server and are not in this batch.',
    '- Imported images are stored by the server under data/assets/. To show one, put its exact path (for example data/assets/<batch>/logo.png) in a bullet; the server converts it to a relative link for the target file.',
    '',
    `Batch: ${batch}`,
    `Existing departments: ${departments.length ? departments.join(', ') : '(none)'}`,
    `Existing projects: ${projects.length ? projects.join(', ') : '(none)'}`,
    `Existing routines: ${routines.length ? routines.join(' | ') : '(none)'}`,
    `Existing canonical files: ${existingFiles.length ? existingFiles.join(', ') : '(none)'}`,
    `Imported images: ${assets.length ? assets.join(', ') : '(none)'}`,
    '',
    'Existing section headings (use these exact "## Heading" values for add_to_section):',
    sectionIndex.length ? sectionIndex.join('\n') : '(none)',
    '',
    'Output schema (compact bullets, not full file rewrites):',
    '{',
    '  "files": [',
    '    {',
    '      "path": "exact staged path from the list below",',
    '      "status": "processed" | "no_change" | "error",',
    '      "reason": "short reason",',
    '      "changes": [',
    '        {',
    '          "action": "create" | "add_to_section" | "new_section",',
    '          "target": "projects/example/index.md",',
    '          "title": "optional title for create",',
    '          "department": "primary department slug for project files",',
    '          "also": ["other", "departments"],',
    '          "links": ["[[departments/example/topic]]"],',
    '          "section": "Heading for add_to_section/new_section",',
    '          "sections": [',
    '            { "heading": "Overview", "bullets": ["short English fact", "another fact"] }',
    '          ],',
    '          "reason": "short reason",',
    '          "conflict": { "existing": "...", "incoming": "..." } | null,',
    '          "possible_duplicate": false,',
    '          "scope_question": "optional question when the scope is unclear",',
    '          "open_questions": ["..."]',
    '        }',
    '      ],',
    '      "routines": [',
    '        { "title": "Short title", "note": "Short note with source names", "type": "daily|weekly|monthly|once", "time": "HH:MM", "days": [0], "dayOfMonth": 1, "onDate": "YYYY-MM-DD" }',
    '      ]',
    '    }',
    '  ]',
    '}',
    'Use status "no_change" with an empty changes array when nothing should be written.',
    'Use status "error" only when the file cannot be understood.',
    'For add_to_section, "section" must exactly match an existing "## Heading" from the section index.',
    'For new_section, "section" is a new "## Heading"; the server appends it.',
    'Keep bullets short; do not write full markdown or frontmatter. The server composes it.',
    '',
    '=== BASE MEMORY CONTEXT ===',
    baseContext,
    '=== END BASE MEMORY CONTEXT ===',
    '',
    '=== FILES TO IMPORT ===',
    files,
    '=== END FILES TO IMPORT ===',
  ].join('\n');
}

function bulletsToMarkdown(bullets) {
  return (Array.isArray(bullets) ? bullets : [])
    .map((bullet) => String(bullet ?? '').trim())
    .filter(Boolean)
    .map((bullet) => (bullet.startsWith('- ') ? bullet : `- ${bullet}`))
    .join('\n');
}

function sectionHeading(value) {
  const heading = String(value ?? '').trim();
  if (!heading) {
    return null;
  }
  return heading.startsWith('## ') ? heading : `## ${heading.replace(/^#+\s*/, '')}`;
}

function targetScope(target) {
  if (target.startsWith('projects/')) {
    return { scope: 'project', owner: target.split('/')[1] ?? 'project' };
  }
  if (target.startsWith('departments/')) {
    return { scope: 'department', owner: target.split('/')[1] ?? 'department' };
  }
  if (target.startsWith('personal/')) {
    return { scope: 'personal', owner: 'personal' };
  }
  return { scope: 'global', owner: 'system' };
}

function rewriteAssetPaths(content, target, assets) {
  if (!assets.length || !content) {
    return content;
  }
  const directory = path.posix.dirname(target);
  let text = String(content);
  for (const asset of assets) {
    const relative = path.posix.relative(directory, asset);
    text = text.split(asset).join(relative);
  }
  return text;
}

function composePlanChange(change, file, batch, now, assets = []) {
  if (!change || typeof change.target !== 'string' || !change.target.trim()) {
    return null;
  }
  const target = change.target.trim().replace(/\\/g, '/');
  const openQuestions = Array.isArray(change.open_questions)
    ? change.open_questions.map(String).filter(Boolean)
    : [];
  const scopeQuestion = String(change.scope_question ?? change.scopeQuestion ?? '').trim() || null;
  const possibleDuplicate =
    change.possible_duplicate === true || change.possibleDuplicate === true;
  const reason = [
    String(change.reason ?? ''),
    ...openQuestions.map((question) => `Open question: ${question}`),
    scopeQuestion ? `Scope question: ${scopeQuestion}` : '',
  ]
    .filter(Boolean)
    .join(' | ');
  const sources = [`_import/${batch}/${file.path}`];
  const conflict =
    change.conflict && typeof change.conflict === 'object'
      ? {
          existing: String(change.conflict.existing ?? ''),
          incoming: String(change.conflict.incoming ?? ''),
        }
      : null;
  const sections = Array.isArray(change.sections) ? change.sections : [];
  const firstBullets = bulletsToMarkdown(sections[0]?.bullets ?? change.bullets);
  const { scope, owner } = targetScope(target);
  const facet = String(
    change.facet ?? path.basename(target, path.extname(target)),
  ).trim();
  const action = String(change.action ?? 'create');

  if (action === 'add_to_section' || action === 'new_section') {
    const heading = sectionHeading(change.section ?? sections[0]?.heading);
    if (!heading || !firstBullets) {
      return null;
    }
    return {
      action: action === 'new_section' ? 'append_section' : 'append',
      target,
      anchor: action === 'add_to_section' ? heading : null,
      section: action === 'new_section' ? heading : null,
      content: rewriteAssetPaths(`${firstBullets}\n`, target, assets),
      reason,
      sources,
      conflict,
      scope,
      department: scope === 'project' ? String(change.department ?? '').trim() || null : null,
      facet,
      possibleDuplicate,
      scopeQuestion,
    };
  }

  const body = sections.length
    ? sections
        .map((section) => {
          const heading = String(section.heading ?? '').trim() || 'Overview';
          return `## ${heading}\n${bulletsToMarkdown(section.bullets)}`;
        })
        .join('\n\n')
    : String(change.content ?? '');

  if (!body.trim()) {
    return null;
  }
  const defaultTitle = target.endsWith('/index.md')
    ? target.split('/')[1] ?? 'Overview'
    : path.basename(target, path.extname(target));
  const title = String(change.title ?? defaultTitle).trim();
  const date = localDate(now);
  const type = target.endsWith('/index.md')
    ? 'index'
    : target.endsWith('/decisions.md')
      ? 'decisions'
      : target.endsWith('/rules.md')
        ? 'rules'
        : 'summary';
  const also = Array.isArray(change.also)
    ? change.also.map(String).filter(Boolean)
    : [];
  const links = Array.isArray(change.links) ? change.links.map(String).filter(Boolean) : [];
  const frontmatter = [
    '---',
    `type: ${type}`,
    `scope: ${scope}`,
    `owner: ${owner}`,
    'status: active',
    `updated: ${date}`,
    'source: import',
    `importedAt: ${date}`,
    `facet: ${facet || 'index'}`,
    ...(scope === 'project' && change.department ? [`department: ${change.department}`] : []),
    ...(scope === 'project' && also.length ? [`also: [${also.join(', ')}]`] : []),
    ...(links.length ? [`links: [${links.map((link) => `"${link}"`).join(', ')}]`] : []),
    'depends_on: []',
    'tags: [import]',
    '---',
    '',
    `# ${title}`,
    '',
    body,
    '',
  ].join('\n');

  return {
    action: 'create',
    target,
    anchor: null,
    section: null,
    content: rewriteAssetPaths(frontmatter, target, assets),
    reason,
    sources,
    conflict,
    scope,
    department: scope === 'project' && change.department ? String(change.department).trim() : null,
    facet,
    possibleDuplicate,
    scopeQuestion,
  };
}

function parseJsonObject(text) {
  try {
    return JSON.parse(text);
  } catch {
    // Models occasionally add a trailing comma or typographic quotes. Repair
    // only those mechanical problems; a truncated plan still fails here.
    const repaired = text
      .replace(/,\s*([}\]])/g, '$1')
      .replace(/[\u201c\u201d]/g, '"')
      .replace(/[\u2018\u2019]/g, "'");
    try {
      return JSON.parse(repaired);
    } catch {
      return null;
    }
  }
}

function parsePlan(text) {
  const raw = String(text ?? '').trim();
  if (!raw) {
    throw new Error('empty agent response');
  }
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1) {
    throw new Error('agent response does not contain a JSON object');
  }
  const candidate = end > start ? raw.slice(start, end + 1) : raw.slice(start);
  const parsed = parseJsonObject(candidate);
  if (!parsed) {
    throw new Error(
      end > start
        ? 'agent response is not valid JSON (possibly truncated)'
        : 'agent response was cut before the JSON object closed',
    );
  }
  if (!Array.isArray(parsed.files)) {
    throw new Error('agent response must contain a files array');
  }
  return parsed;
}

async function appendJournal({ memoryRoot, now, batch, file, kind, targets = [], routines = [], detail = '' }) {
  const date = localDate(now());
  const filePath = path.join(memoryRoot, 'inbox', `${date}.md`);
  await fsp.mkdir(path.dirname(filePath), { recursive: true });

  let bullet;
  if (kind === 'done') {
    const targetText = targets.map((target) => `\`${target}\``).join(', ') || '(no target)';
    const routineText = routines.length ? `; routines: ${routines.join(', ')}` : '';
    bullet = `- [import \`${batch}\`] \`${file}\` → ${targetText}${routineText}`;
  } else if (kind === 'nochange') {
    bullet = `- [import \`${batch}\`] \`${file}\`: no permanent change proposed.`;
  } else if (kind === 'data') {
    bullet = `- [import \`${batch}\`] \`${file}\` → dataset \`${detail}\``;
  } else if (kind === 'asset') {
    bullet = `- [import \`${batch}\`] \`${file}\` → asset \`${detail}\``;
  } else {
    bullet = `- [import \`${batch}\`] \`${file}\` failed: ${detail}`;
  }

  const block = `\n### ${localTime(now())} | other | none\n${bullet}\n`;
  await fsp.appendFile(filePath, block, 'utf8');
}

export function createImportRunner({
  memoryRoot,
  repoRoot,
  ingest,
  memory,
  board,
  logger,
  runAgent = runAgentOnce,
}) {
  const forbiddenRoot = repoRoot ? path.resolve(repoRoot).toLowerCase() : null;

  async function loadProgress(batch) {
    try {
      const raw = await fsp.readFile(path.join(memoryRoot, '_import', batch, 'progress.json'), 'utf8');
      const parsed = JSON.parse(raw);
      return {
        done: Array.isArray(parsed.done) ? parsed.done.map(String) : [],
        noChange: Array.isArray(parsed.noChange) ? parsed.noChange.map(String) : [],
        failed: parsed.failed && typeof parsed.failed === 'object' ? parsed.failed : {},
      };
    } catch {
      return { done: [], noChange: [], failed: {} };
    }
  }

  async function saveProgress(batch, progress) {
    await atomicWrite(
      path.join(memoryRoot, '_import', batch, 'progress.json'),
      `${JSON.stringify(
        {
          batch,
          updatedAt: new Date().toISOString(),
          done: [...progress.done].sort(),
          noChange: [...progress.noChange].sort(),
          failed: progress.failed,
        },
        null,
        2,
      )}\n`,
    );
  }

  function makeBatches(items) {
    const batches = [];
    let current = { items: [], lines: 0 };
    for (const item of items) {
      const tooMany = current.items.length >= MAX_BATCH_FILES;
      const tooLong = current.lines + item.lineCount > MAX_BATCH_LINES;
      if (current.items.length > 0 && (tooMany || tooLong)) {
        batches.push(current);
        current = { items: [], lines: 0 };
      }
      current.items.push(item);
      current.lines += item.lineCount;
    }
    if (current.items.length > 0) {
      batches.push(current);
    }
    return batches;
  }

  return async function runImport({ batch, agents, job }) {
    const manifest = await ingest.manifest(batch);
    const files = (manifest.files ?? []).filter((file) => !file.quarantine);
    const validPaths = new Set(files.map((file) => file.path));
    const progress = await loadProgress(batch);
    const done = new Set(progress.done.filter((file) => validPaths.has(file)));
    const noChange = new Set(progress.noChange.filter((file) => validPaths.has(file)));
    const failed = Object.fromEntries(
      Object.entries(progress.failed).filter(([file]) => validPaths.has(file)),
    );
    const total = files.length;
    const stagingDir = path.join(memoryRoot, '_import', batch);
    const proposalIndex = buildProposalIndex(memoryRoot, batch);
    const departments = departmentIndex(memoryRoot);
    const projects = listSlugs(path.join(memoryRoot, 'projects'));
    const routines = routineIndex(memoryRoot);
    const existingFiles = listCanonicalFiles(memoryRoot);
    const sectionIndex = canonicalSectionIndex(memoryRoot, existingFiles);
    const baseContext = readBaseContext(memoryRoot);
    const now = () => new Date();
    const existingLines = readCanonicalLines(memoryRoot, CANONICAL_DIRS);
    const batchLines = new Set();

    let totalTokensIn = 0;
    let totalTokensOut = 0;
    let totalTokensCached = 0;
    let totalCost = 0;
    let totalSteps = 0;
    let totalToolCalls = 0;
    const usage = () => ({
      tokensIn: totalTokensIn,
      tokensOut: totalTokensOut,
      tokensCached: totalTokensCached,
      cost: totalCost,
      steps: totalSteps,
      toolCalls: totalToolCalls,
    });

    const journal = async (entry) => {
      try {
        await appendJournal(entry);
      } catch (error) {
        job.log('warn', `Günlük yazılamadı: ${error.message}`);
      }
    };
    const save = async () => {
      try {
        await saveProgress(batch, { done, noChange, failed });
      } catch (error) {
        job.log('warn', `İlerleme kaydedilemedi: ${error.message}`);
      }
    };

    const failFile = async (file, reason) => {
      failed[file] = reason;
      job.progress({ failure: { file, reason, agent: null } });
      job.log('err', `✗ ${file}: ${reason}`);
      await journal({ memoryRoot, now, batch, file, kind: 'failed', detail: reason });
      await save();
    };

    job.progress({
      filesRead: done.size + noChange.size,
      failedCount: Object.keys(failed).length,
      noChangeCount: noChange.size,
      currentFile: null,
    });
    if (done.size + noChange.size > 0) {
      job.log(
        'info',
        `Kaldığı yerden devam: ${done.size + noChange.size}/${total} dosya zaten işlenmiş.`,
      );
    }
    if (total === 0) {
      job.log('warn', 'Bu batch içinde işlenecek dosya yok.');
      return;
    }

    // Data files are deterministic; no agent needed.
    for (const file of files) {
      if (job.stopped()) {
        break;
      }
      if (file.kind !== 'data' || done.has(file.path) || noChange.has(file.path)) {
        continue;
      }
      job.progress({ currentFile: file.path });
      job.log('info', `→ Veri dosyası: ${file.path}`);
      try {
        const dataset = file.importedDataset
          ? { id: file.importedDataset, name: file.importedDataset }
          : await ingest.importData({ batch, file: file.path });
        done.add(file.path);
        delete failed[file.path];
        job.log('ok', `✓ ${file.path} → ${dataset.id}`);
        await journal({
          memoryRoot,
          now,
          batch,
          file: file.path,
          kind: 'data',
          detail: dataset.id,
        });
      } catch (error) {
        await failFile(file.path, error.message);
      }
      job.progress({
        filesRead: done.size + noChange.size,
        failedCount: Object.keys(failed).length,
        noChangeCount: noChange.size,
        currentFile: null,
      });
      await save();
    }

    // Images are copied to data/assets/ so markdown can reference them. The
    // planner sees their paths and may place links in the right file.
    const assets = files
      .filter((file) => file.kind === 'image' && file.importedAsset)
      .map((file) => file.importedAsset);
    for (const file of files) {
      if (job.stopped()) {
        break;
      }
      if (file.kind !== 'image' || done.has(file.path) || noChange.has(file.path)) {
        continue;
      }
      job.progress({ currentFile: file.path });
      job.log('info', `→ Görsel: ${file.path}`);
      try {
        const asset = await ingest.importImage({ batch, file: file.path });
        done.add(file.path);
        delete failed[file.path];
        assets.push(asset.path);
        job.log('ok', `✓ ${file.path} → ${asset.path}`);
        await journal({
          memoryRoot,
          now,
          batch,
          file: file.path,
          kind: 'asset',
          detail: asset.path,
        });
      } catch (error) {
        await failFile(file.path, error.message);
      }
      job.progress({
        filesRead: done.size + noChange.size,
        failedCount: Object.keys(failed).length,
        noChangeCount: noChange.size,
        currentFile: null,
      });
      await save();
    }

    // Text files are batched and resolved by one structured agent response.
    const pending = [];
    for (const file of files) {
      if (file.kind !== 'text' || done.has(file.path) || noChange.has(file.path)) {
        continue;
      }
      const existing = proposalIndex.get(file.path);
      if (existing) {
        done.add(file.path);
        delete failed[file.path];
        job.log(
          'ok',
          `✓ ${file.path} → mevcut öneri: ${[...existing.targets].map((target) => `\`${target}\``).join(', ')}`,
        );
        await save();
        continue;
      }
      let raw;
      try {
        raw = await fsp.readFile(path.join(stagingDir, file.path), 'utf8');
      } catch (error) {
        await failFile(file.path, `could not read staged file: ${error.message}`);
        continue;
      }

      const filtered = filterImportedText(raw, { personal: file.personal === true });
      if (!hasKnowledge(filtered.content)) {
        noChange.add(file.path);
        delete failed[file.path];
        job.log(
          'warn',
          `• ${file.path}: yalnızca bot talimatı/log/sohbet vardı; kalıcı bilgi çıkarılmadı.`,
        );
        await journal({
          memoryRoot,
          now,
          batch,
          file: file.path,
          kind: 'nochange',
        });
        await save();
        continue;
      }

      const deduped = dedupeImportedText(filtered.content, {
        existing: existingLines,
        batch: batchLines,
      });
      if (!hasKnowledge(deduped.content)) {
        noChange.add(file.path);
        delete failed[file.path];
        job.log(
          'warn',
          `• ${file.path}: tüm bilgi zaten hafızada veya aynı partide tekrar ediyor.`,
        );
        await journal({
          memoryRoot,
          now,
          batch,
          file: file.path,
          kind: 'nochange',
        });
        await save();
        continue;
      }

      pending.push({
        file,
        content: deduped.content,
        lineCount: deduped.content.length === 0 ? 0 : deduped.content.split(/\r?\n/).length,
        notes: [
          filtered.dropped.instruction > 0
            ? `${filtered.dropped.instruction} bot instruction(s) removed`
            : '',
          filtered.dropped.log > 0 ? `${filtered.dropped.log} log line(s) removed` : '',
          filtered.dropped.chat > 0 ? `${filtered.dropped.chat} chat line(s) removed` : '',
          filtered.dropped.sensitive > 0
            ? `${filtered.dropped.sensitive} sensitive personal line(s) removed`
            : '',
          deduped.duplicates > 0 ? `${deduped.duplicates} duplicate line(s) removed` : '',
        ]
          .filter(Boolean)
          .join(', '),
      });
    }

    const promptDir = path.join(stagingDir, '.reclastmem-import');
    await fsp.mkdir(promptDir, { recursive: true });
    const batches = makeBatches(pending);

    // Plans are independent, so two lanes can ask agents at the same time.
    // Applying proposals, routines and progress touches shared files, so it
    // happens one group at a time behind a small promise lock.
    let applyChain = Promise.resolve();
    const withApplyLock = (task) => {
      const run = applyChain.then(task, task);
      applyChain = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    };

    let batchCounter = 0;

    async function planGroup(group, lane, depth = 0) {
      batchCounter += 1;
      const batchIndex = batchCounter;
      const paths = group.items.map((item) => item.file.path);
      job.progress({ currentFile: paths.join(', ') });
      job.log('info', `→ Parti #${batchIndex} (${group.items.length} dosya): ${paths.join(', ')}`);
      const prompt = buildBatchPrompt({
        batch,
        items: group.items,
        baseContext,
        departments,
        projects,
        routines,
        existingFiles,
        sectionIndex,
        assets,
      });
      const promptFile = path.join(promptDir, `batch-${batchIndex}.md`);
      await fsp.writeFile(promptFile, prompt, 'utf8');
      const shortMessage =
        `Read the import instruction file at ${promptFile} and follow it exactly. ` +
        'Return only the JSON object.';

      let plan = null;
      let lastError = '';
      let limitOnly = agents.length > 0;
      let invalidPlan = false;
      job.log(
        'info',
        `  Parti #${batchIndex}: ${group.items.length} dosya / ${group.lines} satır; plan hazırlanıyor…`,
      );
      const planStarted = Date.now();
      const heartbeat = setInterval(() => {
        if (job.stopped()) {
          return;
        }
        const seconds = Math.round((Date.now() - planStarted) / 1000);
        job.log('info', `  Parti #${batchIndex}: plan hâlâ hazırlanıyor… (${seconds}s)`);
      }, 10_000);
      heartbeat.unref?.();

      try {
      for (const agent of agents) {
        if (job.stopped()) {
          break;
        }
        if (!agent.path) {
          limitOnly = false;
          continue;
        }
        const catalogue = agent.catalogue ?? AGENT_CATALOGUE.find((item) => item.key === agent.key);
        if (!catalogue?.args) {
          limitOnly = false;
          continue;
        }
        job.log('info', `  ${agent.label} planı hazırlıyor… (#${batchIndex})`);
        let violation = false;
        let laneChild = null;
        const args =
          agent.key === 'opencode'
            ? [
                'run',
                '--auto',
                '--format',
                'json',
                ...(lane.session && lane.session.key === agent.key
                  ? ['--session', lane.session.id]
                  : []),
                '--file',
                promptFile,
                'Follow the attached import instructions and return only the JSON object.',
              ]
            : catalogue.args(shortMessage);
        const result = await runAgent({
          bin: agent.path,
          args,
          prompt,
          cwd: stagingDir,
          json: agent.key === 'opencode',
          timeoutMs: PLAN_TIMEOUT,
          onChild: (child) => {
            if (laneChild && laneChild !== child) {
              job.releaseChild?.(laneChild);
            }
            laneChild = child ?? null;
            if (child) {
              job.attachChild?.(child);
            }
          },
          // The full plan JSON can be tens of kilobytes; keep the live terminal
          // readable and let the apply step report each file.
          onLine: (line) => {
            if (line.stream !== 'out') {
              job.log(line.stream, line.text);
            }
          },
          onEvent: (event) => {
            if (!forbiddenRoot) {
              return;
            }
            try {
              const input = event?.part?.state?.input ?? {};
              const probe = [
                input.path,
                input.file,
                input.filePath,
                input.file_path,
                input.absolute_path,
                input.command,
              ]
                .filter((value) => typeof value === 'string')
                .join(' ')
                .toLowerCase();
              if (probe.includes(forbiddenRoot)) {
                violation = true;
                job.log('err', 'Ajan uygulama kaynağına erişmeye çalıştı; parti iptal edildi.');
                job.killChild(laneChild);
              }
            } catch {
              // Ignore malformed tool input.
            }
          },
        });
        if (laneChild) {
          job.releaseChild?.(laneChild);
          laneChild = null;
        }

        totalTokensIn += Number(result.tokensIn) || 0;
        totalTokensOut += Number(result.tokensOut) || 0;
        totalTokensCached += Number(result.tokensCached) || 0;
        totalCost += Number(result.cost) || 0;
        totalSteps += Number(result.steps) || 0;
        totalToolCalls += Number(result.toolCalls) || 0;
        job.progress({ ...usage(), sessionId: result.sessionId ?? undefined });

        if (job.stopped()) {
          break;
        }
        if (violation) {
          lastError = 'ajan uygulama kaynağına erişmeye çalıştı';
          limitOnly = false;
          break;
        }
        if (result.code !== 0) {
          const text = `${result.error ?? ''}\n${result.output ?? ''}`;
          if (isLimitError(text)) {
            job.log('warn', `  ${agent.label} kotası dolu; sıradaki ajan deneniyor.`);
            lastError = `${agent.label}: kota dolu`;
            continue;
          }
          limitOnly = false;
          lastError = String(result.error ?? text).trim().slice(0, 300) || `çıkış kodu ${result.code}`;
          job.log('err', `  ${agent.label}: ${lastError}`);
          continue;
        }

        try {
          plan = parsePlan(result.text);
          if (result.sessionId) {
            lane.session = { id: result.sessionId, key: agent.key };
          }
          job.log(
            'info',
            `  Parti #${batchIndex} planı hazır: ${Math.round((Date.now() - planStarted) / 1000)}s · ` +
              `${Number(result.tokensIn) || 0} giriş / ${Number(result.tokensOut) || 0} çıkış token` +
              `${result.tokensCached ? ` · ${result.tokensCached} cache` : ''}`,
          );
          break;
        } catch (error) {
          limitOnly = false;
          invalidPlan = true;
          lastError = `geçersiz plan: ${error.message}`;
          job.log('err', `  ${agent.label}: ${lastError}`);
        }
      }
      } finally {
        clearInterval(heartbeat);
      }

      // A cut or malformed plan is usually an output-size problem. Split the
      // group and retry in two smaller calls instead of failing every file.
      if (!plan && invalidPlan && group.items.length > 1 && depth < 2 && !job.stopped()) {
        const mid = Math.ceil(group.items.length / 2);
        const split = (items) => ({
          items,
          lines: items.reduce((sum, item) => sum + item.lineCount, 0),
        });
        job.log(
          'warn',
          `  Parti #${batchIndex}: plan geçersiz; ${group.items.length} dosya ikiye bölünüp yeniden denenecek.`,
        );
        const left = await planGroup(split(group.items.slice(0, mid)), lane, depth + 1);
        const right = await planGroup(split(group.items.slice(mid)), lane, depth + 1);
        const files = [...(left.plan?.files ?? []), ...(right.plan?.files ?? [])];
        return {
          plan: files.length > 0 ? { files } : null,
          lastError: right.lastError || left.lastError,
          limitOnly: left.limitOnly && right.limitOnly,
          batchIndex,
        };
      }

      return { plan, lastError, limitOnly, batchIndex };
    }

    async function applyGroup(group, plan, assetPaths) {
      const normalize = (value) =>
        String(value ?? '')
          .replace(/\\/g, '/')
          .replace(/^_import\/[^/]+\//, '');
      const byPath = new Map();
      for (const entry of plan.files) {
        if (!entry || typeof entry.path !== 'string') {
          continue;
        }
        byPath.set(normalize(entry.path), entry);
      }
      const byBase = new Map();
      for (const item of group.items) {
        byBase.set(path.basename(item.file.path), item.file.path);
      }

      for (const item of group.items) {
        if (job.stopped()) {
          break;
        }
        const file = item.file;
        const entry =
          byPath.get(normalize(file.path)) ??
          byPath.get(normalize(byBase.get(path.basename(file.path))));
        job.progress({ currentFile: file.path });
        if (!entry) {
          await failFile(file.path, 'ajan planında bu dosya yok');
          continue;
        }
        const status = String(entry.status ?? '');
        if (status === 'error') {
          await failFile(file.path, String(entry.reason ?? 'ajan dosyayı işleyemedi'));
          continue;
        }
        const hasChanges = Array.isArray(entry.changes) && entry.changes.length > 0;
        const hasRoutines = Array.isArray(entry.routines) && entry.routines.length > 0;
        if (status === 'no_change' || (!hasChanges && !hasRoutines)) {
          noChange.add(file.path);
          done.delete(file.path);
          delete failed[file.path];
          job.log('warn', `• ${file.path}: kalıcı değişiklik yok.`);
          await journal({ memoryRoot, now, batch, file: file.path, kind: 'nochange' });
          job.progress({
            filesRead: done.size + noChange.size,
            failedCount: Object.keys(failed).length,
            noChangeCount: noChange.size,
            currentFile: null,
          });
          await save();
          continue;
        }

        const changes = (hasChanges ? entry.changes : [])
          .map((change) => composePlanChange(change, file, batch, now(), assetPaths))
          .filter(Boolean);

        if (hasChanges && changes.length === 0) {
          await failFile(file.path, 'geçersiz plan değişikliği: hedef veya içerik eksik');
          continue;
        }

        const targets = [...new Set(changes.map((change) => change.target))];
        const routineTitles = [];
        let proposeError = null;

        if (changes.length > 0) {
          try {
            await memory.propose({ changes });
            done.add(file.path);
            delete failed[file.path];
            noChange.delete(file.path);
          } catch (error) {
            proposeError = error;
          }
        }

        if (Array.isArray(entry.routines)) {
          for (const routine of entry.routines) {
            if (!routine || typeof routine.title !== 'string') {
              continue;
            }
            try {
              const result = await board.createRoutine({
                title: routine.title,
                note: [routine.note, `Source: ${file.path}`]
                  .filter(Boolean)
                  .join(' | ')
                  .slice(0, 2000),
                schedule: {
                  type: routine.type,
                  time: routine.time,
                  days: routine.days,
                  dayOfMonth: routine.dayOfMonth,
                  onDate: routine.onDate,
                },
              });
              routineTitles.push(routine.title);
              job.log(
                'ok',
                `  ${result?.duplicate ? '=' : '+'} ${routine.title}${
                  result?.duplicate ? ' (merged)' : ''
                }`,
              );
            } catch (error) {
              job.log('warn', `  rutin eklenemedi (${routine.title}): ${error.message}`);
            }
          }
        }

        if (proposeError) {
          await failFile(file.path, proposeError.message);
        } else {
          if (changes.length === 0) {
            done.add(file.path);
            delete failed[file.path];
            noChange.delete(file.path);
          }
          job.log(
            'ok',
            `✓ ${file.path} → ${
              targets.map((target) => `\`${target}\``).join(', ') || '(routines only)'
            }`,
          );
          await journal({
            memoryRoot,
            now,
            batch,
            file: file.path,
            kind: 'done',
            targets,
            routines: routineTitles,
          });
        }

        job.progress({
          filesRead: done.size + noChange.size,
          failedCount: Object.keys(failed).length,
          noChangeCount: noChange.size,
          currentFile: null,
        });
        await save();
      }
    }

    const laneCount = Math.min(importLanes(), batches.length);
    let cursor = 0;
    let fatal = null;

    async function laneWorker() {
      const lane = { session: null };
      while (!job.stopped() && !fatal) {
        const index = cursor;
        cursor += 1;
        if (index >= batches.length) {
          return;
        }
        const group = batches[index];
        const { plan, lastError, limitOnly } = await planGroup(group, lane);
        if (job.stopped() || fatal) {
          return;
        }
        if (!plan) {
          if (limitOnly && agents.length > 0) {
            fatal = new AgentError(
              'Tüm ajanların kotası dolu. Bir ajanın kotasını yenileyip tekrar başlat; kalan dosyalar korunur.',
              'all-limits',
            );
            return;
          }
          await withApplyLock(async () => {
            for (const item of group.items) {
              await failFile(item.file.path, lastError || 'plan üretilemedi');
            }
          });
          continue;
        }
        await withApplyLock(() => applyGroup(group, plan, assets));
      }
    }

    if (laneCount > 0) {
      await Promise.all(Array.from({ length: laneCount }, () => laneWorker()));
      if (fatal) {
        throw fatal;
      }
    }

    job.progress({
      filesRead: done.size + noChange.size,
      failedCount: Object.keys(failed).length,
      noChangeCount: noChange.size,
      currentFile: null,
    });
    await save();

    const failedCount = Object.keys(failed).length;
    job.log(
      failedCount > 0 ? 'warn' : 'ok',
      `İçe aktarma bitti: ${done.size} dosya işlendi, ${noChange.size} değişiklik yok, ${failedCount} hata. ` +
        `${totalTokensIn} giriş / ${totalTokensOut} çıkış token · $${totalCost.toFixed(4)}`,
    );
    for (const [file, reason] of Object.entries(failed).slice(0, 10)) {
      job.log('err', `  ${file}: ${reason}`);
    }
    logger?.info(`import finished: ${batch} done=${done.size} nochange=${noChange.size} failed=${failedCount}`);
    if (done.size === 0 && noChange.size === 0 && failedCount > 0) {
      throw new AgentError('Hiçbir dosya işlenemedi; ajan planını ve ayarları kontrol et.', 'import-failed');
    }
  };
}
