# Removes the Startup shortcut created by install-autostart.ps1.
$ErrorActionPreference = 'Stop'

$startup = [Environment]::GetFolderPath('Startup')
$shortcutPath = Join-Path $startup 'RecLastMem.lnk'

if (Test-Path $shortcutPath) {
    Remove-Item $shortcutPath -Force
    Write-Host "Autostart removed: $shortcutPath"
} else {
    Write-Host 'Autostart was not enabled.'
}
