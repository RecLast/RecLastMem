# Compiles installer/RecLastMem.iss with Inno Setup 6.
# Requires: release/RecLastMem built first (npm run build:exe) and Inno Setup installed.
$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
$iss = Join-Path $repo 'installer\RecLastMem.iss'
$appDir = Join-Path $repo 'release\RecLastMem'
$version = (Get-Content (Join-Path $repo 'package.json') -Raw | ConvertFrom-Json).version

if (-not (Test-Path $appDir)) {
    throw "Packaged app not found: $appDir. Run 'npm run build:exe' first."
}

$candidates = @(
    (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'),
    (Join-Path $env:ProgramFiles 'Inno Setup 6\ISCC.exe')
)

$iscc = $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $iscc) {
    Write-Host 'Inno Setup 6 not found.'
    Write-Host 'Install it from https://jrsoftware.org/isdl.php, then run this script again.'
    Write-Host "Or compile manually: ISCC.exe /DMyAppVersion=$version `"$iss`""
    exit 1
}

& $iscc "/DMyAppVersion=$version" $iss
Write-Host "Installer written to release\RecLastMem-Setup-$version.exe"
