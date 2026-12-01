# Creates a Startup shortcut for the packaged app (release/RecLastMem).
# No administrator rights required. The launcher runs with --silent so the
# dashboard does not open on every login.
$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $repo 'release\RecLastMem\RecLastMem.exe'
$startup = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startup 'RecLastMem.lnk'

if (-not (Test-Path $exe)) {
    throw "Packaged app not found: $exe. Run 'npm run build:exe' first."
}

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = $exe
$shortcut.Arguments = '--silent'
$shortcut.WorkingDirectory = Split-Path -Parent $exe
$shortcut.Description = 'RecLastMem memory service'
$shortcut.Save()

Write-Host "Autostart enabled: $shortcutPath"
