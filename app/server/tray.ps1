param(
    [int]$Port = 47831,
    [int]$ServicePid = 0,
    [string]$MemoryRoot = "",
    [string]$IconPath = ""
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$url = "http://127.0.0.1:$Port"

try {
    if ($IconPath -and (Test-Path $IconPath)) {
        $icon = New-Object System.Drawing.Icon($IconPath)
    } else {
        $icon = [System.Drawing.SystemIcons]::Application
    }
} catch {
    $icon = [System.Drawing.SystemIcons]::Application
}

$notify = New-Object System.Windows.Forms.NotifyIcon
$notify.Icon = $icon
$notify.Text = "RecLastMem"
$notify.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$itemOpen = $menu.Items.Add("Paneli ac")
$itemMemory = $menu.Items.Add("Hafiza klasorunu ac")
$menu.Items.Add("-") | Out-Null
$itemExit = $menu.Items.Add("Durdur ve cik")

function Stop-Service {
    if ($ServicePid -gt 0) {
        Stop-Process -Id $ServicePid -Force -ErrorAction SilentlyContinue
    }
    $lock = Join-Path $env:APPDATA "RecLastMem\instance.lock"
    if (Test-Path $lock) { Remove-Item $lock -Force -ErrorAction SilentlyContinue }
}

$itemOpen.add_Click({ Start-Process $url })
$itemMemory.add_Click({
    if ($MemoryRoot -and (Test-Path $MemoryRoot)) { Start-Process $MemoryRoot }
})
$itemExit.add_Click({
    Stop-Service
    $notify.Visible = $false
    $notify.Dispose()
    [System.Windows.Forms.Application]::ExitThread()
})

$notify.add_MouseDoubleClick({ Start-Process $url })
$notify.ContextMenuStrip = $menu
# No balloon tip: Windows attributes it to powershell.exe, which shows the wrong
# app name. The tray icon tooltip and menu are branded correctly.

# Exit with the service: three consecutive failed health checks (~15s).
$script:failures = 0
$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$timer.add_Tick({
    try {
        $response = Invoke-WebRequest -Uri "$url/api/health" -UseBasicParsing -TimeoutSec 3
        if ($response.StatusCode -eq 200) { $script:failures = 0 } else { $script:failures++ }
    } catch {
        $script:failures++
    }
    if ($ServicePid -gt 0) {
        $process = Get-Process -Id $ServicePid -ErrorAction SilentlyContinue
        if (-not $process) { $script:failures = 3 }
    }
    if ($script:failures -ge 3) {
        Stop-Service
        $notify.Visible = $false
        $notify.Dispose()
        [System.Windows.Forms.Application]::ExitThread()
    }
})
$timer.Start()

[System.Windows.Forms.Application]::Run()
