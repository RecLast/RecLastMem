import fs from 'node:fs';
import path from 'node:path';

const BOT_PATTERN = /(ceo|günlükbot|gunlukbot|mailbot|içerikbot|icerikbot|videobot)/i;
const CHAT_PATTERN = /^(user|assistant|ümit|umit|sen|system|bot)\s*[:：]/i;
const TIMESTAMP_PATTERN = /^\s*(\d{1,2}[:.]\d{2}|\d{4}-\d{2}-\d{2})/;
const LOG_PATTERN =
  /\b(pushed|no_changes|secret_found|exit code|last run|son çalışma|stdout|stderr|traceback)\b/i;
const SCHEDULE_PATTERN =
  /(\*\s+\*\s+\*|cron|\b(her gün|her hafta|günlük|haftalık|daily|weekly|monthly)\b|pazartesi|salı|çarşamba|perşembe|cuma|cumartesi|pazar|\b\d{1,2}:\d{2}\b)/i;
const INSTRUCTION_PATTERN =
  /\b(yapmalı|yapacak|yapın|yapsın|çalıştır|calistir|gönder|gonder|söyle|soyle|ilet|yönlendir|yonlendir|kontrol et|ekle|sil|güncelle|guncelle|should|must|tell|send|run|check|add|remove|update)\b/i;
const PERSONAL_SENSITIVE =
  /(\b\d{1,2}[./-]\d{1,2}[./-]\d{4}\b|\bIBAN\b|\bTR\d{2}\b|\b\d{16}\b|\b\d{4}\s?\d{4}\s?\d{4}\s?\d{4}\b)/i;

function normalizeLine(line) {
  return String(line ?? '')
    .replace(/^[-*+]\s+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .toLocaleLowerCase('en')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function classifyLine(line, { personal = false } = {}) {
  const text = String(line ?? '').trim();
  if (!text) {
    return 'empty';
  }
  if (text.startsWith('#')) {
    return 'heading';
  }
  if (personal && PERSONAL_SENSITIVE.test(text)) {
    return 'personal-sensitive';
  }
  if (CHAT_PATTERN.test(text)) {
    return 'chat';
  }
  if (TIMESTAMP_PATTERN.test(text) && LOG_PATTERN.test(text)) {
    return 'log';
  }
  if (LOG_PATTERN.test(text) && /\b(pushed|no_changes|secret_found|exit code|last run|son çalışma)\b/i.test(text)) {
    return 'log';
  }
  if (SCHEDULE_PATTERN.test(text) && !INSTRUCTION_PATTERN.test(text)) {
    return 'schedule';
  }
  if (BOT_PATTERN.test(text) && INSTRUCTION_PATTERN.test(text) && !SCHEDULE_PATTERN.test(text)) {
    return 'bot-instruction';
  }
  if (
    /\b(bu bot|bu ajan|bot şunu|ajan şunu|şunu yap|şunları yap|söyle|yönlendir)\b/i.test(text) &&
    !SCHEDULE_PATTERN.test(text)
  ) {
    return 'bot-instruction';
  }
  return 'knowledge';
}

/**
 * Keeps headings, factual knowledge and schedule lines; drops chat, logs and
 * direct instructions to bots. Headings that are nothing but a bot name are
 * renamed so the model cannot turn them into project or department targets.
 */
export function filterImportedText(text, { personal = false } = {}) {
  const output = [];
  const dropped = {
    chat: 0,
    log: 0,
    instruction: 0,
    sensitive: 0,
    empty: 0,
  };
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trimEnd();
    const kind = classifyLine(line, { personal });
    if (kind === 'heading') {
      const heading = line.replace(/^#+\s*/, '').trim();
      if (BOT_PATTERN.test(heading) && heading.split(/\s+/).length <= 3) {
        output.push('## Overview');
      } else {
        output.push(line);
      }
      continue;
    }
    if (kind === 'knowledge' || kind === 'schedule') {
      output.push(line);
      continue;
    }
    if (kind === 'chat') {
      dropped.chat += 1;
    } else if (kind === 'log') {
      dropped.log += 1;
    } else if (kind === 'bot-instruction') {
      dropped.instruction += 1;
    } else if (kind === 'personal-sensitive') {
      dropped.sensitive += 1;
    } else {
      dropped.empty += 1;
    }
  }

  return {
    content: output.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    dropped,
  };
}

const MAX_CANONICAL_LINES = 200_000;

export function readCanonicalLines(memoryRoot, dirs) {
  const lines = new Set();
  let count = 0;
  for (const dir of dirs) {
    const root = path.join(memoryRoot, dir);
    if (!fs.existsSync(root)) {
      continue;
    }
    const walk = (current) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        if (count >= MAX_CANONICAL_LINES) {
          return;
        }
        if (entry.name.startsWith('_') || entry.name === 'graphify') {
          continue;
        }
        const absolute = path.join(current, entry.name);
        if (entry.isDirectory()) {
          walk(absolute);
        } else if (entry.name.endsWith('.md')) {
          const text = fs.readFileSync(absolute, 'utf8');
          for (const line of text.split(/\r?\n/)) {
            if (count >= MAX_CANONICAL_LINES) {
              return;
            }
            const normalized = normalizeLine(line);
            if (normalized.length >= 24) {
              lines.add(normalized);
              count += 1;
            }
          }
        }
      }
    };
    walk(root);
  }
  return lines;
}

/**
 * Removes exact normalized duplicates against existing canonical memory and
 * earlier files in the same import. Returns the filtered content and counts.
 */
export function dedupeImportedText(content, { existing, batch }) {
  const output = [];
  let duplicates = 0;
  for (const raw of String(content ?? '').split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (!line.trim() || line.trim().startsWith('#')) {
      output.push(line);
      continue;
    }
    const normalized = normalizeLine(line);
    if (normalized.length < 24) {
      output.push(line);
      continue;
    }
    if (existing.has(normalized) || batch.has(normalized)) {
      duplicates += 1;
      continue;
    }
    batch.add(normalized);
    output.push(line);
  }
  return {
    content: output.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    duplicates,
  };
}

export function hasKnowledge(content) {
  return String(content ?? '')
    .split(/\r?\n/)
    .some((line) => line.trim() && !line.trim().startsWith('#'));
}

export { normalizeLine };
