import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Starts the Windows tray icon.
 *
 * The packaged app ships RecLastMem.Tray.exe, a branded WinForms executable:
 * Windows shows "RecLastMem" on notifications and the menu follows the
 * dashboard language through GET /api/tray/strings. When the helper is missing
 * (development checkout) the PowerShell tray.ps1 remains as a fallback.
 */
export function createTray({
  port,
  memoryRoot,
  servicePid = process.pid,
  token = '',
  iconPath,
  logger,
  trayExePath,
  scriptPath,
  spawnImpl = spawn,
  platform = process.platform,
}) {
  if (platform !== 'win32') {
    return null;
  }

  const exe =
    trayExePath ?? path.join(path.dirname(process.execPath), 'RecLastMem.Tray.exe');
  if (fs.existsSync(exe)) {
    try {
      const child = spawnImpl(
        exe,
        [
          '--port',
          String(port),
          '--service-pid',
          String(servicePid),
          '--memory-root',
          memoryRoot ?? '',
        ],
        {
          windowsHide: true,
          stdio: 'ignore',
          detached: false,
          env: token ? { ...process.env, RECLASTMEM_TRAY_TOKEN: token } : process.env,
        },
      );
      child.on('error', (error) => logger?.warn(`tray: ${error.message}`));
      logger?.info('tray: started (RecLastMem.Tray.exe)');

      return {
        mode: 'exe',
        async close() {
          try {
            child.kill();
          } catch {
            // Already gone.
          }
        },
      };
    } catch (error) {
      logger?.warn(`tray: cannot start RecLastMem.Tray.exe (${error.message})`);
    }
  }

  const script = scriptPath ?? path.join(import.meta.dirname, 'tray.ps1');
  if (!fs.existsSync(script)) {
    logger?.warn('tray: no tray helper found, continuing without a tray icon');
    return null;
  }

  try {
    const child = spawnImpl(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-WindowStyle',
        'Hidden',
        '-File',
        script,
        '-Port',
        String(port),
        '-ServicePid',
        String(servicePid),
        '-MemoryRoot',
        memoryRoot ?? '',
        '-IconPath',
        iconPath ?? '',
      ],
      { windowsHide: true, stdio: 'ignore', detached: false },
    );

    child.on('error', (error) => logger?.warn(`tray: ${error.message}`));
    logger?.warn('tray: RecLastMem.Tray.exe not found; using the PowerShell fallback');

    return {
      mode: 'powershell',
      async close() {
        try {
          child.kill();
        } catch {
          // Already gone.
        }
      },
    };
  } catch (error) {
    logger?.warn(`tray: cannot start (${error.message}); continuing without it`);
    return null;
  }
}
