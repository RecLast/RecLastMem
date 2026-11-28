import fs from 'node:fs';
import path from 'node:path';

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_FILES = 5;

function rotate(file) {
  try {
    if (!fs.existsSync(file) || fs.statSync(file).size < MAX_BYTES) {
      return;
    }
    for (let index = MAX_FILES - 1; index >= 1; index -= 1) {
      const from = `${file}.${index}`;
      const to = `${file}.${index + 1}`;
      if (fs.existsSync(from)) {
        fs.rmSync(to, { force: true });
        fs.renameSync(from, to);
      }
    }
    fs.rmSync(`${file}.1`, { force: true });
    fs.renameSync(file, `${file}.1`);
  } catch {
    // Logging must never crash the service.
  }
}

/**
 * Small rotating file logger. Returns a no-op logger when no directory is given.
 */
export function createLogger({ directory, level = 'info' } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  let file = null;

  if (directory) {
    try {
      fs.mkdirSync(directory, { recursive: true });
      file = path.join(directory, 'reclastmem.log');
      rotate(file);
    } catch {
      file = null;
    }
  }

  const write = (name, args) => {
    if (LEVELS[name] < threshold) {
      return;
    }
    const message = args
      .map((value) => (value instanceof Error ? value.stack || value.message : String(value)))
      .join(' ');
    const line = `${new Date().toISOString()} ${name.toUpperCase().padEnd(5)} ${message}\n`;
    if (process.env.NODE_ENV !== 'test') {
      const target = name === 'error' ? console.error : console.log;
      target(line.trimEnd());
    }
    if (file) {
      try {
        fs.appendFileSync(file, line, 'utf8');
      } catch {
        // Ignore disk errors while logging.
      }
    }
  };

  return {
    debug: (...args) => write('debug', args),
    info: (...args) => write('info', args),
    warn: (...args) => write('warn', args),
    error: (...args) => write('error', args),
    file,
  };
}

export const silentLogger = createLogger({ level: 'error' });
