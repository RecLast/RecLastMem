# Creates a Startup shortcut for the packaged app (release/RecLastMem).
# No administrator rights required.
$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$vbs = Join-Path $repo 'release\RecLastMem\Start-RecLastMem.vbs'
$startup = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startup 'RecLastMem.lnk'

if (-not (Test-Path $vbs)) {
    throw "Packaged app not found: $vbs. Run 'npm run build:exe' first."
}

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = 'wscript.exe'
$shortcut.Arguments = "`"$vbs`""
$shortcut.WorkingDirectory = Split-Path -Parent $vbs
$shortcut.Description = 'RecLastMem memory service'
$shortcut.Save()

Write-Host "Autostart enabled: $shortcutPath"
