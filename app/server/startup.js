import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export function startupShortcutPath(appData = process.env.APPDATA) {
  const base = appData || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(base, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'RecLastMem.lnk');
}

export function defaultLauncherPath(exePath = process.execPath) {
  return path.join(path.dirname(exePath), 'RecLastMem.exe');
}

function quote(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * Applies the "start with Windows" preference to the user's Startup folder.
 * The installer no longer creates this shortcut; the app owns it so the
 * setting and the operating system cannot drift apart.
 */
export async function applyStartOnLogin({
  enabled,
  logger,
  shortcutPath = startupShortcutPath(),
  launcherPath = defaultLauncherPath(),
  platform = process.platform,
  runPowerShell = execFileAsync,
} = {}) {
  if (platform !== 'win32') {
    return { applied: false, enabled: Boolean(enabled), reason: 'unsupported-platform' };
  }

  if (!enabled) {
    try {
      await fsp.rm(shortcutPath, { force: true });
      return { applied: true, enabled: false, shortcut: shortcutPath };
    } catch (error) {
      logger?.warn(`startup shortcut could not be removed: ${error.message}`);
      return { applied: false, enabled: false, reason: 'remove-failed', error: error.message };
    }
  }

  try {
    await fsp.access(launcherPath);
  } catch {
    return { applied: false, enabled: true, reason: 'not-packaged', launcher: launcherPath };
  }

  const script = [
    '$ws = New-Object -ComObject WScript.Shell',
    `$shortcut = $ws.CreateShortcut(${quote(shortcutPath)})`,
    `$shortcut.TargetPath = ${quote(launcherPath)}`,
    "$shortcut.Arguments = '--silent'",
    `$shortcut.WorkingDirectory = ${quote(path.dirname(launcherPath))}`,
    `$shortcut.IconLocation = ${quote(`${launcherPath},0`)}`,
    '$shortcut.Save()',
  ].join('; ');

  try {
    await runPowerShell(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { encoding: 'utf8', windowsHide: true, timeout: 20_000 },
    );
    return { applied: true, enabled: true, shortcut: shortcutPath };
  } catch (error) {
    logger?.warn(`startup shortcut could not be created: ${error.message}`);
    return { applied: false, enabled: true, reason: 'create-failed', error: error.message };
  }
}
