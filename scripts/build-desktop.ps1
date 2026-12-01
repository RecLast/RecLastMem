# Builds the Windows desktop helpers with the .NET Framework compiler:
#   RecLastMem.exe       windowless launcher (no console)
#   RecLastMem.Tray.exe  branded tray icon
#
# Called by scripts/build-exe.mjs after the SEA service executable is written.
param(
    [string]$ReleaseDir = ""
)

$ErrorActionPreference = 'Stop'

$repo = Split-Path -Parent $PSScriptRoot
if (-not $ReleaseDir) {
    $ReleaseDir = Join-Path $repo 'release\RecLastMem'
}

$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path $csc)) {
    throw "csc.exe not found at $csc. The .NET Framework 4.x compiler is required."
}

$launcherSource = Join-Path $repo 'installer\desktop\Launcher.cs'
$traySource = Join-Path $repo 'installer\desktop\Tray.cs'
$controlSource = Join-Path $repo 'installer\desktop\ServiceControl.cs'
foreach ($source in @($launcherSource, $traySource, $controlSource)) {
    if (-not (Test-Path $source)) {
        throw "Missing source file: $source"
    }
}

$icon = Join-Path $repo 'app\server\assets\tray.ico'
if (-not (Test-Path $icon)) {
    throw "Missing icon: $icon"
}

New-Item -ItemType Directory -Path $ReleaseDir -Force | Out-Null
$buildDir = Join-Path $repo '.build\desktop'
New-Item -ItemType Directory -Path $buildDir -Force | Out-Null

$pkg = Get-Content (Join-Path $repo 'package.json') -Raw | ConvertFrom-Json
$numericVersion = ($pkg.version -split '-')[0]
$parts = @($numericVersion.Split('.'))
while ($parts.Count -lt 4) {
    $parts += '0'
}
$assemblyVersion = ($parts[0..3] -join '.')

$assemblyInfo = @'
using System.Reflection;
[assembly: AssemblyTitle("RecLastMem")]
[assembly: AssemblyDescription("RecLastMem")]
[assembly: AssemblyProduct("RecLastMem")]
[assembly: AssemblyCompany("UmitEski Studio")]
[assembly: AssemblyCopyright("AGPL-3.0-only")]
'@
$assemblyInfo += "`r`n[assembly: AssemblyVersion(`"$assemblyVersion`")]"
$assemblyInfo += "`r`n[assembly: AssemblyFileVersion(`"$assemblyVersion`")]`r`n"

$assemblyInfoFile = Join-Path $buildDir 'AssemblyInfo.cs'
Set-Content -Path $assemblyInfoFile -Value $assemblyInfo -Encoding ascii

$common = @(
    '/nologo',
    '/target:winexe',
    '/platform:x64',
    '/optimize+',
    "/win32icon:$icon"
)
$references = @(
    '/r:System.dll',
    '/r:System.Core.dll',
    '/r:System.Drawing.dll',
    '/r:System.Windows.Forms.dll',
    '/r:System.Web.Extensions.dll'
)

$launcher = Join-Path $ReleaseDir 'RecLastMem.exe'
$tray = Join-Path $ReleaseDir 'RecLastMem.Tray.exe'

Write-Host "> Compiling $launcher"
& $csc @common "/out:$launcher" @references $launcherSource $controlSource $assemblyInfoFile
if ($LASTEXITCODE -ne 0) {
    throw "Launcher compilation failed with exit code $LASTEXITCODE"
}

Write-Host "> Compiling $tray"
& $csc @common "/out:$tray" @references $traySource $controlSource $assemblyInfoFile
if ($LASTEXITCODE -ne 0) {
    throw "Tray compilation failed with exit code $LASTEXITCODE"
}

foreach ($output in @($launcher, $tray)) {
    if (-not (Test-Path $output)) {
        throw "Compilation did not produce $output"
    }
}

Write-Host "> Desktop helpers ready (version $assemblyVersion)"
