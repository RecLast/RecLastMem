import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Windows tray icon via PowerShell WinForms NotifyIcon.
 *
 * Chosen over a native Node tray package because it keeps working in the
 * packaged .exe (no compiled helper binaries to bundle) and PowerShell is
 * present on every supported Windows version. If it cannot start, the service
 * keeps running and the dashboard is reachable from the shortcut.
 */
export function createTray({ port, memoryRoot, iconPath, logger, scriptPath }) {
  const script =
    scriptPath ?? path.join(import.meta.dirname, 'tray.ps1');

  if (process.platform !== 'win32' || !fs.existsSync(script)) {
    logger?.warn('tray: PowerShell script not found, continuing without a tray icon');
    return null;
  }

  try {
    const child = spawn(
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
        String(process.pid),
        '-MemoryRoot',
        memoryRoot ?? '',
        '-IconPath',
        iconPath ?? '',
      ],
      { windowsHide: true, stdio: 'ignore', detached: false },
    );

    child.on('error', (error) => logger?.warn(`tray: ${error.message}`));
    logger?.info('tray: started');

    return {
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
