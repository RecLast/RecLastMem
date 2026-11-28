# Creates a shortcut in the current user's Startup folder.
# No administrator rights required.
$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$vbs = Join-Path $repo 'start-reclastmem-hidden.vbs'
$startup = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startup 'RecLastMem.lnk'

if (-not (Test-Path $vbs)) {
    throw "Launcher not found: $vbs"
}

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($shortcutPath)
$shortcut.TargetPath = 'wscript.exe'
$shortcut.Arguments = "`"$vbs`""
$shortcut.WorkingDirectory = $repo
$shortcut.Description = 'RecLastMem memory service'
$shortcut.Save()

Write-Host "Autostart enabled: $shortcutPath"
