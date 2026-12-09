import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

function encodePowerShell(script) {
  // -EncodedCommand expects UTF-16LE base64; this avoids all quoting issues.
  return Buffer.from(script, 'utf16le').toString('base64');
}

/**
 * Explorer windows created by a background process can inherit a hidden show
 * state, so they exist but are invisible. This finds windows for the folder
 * and forces them visible and to the foreground. Returns how many it revealed.
 */
async function revealFolder(target) {
  const escaped = target.replace(/'/g, "''");
  const script = `
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class RecLastMemShow {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$want = '${escaped}'
if ($want.Length -gt 1) { $want = $want.TrimEnd('\\') }
$shown = 0
$shell = New-Object -ComObject Shell.Application
foreach ($window in @($shell.Windows())) {
  try { $current = $window.Document.Folder.Self.Path } catch { $current = $null }
  if (-not $current) { continue }
  $current = [string]$current
  if ($current.Length -gt 1) { $current = $current.TrimEnd('\\') }
  if ($current -ieq $want) {
    $handle = [IntPtr]$window.HWND
    [RecLastMemShow]::ShowWindow($handle, 9) | Out-Null
    [RecLastMemShow]::BringWindowToTop($handle) | Out-Null
    [RecLastMemShow]::SetForegroundWindow($handle) | Out-Null
    $shown++
  }
}
[Console]::Out.Write($shown)
`;
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePowerShell(script)],
      { encoding: 'utf8', windowsHide: true, timeout: 20_000 },
    );
    return Number.parseInt(String(stdout ?? '0').trim(), 10) || 0;
  } catch {
    return 0;
  }
}

/**
 * Opens the native Windows folder picker and returns the selected path.
 *
 * The picker is a WinForms dialog in a hidden helper process. A timer running
 * inside that process keeps the dialog visible and on top, which is what makes
 * it appear reliably even when the service itself has no console window.
 */
export async function pickFolder({ title = 'Kaynak klasörü seç' } = {}) {
  const script = `
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class RecLastMemPicker {
  [DllImport("user32.dll")] public static extern IntPtr GetLastActivePopup(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int command);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
}
"@
$script:owner = New-Object System.Windows.Forms.Form
$script:owner.Text = 'RecLastMem'
$script:owner.TopMost = $true
$script:owner.ShowInTaskbar = $false
$script:owner.FormBorderStyle = 'None'
$script:owner.Size = New-Object System.Drawing.Size(1, 1)
$script:owner.StartPosition = 'CenterScreen'
$script:owner.Opacity = 0.01
$script:owner.Show()
[RecLastMemPicker]::ShowWindow($script:owner.Handle, 5) | Out-Null
[RecLastMemPicker]::SetForegroundWindow($script:owner.Handle) | Out-Null
$script:pickerTimer = New-Object System.Windows.Forms.Timer
$script:pickerTimer.Interval = 250
$script:pickerTimer.Add_Tick({
  $popup = [RecLastMemPicker]::GetLastActivePopup($script:owner.Handle)
  if ($popup -ne [IntPtr]::Zero) {
    [RecLastMemPicker]::ShowWindow($popup, 5) | Out-Null
    [RecLastMemPicker]::BringWindowToTop($popup) | Out-Null
    [RecLastMemPicker]::SetForegroundWindow($popup) | Out-Null
  }
})
$script:pickerTimer.Start()
$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = '${title.replace(/'/g, "''")}'
$dialog.ShowNewFolderButton = $false
if ($dialog.ShowDialog($script:owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($dialog.SelectedPath) }
$script:pickerTimer.Stop()
$script:owner.Close()
`;

  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-STA', '-EncodedCommand', encodePowerShell(script)],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  );

  let stdout = '';
  let stderr = '';
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  const timeout = setTimeout(() => {
    try {
      child.kill();
    } catch {
      // The process may already be gone.
    }
  }, 5 * 60_000);

  const code = await new Promise((resolve) => {
    child.on('error', () => resolve(-1));
    child.on('close', (exitCode) => resolve(exitCode ?? -1));
  });
  clearTimeout(timeout);

  const selected = stdout.trim();
  return selected
    ? { path: selected }
    : { cancelled: true, code, detail: stderr.trim().slice(0, 500) };
}

const pending = new Set();

/**
 * Opens a folder in Explorer so the window is actually visible.
 *
 * Two Windows quirks are handled:
 *  - explorer.exe exits with code 1 even on success, so the exit status is ignored.
 *  - a window started from a hidden/background process may stay invisible, so it
 *    is explicitly shown after Explorer has had time to create it.
 */
export async function openFolder(target) {
  if (!fs.existsSync(target)) {
    throw new Error(`folder not found: ${target}`);
  }

  const key = target.toLowerCase();
  if (pending.has(key)) {
    return;
  }
  pending.add(key);

  // The window work happens in the background so the API responds at once.
  void (async () => {
    // Reuse an already-open window instead of stacking duplicates.
    if ((await revealFolder(target)) > 0) {
      return;
    }

    // detached + no windowsHide: the window must be allowed to become visible.
    const child = spawn('explorer.exe', [target], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
    });
    child.on('error', () => {});
    child.unref();

    // Explorer creates the window asynchronously; reveal it once it exists.
    for (const delay of [300, 600, 1200, 2000]) {
      await sleep(delay);
      if ((await revealFolder(target)) > 0) {
        return;
      }
    }
  })()
    .catch(() => {})
    .finally(() => pending.delete(key));
}
